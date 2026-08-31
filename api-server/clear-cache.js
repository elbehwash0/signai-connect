/* ═══════════════════════════════════════════════════════
   Clearing a word out of the caches
   ═══════════════════════════════════════════════════════
   This tool was three separate kinds of broken, and together they are the reason
   the user could record a special fix for a word, clear its cache, and see the
   exact same buggy animation afterwards.

     1. It hashed the bare word — no `v<N>:` version prefix, no `lit:` marker —
        so the directory it went looking for had never existed under any version
        of the server. Every run reported "nothing found" and deleted nothing.
     2. Even with the right hash, one hash is the wrong idea. An animation is
        named after the *sentence* it came from, so `how` lives inside
        `anim_<hash of "how are you">` and a dozen others. Deleting only the
        one-word animation left every phrase containing the word untouched.
     3. It deleted `processed/landmarks/<word>.npy` from a directory that does
        not exist (the real path has a `data/` segment) in a layout that is not
        used (the real one is a directory per word holding one file per clip).

   So this version asks the question the user was actually asking — "forget
   everything you have cached about this word" — and answers it by reading the
   manifests instead of guessing names. Every animation records the words it was
   built from, which makes finding all of them a scan rather than a hash.

   It is a module first and a CLI second, so the API endpoint can call it in
   process. That is not only tidier: the endpoint used to interpolate
   `req.body.word` into an `execSync` command line.
   ═══════════════════════════════════════════════════════ */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { normalizeArabic, sessionIdFor } from './cacheKeys.js';
import * as planCache from './planCache.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Resolved exactly as server.js resolves them, including the env override, so
// the tool works against the same directories the server is serving from — and
// against a check harness's temp copy when one is set.
//
// SIGNAI_PROJECT_ROOT moves all four paths at once. It exists because this file
// deletes extracted landmarks, and a check that exercised that path against the
// real tree would destroy hours of MediaPipe output to prove a `path.join` is
// right. One variable rather than four keeps the fake tree the checks build
// laid out exactly like the real one, which is the only way the layout itself
// can be what is under test.
const candidate1 = path.resolve(__dirname, '..');
const candidate2 = path.resolve(__dirname, '..', '..');
const PROJECT_ROOT = process.env.SIGNAI_PROJECT_ROOT
    || (fs.existsSync(path.join(candidate1, 'sign_translator')) ? candidate1 : candidate2);
const SIGN_TRANSLATOR_DIR = path.join(PROJECT_ROOT, 'sign_translator');
const ANIMATIONS_DIR = process.env.SIGNAI_ANIMATIONS_DIR
    || path.join(PROJECT_ROOT, 'public', 'animations');
const LANDMARKS_DIR = path.join(SIGN_TRANSLATOR_DIR, 'data', 'processed', 'landmarks');
const WORD_CACHE_DIR = path.join(SIGN_TRANSLATOR_DIR, 'data', 'processed', 'word_cache');

/** The paths in use, so a check can assert it is not pointed at the real tree. */
export const paths = {
    projectRoot: PROJECT_ROOT,
    animations: ANIMATIONS_DIR,
    landmarks: LANDMARKS_DIR,
    wordCache: WORD_CACHE_DIR,
};

/**
 * Arabic ⇆ English pairs, so clearing one side clears the other.
 *
 * A word arrives here in whichever language the user typed it, but the caches
 * are keyed in both: the animation for a sentence the user typed in Arabic is
 * named after the Arabic, while the landmark files are named after the English
 * the resolver chose. Clearing only what was typed leaves the other half.
 *
 * Both sources are optional and both are read defensively — a missing or
 * reformatted file means fewer equivalents, not a failed clear.
 */
function arabicEnglishPairs() {
    const pairs = Object.create(null);

    const vocabPath = path.join(SIGN_TRANSLATOR_DIR, 'config', 'vocabulary.json');
    try {
        const vocab = JSON.parse(fs.readFileSync(vocabPath, 'utf8'));
        Object.assign(pairs, vocab.ar_to_en || {});
    } catch {
        /* No vocabulary file, or not JSON. Equivalents are a bonus, not a need. */
    }

    // ARABIC_VARIANTS is a flat Python dict of string → string, which a lazy
    // match up to the first closing brace reads correctly. Parsed rather than
    // imported because importing means starting Python, and this tool has to
    // stay usable from inside an HTTP request.
    try {
        const source = fs.readFileSync(
            path.join(SIGN_TRANSLATOR_DIR, 'arabic_to_sign', 'arabic_processor.py'),
            'utf8',
        );
        const block = source.match(/ARABIC_VARIANTS\s*=\s*{([\s\S]*?)}/);
        if (block) {
            for (const line of block[1].split('\n')) {
                const kv = line.match(/"([^"]+)"\s*:\s*"([^"]+)"/);
                if (kv) pairs[kv[1]] = kv[2];
            }
        }
    } catch {
        /* Same: skipped silently. */
    }

    return pairs;
}

