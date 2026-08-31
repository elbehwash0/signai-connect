/* ═══════════════════════════════════════════════════════
   Cache identity
   ═══════════════════════════════════════════════════════
   One module that knows how a cached animation is named, because there used to
   be two and they disagreed.

   server.js hashed `v2:<cacheBody>` to get `anim_<md5>`. clear-cache.js hashed
   the bare sentence — no version prefix, no `lit:` marker — so the directory it
   went looking for had never existed under any version of the code. Every clear
   reported "nothing found" and every stale animation survived it. That is why
   recording a special fix for a word and then clearing its cache changed
   nothing on screen: the clear was a no-op with a cheerful log line.

   So the format lives here and every caller imports it. Changing it is a change
   to one function, and the tool that deletes is guaranteed to compute what the
   server wrote.

   This module also owns the text foldings, for the same reason: gloss.js keys
   its own cache on `normalizeSentence`, and the plan pointer below has to fold
   identically or the two caches would disagree about which sentences are the
   same sentence.
   ═══════════════════════════════════════════════════════ */

import crypto from 'crypto';

/**
 * Bumped whenever the animator's output changes, to retire cached animations
 * built by an older version. See sessionIdFor.
 *
 *   2 — per-word clip selection began preferring the instance with the best
 *       hand tracking, and hand-tracking dropouts up to 6 frames are
 *       interpolated, so frames cached before that still showed the flicker.
 *   3 — extraction now seeks to the clip's frame window instead of decoding the
 *       file from the start, and caps how many frames reach MediaPipe. A window
 *       longer than the cap is sampled evenly across itself rather than decoded
 *       densely, which is the same sign built from different frames.
 */
export const ANIMATION_CACHE_VERSION = 3;

const md5 = text => crypto.createHash('md5').update(String(text)).digest('hex');

/**
 * Invisible directional markers. They do not show on screen but they do change
 * a hash, so leaving them in let two identical-looking sentences miss each
 * other's cache entries. Written as escapes rather than as the characters
 * themselves so the class is still readable — and still editable — in a diff.
 */
const INVISIBLE_RE = new RegExp(
    '[\\u200E\\u200F\\u200B\\u200C\\u200D\\u202A-\\u202E\\u2066-\\u2069\\uFEFF]',
    'g',
);

/** Arabic letters are kept; only the zero-width and bidi controls go. */
export function stripInvisible(text) {
    return String(text).replace(INVISIBLE_RE, '');
}

// The same folding the animator's Arabic lookup uses, so keys agree end to end:
// diacritics dropped, the three hamza-bearing alefs folded to bare alef, alef
// maksura folded to yeh. The classes are escaped rather than written out because
// a diacritic in source is invisible next to the letter it would sit on.
const AR_DIACRITICS = new RegExp('[\\u0617-\\u061A\\u064B-\\u0652]', 'g');
const AR_ALEFS = new RegExp('[\\u0623\\u0625\\u0622]', 'g');
const AR_MAKSURA = new RegExp('\\u0649', 'g');

export function normalizeArabic(text) {
    return String(text)
        .replace(AR_DIACRITICS, '')
        .replace(AR_ALEFS, 'ا')
        .replace(AR_MAKSURA, 'ي');
}

// Typographic apostrophes, folded to the ASCII one before punctuation is stripped.
// A phone keyboard autocorrects "don't" to "don’t", and U+2019 is not in the
// character class below — so without this it becomes a space and the sentence
// arrives as "don t", where 't' is the fingerspelled letter T. Also covers the
// modifier letter apostrophe and the fullwidth form, which is what pasted text
// from Word and from Chinese IMEs carries, and the dead-key grave and acute that
// a European layout produces for "don´t".
const APOSTROPHES = new RegExp('[\\u2018\\u2019\\u02BC\\u02B9\\u055A\\uFF07\\u0060\\u00B4]', 'g');

/**
 * Cache-key form: case, punctuation and spacing folded away.
 *
 * Apostrophes and hyphens survive because they carry meaning the resolver acts
 * on — "don't" and "dont" reach different entries, and "would've" is where the
 * 've → have rule bites.
 */
export function normalizeSentence(text) {
    return normalizeArabic(String(text))
        .toLowerCase()
        .replace(/\p{Cf}/gu, '')
        .replace(APOSTROPHES, "'")
        .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * The directory a rendered animation lives in: `anim_<md5>`.
 *
 * `cacheBody` is the animation's *identity*, and glossPlan.js decides it: the
 * gloss words when the sentence was rewritten, the sentence itself when it was
 * not. That distinction is the whole cache-identity rule and it does not belong
 * here — only the framing around it does, so that a caller cannot forget the
 * version prefix or the literal marker.
 *
 * There is deliberately no grammar-mode segment. When the sentence was rewritten
 * the body *is* the gloss words, so two modes that ordered them differently
 * already have different identities; when it was not rewritten (a dictionary
 * lookup, one or two words, a set phrase) both modes produce the same animation
 * and sharing one directory is the right answer. Adding a segment here would
 * orphan every animation already on disk and re-render them for nothing.
 */
export function sessionIdFor(cacheBody, literal = false) {
    return `anim_${md5(`v${ANIMATION_CACHE_VERSION}:${literal ? 'lit:' : ''}${cacheBody}`)}`;
}

/**
 * The key for the plan pointer — what the user typed, foldable and known before
 * anything has been glossed.
 *
 * This is the one thing the server can compute at the top of a request, which is
 * the point: the animation's own identity needs the gloss, and waiting for the
 * gloss to find out we already have the frames cost up to 5.2 seconds on a
 * request whose answer was sitting on disk the whole time. The pointer closes
 * that gap. It cannot be the identity — two sentences may fold together here and
 * still gloss differently once the vocabulary changes underneath them — so it is
 * stored as a hint that is verified against the directory it names.
 *
 * The mode is in the key because a landmarks request and a sprite request for
 * the same sentence produce different payload shapes from the same directory,
 * and the literal marker is in it because "u" typed into the dictionary is the
 * fingerspelled letter while the same "u" in a sentence is the word "you".
 *
 * The grammar mode is in it for a blunter reason: this key is computed from the
 * raw sentence, before anything has been glossed, so it is the one place where
 * the two modes look identical. Without the segment, asking for English grammar
 * after ASL grammar would hit the pointer and replay the ASL animation — and
 * worse, two requests for one sentence in different modes arriving together
 * would be deduplicated into one, handing one caller the other's answer. ASL is
 * unmarked so every pointer written before the mode existed still resolves.
 */
export function planKey({ sentence, literal = false, landmarks = false, grammar = 'asl' }) {
    const folded = normalizeSentence(stripInvisible(sentence));
    return md5(
        `v${ANIMATION_CACHE_VERSION}:${landmarks ? 'landmarks' : 'sprite'}:` +
        `${grammar === 'english' ? 'eng:' : ''}${literal ? 'lit:' : ''}${folded}`,
    );
}
