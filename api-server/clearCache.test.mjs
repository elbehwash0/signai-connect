/**
 * Checks for clear-cache.js — "forget everything you have cached about a word".
 *
 * Run:  node clearCache.test.mjs
 *
 * This is the tool the user reached for when a recorded fix for `how` kept
 * showing the old broken sign, and the reason it never helped was that it
 * deleted nothing at all: it hashed the bare word with no version prefix, looked
 * for exactly one directory instead of every phrase the word appears inside, and
 * pointed at a landmarks layout that does not exist. So the checks below are
 * mostly about those three: the phrase case, the real on-disk layout, and the
 * things that must survive a clear.
 *
 * Everything runs against a fabricated tree in a temp directory. Nothing here
 * may touch the real caches — deleting extracted landmarks to prove a path is
 * right would throw away hours of MediaPipe output — so the tree is checked for
 * before a single delete is attempted, and the run aborts if it is not isolated.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'clearcache-'));
process.env.SIGNAI_PROJECT_ROOT = ROOT;
process.env.SIGNAI_PLAN_CACHE_DIR = path.join(ROOT, 'plan');
// A benchmark run may have left this set. Removing it is also the only way to
// check that the animations directory falls back to the project root.
delete process.env.SIGNAI_ANIMATIONS_DIR;

const ANIM = path.join(ROOT, 'public', 'animations');
const PROCESSED = path.join(ROOT, 'sign_translator', 'data', 'processed');
const LM = path.join(PROCESSED, 'landmarks');
const WC = path.join(PROCESSED, 'word_cache');

const cp = (...codes) => String.fromCodePoint(...codes);
const ALEF = 0x0627;
const ALEF_HAMZA_BELOW = 0x0625;
const HAMZA = 0x0621;
const KAF = 0x0643;
const YEH = 0x064A;
const FEH = 0x0641;
const ZAIN = 0x0632;
const MEEM = 0x0645;
const KAYF = cp(KAF, YEH, FEH);                          // كيف — "how"
const EZZAY = cp(ALEF_HAMZA_BELOW, ZAIN, ALEF, YEH);     // إزاي — colloquial "how"
const EZZAY_BARE = cp(ALEF, ZAIN, ALEF, YEH);            // ازاي — same, unhamzated
const MAA = cp(MEEM, ALEF, HAMZA);                       // ماء — "water"

const write = (file, body) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
};

// The two files equivalentsOf reads. Written once: they are inputs, never touched.
write(path.join(ROOT, 'sign_translator', 'config', 'vocabulary.json'),
    { ar_to_en: { [KAYF]: 'how', [MAA]: 'water' } });
write(path.join(ROOT, 'sign_translator', 'arabic_to_sign', 'arabic_processor.py'),
    `ARABIC_VARIANTS = {\n    # How\n    "${EZZAY}": "how",\n    "${MAA}": "water",\n}\n`);

const { clearWord, clearAll, describe, equivalentsOf, paths } = await import('./clear-cache.js');
const { normalizeArabic, sessionIdFor } = await import('./cacheKeys.js');
const planCache = await import('./planCache.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function group(name) { console.log(`\n${name}`); }
const has = p => fs.existsSync(p);
const animDirs = () => {
    try { return fs.readdirSync(ANIM).filter(n => n.startsWith('anim_')).sort(); }
    catch { return []; }
};

// ── The isolation check, before anything is deleted ───────────────────────────
// A hard abort rather than a failed assertion: if the override were ignored, the
// very next line would start deleting the real landmark cache.
group('0. the tool is pointed at the temp tree, not the real one');
{
    const inside = p => path.resolve(p).startsWith(path.resolve(ROOT));
    const isolated = inside(paths.projectRoot) && inside(paths.animations)
        && inside(paths.landmarks) && inside(paths.wordCache);
    check('every path resolves inside the temp root', isolated, JSON.stringify(paths));
    check('the animations directory falls back to <root>/public/animations',
        path.resolve(paths.animations) === path.resolve(ANIM), paths.animations);
    // The old tool's third bug was in the path itself: it looked under
    // `sign_translator/processed/`, with no `data/` segment. Pinning the two
    // resolved paths catches that without needing the real tree.
    check('landmarks resolve to sign_translator/data/processed/landmarks',
        path.resolve(paths.landmarks) === path.resolve(LM), paths.landmarks);
    check('and the per-word clip cache alongside it',
        path.resolve(paths.wordCache) === path.resolve(WC), paths.wordCache);
    if (!isolated) {
        console.log('\nABORTING: refusing to run deletes against a real tree.');
        process.exit(1);
    }
}

// The half-written directory: the word's own identity, with no manifest in it.
const DIRECT_ID = sessionIdFor(normalizeArabic('how'), false);
const DIRECT_ID_LIT = sessionIdFor(normalizeArabic('how'), true);

/** Rebuild the whole fake tree, so no section depends on the order of another. */
function buildTree() {
    fs.rmSync(ANIM, { recursive: true, force: true });
    fs.rmSync(PROCESSED, { recursive: true, force: true });
    planCache.clear();

    const dir = name => fs.mkdirSync(path.join(ANIM, name), { recursive: true });
    // Contains the word: all four must go.
    write(path.join(ANIM, 'anim_solo', 'manifest.json'),
        { words: ['how'], word_boundaries: [[0, 10]], fps: 30 });
    write(path.join(ANIM, 'anim_phrase', 'manifest.json'),
        { words: ['how', 'are', 'you'], word_boundaries: [[0, 5], [5, 9], [9, 14]] });
    // The landmarks payload shape, and an upper-case spelling.
    write(path.join(ANIM, 'anim_landmarksmode', 'landmarks.json'),
        { mode: 'landmarks', words: ['HOW'], frames: [[]] });
    // Typed in Arabic, so only reachable through the equivalents.
    write(path.join(ANIM, 'anim_arabic', 'manifest.json'), { words: [KAYF] });

    // Does not contain it: must survive.
    write(path.join(ANIM, 'anim_other', 'manifest.json'), { words: ['water', 'store'] });

    // Cannot be identified: must survive, because deleting something unreadable is
    // the one irreversible mistake available here and it already reads as a miss.
    dir('anim_nomanifest');
    write(path.join(ANIM, 'anim_truncated', 'manifest.json'), '{"words":[');
    write(path.join(ANIM, 'anim_nowords', 'manifest.json'), { fps: 30 });

    // Unreadable *and* known by name, which is the one case that is deleted.
    dir(DIRECT_ID);

    // Not an animation at all.
    dir('notanim_keepme');
    write(path.join(ANIM, 'README.txt'), 'not a directory');

    // The real landmarks layout: a directory per word, one file per source clip.
    write(path.join(LM, 'how', 'vid1_0_45.npy'), 'x');
    write(path.join(LM, 'how', 'vid2_10_60.npy'), 'x');
    write(path.join(LM, KAYF, 'vid3_0_30.npy'), 'x');
    write(path.join(LM, 'water', 'vid4_0_30.npy'), 'x');
    write(path.join(WC, 'how.npz'), 'x');
    write(path.join(WC, 'water.npz'), 'x');

    planCache.set('ptr_solo', 'anim_solo', { sentence: 'how' });
    planCache.set('ptr_phrase', 'anim_phrase', { sentence: 'how are you' });
    planCache.set('ptr_other', 'anim_other', { sentence: 'water store' });
}