/**
 * Every spelling of `word` worth looking for.
 *
 * @param {string} word  as typed, already stripped and trimmed
 * @returns {string[]} the word plus its cross-language equivalents
 */
export function equivalentsOf(word) {
    const base = normalizeArabic(String(word).trim());
    const out = [base];
    const add = w => {
        const v = String(w || '').trim();
        if (v && !out.some(o => o.toLowerCase() === v.toLowerCase())) out.push(v);
    };

    const lower = base.toLowerCase();
    for (const [arabic, english] of Object.entries(arabicEnglishPairs())) {
        if (String(english).toLowerCase() === lower) add(arabic);
        else if (normalizeArabic(arabic) === base) add(english);
    }
    return out;
}

/**
 * The words an animation was built from, or null if the directory does not hold
 * a readable one.
 *
 * Both payload shapes record `words`, so one reader covers sprite and landmarks
 * animations. An unreadable directory returns null rather than an empty list:
 * "we cannot tell what is in here" and "this contains nothing" lead to opposite
 * decisions below.
 */
function wordsInAnimation(dir) {
    for (const name of ['manifest.json', 'landmarks.json']) {
        try {
            const data = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
            if (Array.isArray(data.words)) {
                return data.words.map(w => String(w).toLowerCase());
            }
        } catch {
            /* Try the other shape. */
        }
    }
    return null;
}

function removeTree(target) {
    try {
        if (!fs.existsSync(target)) return false;
        fs.rmSync(target, { recursive: true, force: true });
        return true;
    } catch {
        return false;
    }
}

/**
 * Delete every cached animation containing any of `words`.
 *
 * A scan, not a hash lookup, because that is the only way to find the phrases a
 * word appears inside — and those are exactly the animations that kept showing
 * the old, unfixed sign. The directory count is small (hundreds) and each read
 * is one small JSON file, so this is milliseconds.
 *
 * Directories whose manifest cannot be read are left alone. They are already
 * treated as a cache miss by the server, so they cost nothing, and deleting
 * something we cannot identify is the one irreversible mistake available here.
 *
 * @returns {{sessions:string[], scanned:number, unreadable:number}}
 */
function removeAnimationsContaining(words) {
    const wanted = new Set(words.map(w => String(w).toLowerCase()));
    const sessions = [];
    let scanned = 0;
    let unreadable = 0;

    let names = [];
    try {
        names = fs.readdirSync(ANIMATIONS_DIR);
    } catch {
        return { sessions, scanned, unreadable };
    }

    for (const name of names) {
        if (!name.startsWith('anim_')) continue;
        scanned += 1;
        const dir = path.join(ANIMATIONS_DIR, name);
        const contained = wordsInAnimation(dir);
        if (contained === null) { unreadable += 1; continue; }
        if (!contained.some(w => wanted.has(w))) continue;
        if (removeTree(dir)) sessions.push(name);
    }
    return { sessions, scanned, unreadable };
}

/**
 * The animation a single word typed on its own would produce, in every form the
 * server could have stored it under.
 *
 * The scan above finds animations by their contents, which misses one case: a
 * directory whose manifest never finished being written has no `words` array,
 * so it is unreadable and deliberately left alone — but if it *is* this word's
 * own animation we know its name without reading anything, and a half-written
 * directory is precisely the one worth deleting.
 */
function directIdentities(words) {
    const ids = new Set();
    for (const word of words) {
        for (const literal of [false, true]) {
            ids.add(sessionIdFor(normalizeArabic(word), literal));
        }
    }
    return [...ids];
}

/**
 * Forget everything cached about a word.
 *
 * @param {string} word
 * @param {object} [opts]
 * @param {boolean} [opts.landmarks=true]  also delete extracted clip landmarks,
 *   which is what forces a re-extraction from the source video. Off when the
 *   caller only wants rendered frames rebuilt — re-extraction is the expensive
 *   half and is pointless unless the clip choice itself is what changed.
 * @returns {{word:string, equivalents:string[], animations:string[],
 *            landmarkDirs:string[], wordCaches:string[], pointers:number,
 *            scanned:number, unreadable:number}}
 */
