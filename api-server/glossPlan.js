/**
 * Turning a gloss result into an animator request.
 *
 * This lives in its own file for one reason: the cache-identity rule below is the
 * riskiest line in the whole gloss feature. Get it wrong in the loose direction
 * and two different sentences share one animation; get it wrong in the strict
 * direction and every animation already on disk is orphaned, so the first request
 * after deploying re-renders work that was already done. Neither failure is
 * visible in a code review — both need a test, and a test cannot import
 * server.js, which binds a port and spawns Python the moment it loads.
 */

import { normalizeArabic } from './gloss.js';

/**
 * Decide how a sentence reaches the animator.
 *
 * @param {object}  opts
 * @param {string}  opts.sentence   the sentence as the user typed it, trimmed
 * @param {object?} opts.gloss      translateToGloss() result, or null if it failed
 * @param {boolean} opts.literal    dictionary lookup rather than a sentence
 * @param {boolean} opts.landmarks  landmarks mode rather than sprite mode
 */
export function planAnimation({ sentence, gloss, literal = false, landmarks = false }) {
    const rewritten = !!(
        gloss &&
        gloss.rewritten &&
        Array.isArray(gloss.words) &&
        gloss.words.length > 0
    );

    // Only a rewrite earns a new identity. When the gloss came back as the input
    // unchanged — every dictionary lookup, every single word, every sentence the
    // rules left alone — the key is byte-for-byte what it was before this feature
    // existed, so nothing already rendered is thrown away.
    //
    // The skipped words are part of the signature even though they are never
    // animated: they still drive the "no sign for this" caption, so two glosses
    // that sign identically but drop different words are not the same response.
    const cacheBody = rewritten
        ? `g:${gloss.words.join(' ')}|${skipWords(gloss.skipped).join(' ')}`
        : normalizeArabic(sentence);

    // `literal: true` next to a gloss list is not a contradiction. It tells the
    // animator to skip its own stop-word dropping and abbreviation expansion —
    // decisions the gloss layer has already made, against the real vocabulary —
    // while leaving exact/synonym/lemma/fuzzy resolution in place. It also makes
    // the animator's token expansion 1:1, which is what keeps each Arabic caption
    // attached to the sign it belongs to.
    const request = rewritten
        ? { words: gloss.words.slice(), arabic_words: (gloss.arabic || []).slice(), literal: true }
        : { sentence, literal: literal || undefined };

    return {
        rewritten,
        cacheBody,
        sentenceKey: `${landmarks ? 'landmarks' : 'sprite'}:${literal ? 'lit:' : ''}${cacheBody}`,
        request,
        glossSkipped: rewritten && gloss.skipped && gloss.skipped.length > 0 ? gloss.skipped : null,
        // The full token list, kept so the response can account for every word the
        // user typed — including the ones that never reached the animator.
        glossTokens: rewritten && Array.isArray(gloss.tokens) ? gloss.tokens : null,
    };
}

function skipWords(skipped) {
    if (!Array.isArray(skipped)) return [];
    return skipped.map(s => (s && s.word) || '').filter(Boolean);
}

/**
 * Fold the gloss layer's skips into the animator's.
 *
 * Words the gloss layer could not sign never reached the animator, so it cannot
 * report them. Merging here — before the response is written to disk — means a
 * later cache hit says "no sign for perambulate" too, instead of quietly signing
 * a shorter sentence than the user typed.
 */
export function mergeSkipped(fromAnimator, fromGloss) {
    const base = Array.isArray(fromAnimator) ? fromAnimator : [];
    if (!Array.isArray(fromGloss) || fromGloss.length === 0) return base;
    const already = new Set(base.map(s => s && s.word));
    return base.concat(fromGloss.filter(s => s && !already.has(s.word)));
}

/**
 * Account for every word the user typed in `word_mappings`.
 *
 * The animator can only report on the words it was handed, and once a sentence is
 * glossed that is no longer the sentence. Two things go missing without this:
 * a word nothing can sign never appears at all, so the "not signed" notice in the
 * UI goes quiet about it; and a word that was paraphrased looks like the user
 * typed the substitute.
 *
 * Grammar words the gloss dropped on purpose — the, is, to — are deliberately not
 * added. They are not failures, and listing them would turn every sentence into a
 * wall of warnings.
 *
 * @param {Array?} fromAnimator  the animator's word_mappings
 * @param {Array?} glossTokens   translateToGloss()'s tokens, in sign order
 */
export function mergeMappings(fromAnimator, glossTokens) {
    const animator = Array.isArray(fromAnimator) ? fromAnimator : [];
    if (!Array.isArray(glossTokens) || glossTokens.length === 0) return animator;

    const skipEntry = t => ({
        input: t.from || t.gloss,
        english: null,
        arabic: t.arabic || '',
        status: 'unknown',
        via: 'no_sign',
    });

    // `literal: true` makes the animator's expansion 1:1 with the words we sent,
    // which is what lets the two lists be zipped. If the count ever disagrees —
    // an error reply, a future animator that splits tokens — fall back to leaving
    // its list alone and appending what it could not have known about.
    const signable = glossTokens.filter(t => t.kind !== 'skip');
    if (animator.length !== signable.length) {
        const known = new Set(animator.map(m => m && m.input));
        return animator.concat(
            glossTokens.filter(t => t.kind === 'skip' && !known.has(t.from)).map(skipEntry)
        );
    }

    const out = [];
    let i = 0;
    for (const t of glossTokens) {
        if (t.kind === 'skip') { out.push(skipEntry(t)); continue; }
        const m = animator[i++];
        // Record the word the user actually typed next to the sign that stood in
        // for it. `english` stays set, so this is not reported as a failure.
        out.push(t.kind === 'paraphrase' && t.from && t.from !== m.input
            ? { ...m, from: t.from, via: 'paraphrase' }
            : m);
    }
    return out;
}