// ── 1. Importing it must not delete anything ─────────────────────────────────
group('1. the server can import this file without wiping the cache');
{
    buildTree();
    const before = animDirs();
    // A fresh instance runs the module body again, including the CLI gate. The
    // gate is the only thing standing between `import` and `clearAll()`, and it
    // is one comparison, so it is worth one check.
    await import('./clear-cache.js?fresh=1');
    check('nothing was deleted on import', animDirs().join(',') === before.join(','),
        `${before.length} → ${animDirs().length}`);
    check('the landmarks survived too', has(path.join(LM, 'how')));
}

// ── 2. Which spellings count as the same word ────────────────────────────────
group('2. clearing one language clears the other');
{
    const how = equivalentsOf('how');
    check('the word itself comes first', how[0] === 'how', JSON.stringify(how));
    check('the Arabic from vocabulary.json is included', how.includes(KAYF),
        JSON.stringify(how));
    check('and the variant from arabic_processor.py', how.includes(EZZAY),
        JSON.stringify(how));
    check('but not an unrelated pair', !how.includes(MAA), JSON.stringify(how));
    check('no duplicates', new Set(how.map(w => w.toLowerCase())).size === how.length);

    // The pairs are folded before comparison, so a hamzated key in the source
    // still matches the bare spelling a user types.
    const bare = equivalentsOf(EZZAY_BARE);
    check('an unhamzated Arabic spelling still finds its English',
        bare.includes('how'), JSON.stringify(bare));

    const water = equivalentsOf('water');
    check('a different word pulls in only its own equivalents',
        water.length === 2 && water.includes(MAA), JSON.stringify(water));

    const spaced = equivalentsOf('  How  ');
    check('matching is case-insensitive but the typed spelling is kept',
        spaced[0] === 'How' && spaced.includes(KAYF), JSON.stringify(spaced));
}