export function clearWord(word, opts = {}) {
    const { landmarks = true } = opts;
    const equivalents = equivalentsOf(word);

    const scan = removeAnimationsContaining(equivalents);
    const animations = [...scan.sessions];
    for (const id of directIdentities(equivalents)) {
        if (animations.includes(id)) continue;
        if (removeTree(path.join(ANIMATIONS_DIR, id))) animations.push(id);
    }

    // A pointer naming a directory that is gone self-heals on its next use, but
    // dropping it here means the first request after a clear does not have to
    // discover the deletion for itself.
    const pointers = planCache.forgetSessions(animations);

    const landmarkDirs = [];
    const wordCaches = [];
    if (landmarks) {
        for (const w of equivalents) {
            // One directory per word holding one .npy per extracted clip. The old
            // tool looked for `<word>.npy` at the top level, which never matched.
            const dir = path.join(LANDMARKS_DIR, w.toLowerCase());
            if (removeTree(dir)) landmarkDirs.push(w.toLowerCase());
            // The per-word post-processed clip. Signature-guarded, so a stale one
            // is already ignored, but deleting it keeps "clear" honest.
            const npz = path.join(WORD_CACHE_DIR, `${w.toLowerCase()}.npz`);
            if (removeTree(npz)) wordCaches.push(w.toLowerCase());
        }
    }

    return {
        word: String(word).trim(),
        equivalents,
        animations,
        landmarkDirs,
        wordCaches,
        pointers,
        scanned: scan.scanned,
        unreadable: scan.unreadable,
    };
}

/**
 * Delete every rendered animation and every pointer.
 *
 * What the user asked for as "wipe and rebuild". Landmarks are deliberately
 * kept: they are the expensive half (MediaPipe on a video file) and nothing
 * about them depends on the animation cache version, so wiping them would turn
 * a two-minute rebuild into an hour.
 *
 * @returns {{animations:number, pointers:number}}
 */
export function clearAll() {
    let animations = 0;
    try {
        for (const name of fs.readdirSync(ANIMATIONS_DIR)) {
            if (!name.startsWith('anim_')) continue;
            if (removeTree(path.join(ANIMATIONS_DIR, name))) animations += 1;
        }
    } catch {
        /* Nothing rendered yet. */
    }
    const pointers = planCache.clear();
    return { animations, pointers };
}

/** One line per outcome, for the endpoint's response and the CLI's stdout. */
export function describe(result) {
    const lines = [];
    if (result.animations.length > 0) {
        lines.push(`Deleted ${result.animations.length} cached animation(s) containing "${result.word}".`);
    } else {
        lines.push(`No cached animation contained "${result.word}" (scanned ${result.scanned}).`);
    }
    if (result.landmarkDirs.length > 0) {
        lines.push(`Deleted extracted landmarks for: ${result.landmarkDirs.join(', ')}.`);
    }
    if (result.wordCaches.length > 0) {
        lines.push(`Deleted the per-word clip cache for: ${result.wordCaches.join(', ')}.`);
    }
    if (result.pointers > 0) {
        lines.push(`Dropped ${result.pointers} plan pointer(s).`);
    }
    if (result.equivalents.length > 1) {
        lines.push(`Also cleared as: ${result.equivalents.slice(1).join(', ')}.`);
    }
    if (result.unreadable > 0) {
        lines.push(`${result.unreadable} animation director${result.unreadable === 1 ? 'y' : 'ies'} had no readable manifest and were left alone.`);
    }
    return lines;
}

// ── CLI ───────────────────────────────────────────────────────────────────────
// Only when run directly. Importing this file must not delete anything, because
// the server imports it.
const invokedDirectly = process.argv[1]
    && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
    const args = process.argv.slice(2);

    if (args.includes('--all')) {
        const { animations, pointers } = clearAll();
        console.log(`Deleted ${animations} animation director${animations === 1 ? 'y' : 'ies'} and ${pointers} pointer(s).`);
        console.log('Extracted landmarks were kept: they are version-independent and expensive to rebuild.');
        process.exit(0);
    }

    const word = args.filter(a => !a.startsWith('--')).join(' ').trim();
    if (!word) {
        console.error('Usage: npm run clear-cache "word or sentence"');
        console.error('       npm run clear-cache -- --all');
        console.error('       npm run clear-cache -- --keep-landmarks "word"');
        process.exit(1);
    }

    const result = clearWord(word, { landmarks: !args.includes('--keep-landmarks') });
    for (const line of describe(result)) console.log(line);
    if (result.animations.length === 0 && result.landmarkDirs.length === 0
        && result.wordCaches.length === 0) {
        console.log('Nothing was deleted. Note that a word is only cached once it has been animated.');
    }
}