// One clear, three groups of questions about it.
buildTree();
const cleared = clearWord('how');

// ── 3. Every animation the word appears in ───────────────────────────────────
group('3. the word is cleared out of the phrases too, not just its own animation');
{
    check('its own animation is gone', !has(path.join(ANIM, 'anim_solo')));
    // The bug that made the whole tool useless: `how` lives inside
    // anim_<hash of "how are you"> and a dozen more, and only the one-word
    // animation was ever considered.
    check('a phrase containing it is gone', !has(path.join(ANIM, 'anim_phrase')));
    check('a landmarks-mode animation is gone too',
        !has(path.join(ANIM, 'anim_landmarksmode')));
    check('and one recorded under the Arabic spelling',
        !has(path.join(ANIM, 'anim_arabic')));
    check('all of them are reported', cleared.animations.length === 5,
        JSON.stringify(cleared.animations));
    check('the scan looked at every anim_ directory', cleared.scanned === 9,
        `${cleared.scanned}`);
}

// ── 4. What a clear must not touch ───────────────────────────────────────────
group('4. everything else survives');
{
    check('an animation of other words stays', has(path.join(ANIM, 'anim_other')));
    // Unreadable is not the same as empty. These already read as a cache miss, so
    // they cost nothing, and deleting a directory we cannot identify is the only
    // irreversible mistake available here.
    check('a directory with no manifest is left alone',
        has(path.join(ANIM, 'anim_nomanifest')));
    check('so is one with a truncated manifest',
        has(path.join(ANIM, 'anim_truncated')));
    check('and one whose manifest has no words array',
        has(path.join(ANIM, 'anim_nowords')));
    check('they are counted so the user is told', cleared.unreadable === 4,
        `${cleared.unreadable}`);
    check('a directory that is not an animation is untouched',
        has(path.join(ANIM, 'notanim_keepme')));
    check('a stray file does not break the scan', has(path.join(ANIM, 'README.txt')));
    check('landmarks for another word stay', has(path.join(LM, 'water')));
    check('and its per-word clip cache', has(path.join(WC, 'water.npz')));
}

// ── 5. The directory that has no manifest to find it by ──────────────────────
group('5. a half-written animation of this word is deleted by name');
{
    // The scan cannot identify it, but its name is computable, and a directory
    // that never finished being written is exactly the one worth removing.
    check('the word\'s own identity is gone', !has(path.join(ANIM, DIRECT_ID)));
    check('and reported', cleared.animations.includes(DIRECT_ID),
        JSON.stringify(cleared.animations));
    check('an identity that was never rendered is not claimed as deleted',
        !cleared.animations.includes(DIRECT_ID_LIT));

    check('pointers to the deleted animations went', cleared.pointers >= 2,
        `${cleared.pointers}`);
    check('by key', planCache.get('ptr_solo') === null
        && planCache.get('ptr_phrase') === null);
    check('and the pointer to a surviving animation stayed',
        planCache.get('ptr_other') !== null);
}

// ── 6. The landmarks layout the old tool got wrong ───────────────────────────
group('6. extracted landmarks are found in the layout they are actually in');
{
    // The old tool deleted `processed/landmarks/<word>.npy` — no `data/` segment,
    // and a flat file where the real thing is a directory per word holding one
    // file per source clip. It therefore never re-extracted anything, which is
    // why a recorded fix could not take effect.
    check('the word\'s landmark directory is gone', !has(path.join(LM, 'how')));
    check('including the clips inside it',
        !has(path.join(LM, 'how', 'vid1_0_45.npy')));
    check('the Arabic equivalent\'s directory went too', !has(path.join(LM, KAYF)));
    check('and it is reported', cleared.landmarkDirs.includes('how'),
        JSON.stringify(cleared.landmarkDirs));
    check('the per-word clip cache is gone', !has(path.join(WC, 'how.npz')));
    check('and reported', cleared.wordCaches.includes('how'),
        JSON.stringify(cleared.wordCaches));

    // Re-extraction is the expensive half. When only the render changed, keeping
    // it turns an hour into a minute.
    buildTree();
    const kept = clearWord('how', { landmarks: false });
    check('--keep-landmarks leaves the extraction alone', has(path.join(LM, 'how')));
    check('and the clip cache', has(path.join(WC, 'how.npz')));
    check('while still deleting the rendered frames',
        !has(path.join(ANIM, 'anim_phrase')) && kept.animations.length === 5,
        JSON.stringify(kept.animations));
    check('and reporting nothing removed from the extraction',
        kept.landmarkDirs.length === 0 && kept.wordCaches.length === 0);
}

// ── 7. Wipe and rebuild ──────────────────────────────────────────────────────
group('7. a full clear takes every animation and keeps the expensive half');
{
    buildTree();
    const { animations, pointers } = clearAll();
    check('nothing named anim_ is left', animDirs().length === 0, animDirs().join(','));
    check('including the ones no manifest could identify', animations === 9,
        `${animations}`);
    check('every pointer went', pointers === 3, `${pointers}`);
    check('the pointer cache reads empty', planCache.get('ptr_other') === null);
    // Deliberate: landmarks do not depend on the animation cache version, and
    // rebuilding them means running MediaPipe over every source video again.
    check('extracted landmarks are kept', has(path.join(LM, 'how'))
        && has(path.join(LM, 'water')));
    check('and so is anything that is not an animation',
        has(path.join(ANIM, 'notanim_keepme')) && has(path.join(ANIM, 'README.txt')));
    check('clearing an already-empty cache is not an error',
        clearAll().animations === 0);
}

// ── 8. What the user is told ─────────────────────────────────────────────────
group('8. the report says which of the two outcomes happened');
{
    buildTree();
    const lines = describe(clearWord('how'));
    check('a successful clear names the count',
        lines[0].includes('5') && lines[0].includes('how'), lines[0]);
    check('the other spellings are listed, so the user knows what else went',
        lines.some(l => l.includes(KAYF)), lines.join(' | '));
    check('and the directories that were left alone are accounted for',
        lines.some(l => l.includes('4') && l.includes('left alone')), lines.join(' | '));

    buildTree();
    const none = clearWord('gizmoish');
    const nolines = describe(none);
    check('a word that was never cached is not reported as cleared',
        none.animations.length === 0 && nolines[0].startsWith('No cached animation'),
        nolines[0]);
    check('and the scan count is given, so "nothing found" is distinguishable from "nothing looked at"',
        nolines[0].includes('9'), nolines[0]);
    check('a word with no equivalents does not get an empty "also cleared as" line',
        !nolines.some(l => l.includes('Also cleared as')), nolines.join(' | '));
}

console.log(`\n${pass} passed, ${failures.length} failed`);
try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch { /* temp dir */ }
if (failures.length > 0) {
    console.log(failures.map(f => `  - ${f}`).join('\n'));
    process.exit(1);
}
console.log('ALL CLEAR CACHE CHECKS PASSED');
