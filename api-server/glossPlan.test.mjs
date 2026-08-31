/**
 * Checks for glossPlan.js — how a gloss result becomes an animator request.
 *
 * Run:  node glossPlan.test.mjs
 *
 * The load-bearing check is the first group: a sentence the gloss layer did not
 * rewrite must produce byte-for-byte the cache identity it produced before the
 * gloss layer existed. If that ever breaks, every animation already rendered on
 * every machine is orphaned at once, and the first request after the deploy pays
 * to re-render work that was already done.
 */

import assert from 'node:assert';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

// Keep gloss.js's cache out of the real .cache directory even though nothing
// here writes to it — a test that touches shared state is a test that will
// eventually explain a bug that is not there.
process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'glossplan-'));

const { planAnimation, mergeSkipped, mergeMappings } = await import('./glossPlan.js');
// Only the version number is borrowed. The hash *format* below is still written
// out by hand, because the whole point of these two functions is to recompute
// the identity independently of the code that produces it. Taking the number
// from the source is what stops every bump from silently turning this file's
// comparisons into "v2 equals v2" while the server has moved to v3.
const { ANIMATION_CACHE_VERSION } = await import('./cacheKeys.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function group(name) { console.log(`\n${name}`); }

// The exact expression server.js used before the gloss layer, transcribed from
// the pre-change source. Escapes, not literal marks, so an editor that
// normalises text cannot quietly change what this compares against.
function legacyNormalizeArabic(text) {
    let t = text.replace(/[ؗ-ًؚ-ْ]/g, '');
    t = t.replace(/[أإآ]/g, 'ا');
    t = t.replace(/ى/g, 'ي');
    return t;
}
function legacyKey(sentence, { literal = false, landmarks = false } = {}) {
    return `${landmarks ? 'landmarks' : 'sprite'}:${literal ? 'lit:' : ''}${legacyNormalizeArabic(sentence)}`;
}
function legacyHash(sentence, { literal = false } = {}) {
    return crypto.createHash('md5')
        .update(`v${ANIMATION_CACHE_VERSION}:${literal ? 'lit:' : ''}${legacyNormalizeArabic(sentence)}`)
        .digest('hex');
}
function hashOf(plan, literal = false) {
    return crypto.createHash('md5')
        .update(`v${ANIMATION_CACHE_VERSION}:${literal ? 'lit:' : ''}${plan.cacheBody}`)
        .digest('hex');
}

// ── 1. Nothing was rewritten: the identity must not move ─────────────────────
group('1. an unrewritten sentence keeps the identity it always had');
{
    const cases = [
        ['hello', {}],
        ['hello', { literal: true }],
        ['hello', { landmarks: true }],
        ['thank you', { landmarks: true, literal: true }],
        ['مرحباً', { landmarks: true }],          // مرحباً, diacritic
        ['أهلاً وسهلا', {}],  // أهلاً وسهلا, alef forms
        ['على', {}],                                             // على, alef maqsura
    ];
    let mismatch = null;
    for (const [sentence, opts] of cases) {
        // Three ways the gloss layer can decline to rewrite: it threw, it is
        // disabled, or it answered with the input unchanged.
        const glosses = [
            null,
            { rewritten: false, words: ['hello'], arabic: [''], skipped: [] },
            { rewritten: true, words: [], arabic: [], skipped: [] },
        ];
        for (const gloss of glosses) {
            const plan = planAnimation({ sentence, gloss, ...opts });
            if (plan.sentenceKey !== legacyKey(sentence, opts) ||
                hashOf(plan, opts.literal) !== legacyHash(sentence, opts)) {
                mismatch = `${JSON.stringify(sentence)} ${JSON.stringify(opts)} gloss=${JSON.stringify(gloss)}`;
                break;
            }
        }
        if (mismatch) break;
    }
    check('key and hash match the pre-gloss formula for every shape', mismatch === null, mismatch);

    const plan = planAnimation({ sentence: 'hello there', gloss: null });
    check('the daemon still receives raw text', plan.request.sentence === 'hello there');
    check('no words list is sent', !('words' in plan.request));
    check('literal is omitted rather than false', plan.request.literal === undefined,
        JSON.stringify(plan.request));
    check('nothing is reported as skipped', plan.glossSkipped === null);
    check('rewritten is false', plan.rewritten === false);

    const lit = planAnimation({ sentence: 'a', gloss: null, literal: true });
    check('a dictionary lookup keeps literal: true', lit.request.literal === true);
}

// ── 2. A rewrite goes down as an ordered gloss list ──────────────────────────
group('2. a rewritten sentence is sent as words, never as text');
{
    const gloss = {
        rewritten: true,
        words: ['tomorrow', 'you', 'go', 'store'],
        arabic: ['غدا', '', '', ''],
        skipped: [],
        source: 'groq',
        model: 'llama-3.1-8b-instant',
        latencyMs: 210,
    };
    const plan = planAnimation({ sentence: 'are you going to the store tomorrow', gloss });

    check('rewritten is true', plan.rewritten === true);
    check('the gloss list is sent in order',
        plan.request.words.join(' ') === 'tomorrow you go store', plan.request.words.join(' '));
    // The daemon tests `if sentence:` before `elif words:`. A stray sentence key
    // would silently win and the whole rewrite would be discarded.
    check('the sentence field is absent, so the daemon cannot prefer it',
        !('sentence' in plan.request), JSON.stringify(Object.keys(plan.request)));
    check('literal: true rides along', plan.request.literal === true);
    check('captions travel with the words',
        plan.request.arabic_words.length === 4 && plan.request.arabic_words[0] === 'غدا');
    check('the identity differs from signing the sentence as typed',
        plan.sentenceKey !== legacyKey('are you going to the store tomorrow'));
    check('the identity is derived from the signs, not the input',
        plan.cacheBody === 'g:tomorrow you go store|', plan.cacheBody);

    // Two different inputs that sign identically should reuse one animation —
    // that is the point of keying on the gloss.
    const same = planAnimation({
        sentence: 'tomorrow, are you going to the store?',
        gloss: { ...gloss },
    });
    check('two inputs with the same signs share one animation',
        same.sentenceKey === plan.sentenceKey);

    const spriteVsLandmarks = planAnimation({
        sentence: 'are you going to the store tomorrow', gloss, landmarks: true,
    });
    check('sprite and landmarks stay separate',
        spriteVsLandmarks.sentenceKey !== plan.sentenceKey);

    plan.request.words.push('mutated');
    check('the returned list is a copy, so a caller cannot corrupt the gloss',
        gloss.words.length === 4, `gloss.words=${gloss.words.join(',')}`);
}

// ── 3. Dropped words are part of the identity and of the answer ──────────────
group('3. words with no sign are carried, not silently lost');
{
    const base = { rewritten: true, words: ['i', 'walk'], arabic: ['', ''] };
    const a = planAnimation({ sentence: 'i perambulate', gloss: { ...base, skipped: [{ word: 'perambulate', reason: 'no_sign' }] } });
    const b = planAnimation({ sentence: 'i saunter', gloss: { ...base, skipped: [{ word: 'saunter', reason: 'no_sign' }] } });
    const c = planAnimation({ sentence: 'i walk', gloss: { ...base, skipped: [] } });

    check('the same signs with different drops are different responses',
        a.sentenceKey !== b.sentenceKey, `${a.cacheBody} vs ${b.cacheBody}`);
    check('signing everything is a third identity',
        c.sentenceKey !== a.sentenceKey && c.sentenceKey !== b.sentenceKey);
    check('the dropped word is handed to the caller',
        a.glossSkipped && a.glossSkipped[0].word === 'perambulate');
    check('an empty skip list is reported as nothing rather than []',
        c.glossSkipped === null);
}

// ── 4. Merging the two sources of "no sign for this" ────────────────────────
group('4. merging the animator skips with the gloss skips');
{
    const fromAnimator = [{ word: 'zebra', reason: 'no_data' }];
    const fromGloss = [{ word: 'perambulate', reason: 'no_sign' }];

    const merged = mergeSkipped(fromAnimator, fromGloss);
    check('both sources survive', merged.length === 2);
    check('the animator entry keeps its reason',
        merged[0].word === 'zebra' && merged[0].reason === 'no_data');
    check('the gloss entry keeps its reason',
        merged[1].word === 'perambulate' && merged[1].reason === 'no_sign');

    const dup = mergeSkipped([{ word: 'zebra', reason: 'no_data' }], [{ word: 'zebra', reason: 'no_sign' }]);
    check('a word both sides dropped is listed once', dup.length === 1, JSON.stringify(dup));
    check('the animator reason wins, because it is the more specific one',
        dup[0].reason === 'no_data');

    check('nothing to merge returns the original array',
        mergeSkipped(fromAnimator, []) === fromAnimator);
    check('nothing to merge returns the original array for null',
        mergeSkipped(fromAnimator, null) === fromAnimator);
    check('a missing animator list still yields the gloss list',
        mergeSkipped(undefined, fromGloss).length === 1);
    check('both missing yields an empty array',
        Array.isArray(mergeSkipped(undefined, undefined)) && mergeSkipped(undefined, undefined).length === 0);
    check('malformed entries are dropped rather than thrown on',
        mergeSkipped([], [null, { word: 'ok' }]).length === 1);
}

// ── 5. The guard against sending an empty word list ─────────────────────────
group('5. an empty rewrite falls back instead of erroring the daemon');
{
    // The daemon answers "No signable words found" when nothing resolves. If a
    // gloss came back with everything dropped, sending it would turn a sentence
    // we could partly sign into a hard failure — so treat it as no rewrite.
    const plan = planAnimation({
        sentence: 'perambulate hither',
        gloss: { rewritten: true, words: [], arabic: [], skipped: [{ word: 'perambulate' }] },
    });
    check('the raw sentence is sent instead', plan.request.sentence === 'perambulate hither');
    check('rewritten reports false', plan.rewritten === false);
    check('the identity is the plain-sentence one',
        plan.sentenceKey === legacyKey('perambulate hither'));

    const missingArabic = planAnimation({
        sentence: 'i walk', gloss: { rewritten: true, words: ['i', 'walk'], skipped: [] },
    });
    check('a gloss with no arabic array still produces a valid request',
        Array.isArray(missingArabic.request.arabic_words) && missingArabic.request.arabic_words.length === 0);
}

// ── 6. Every typed word is still accounted for ──────────────────────────────
group('6. word_mappings accounts for words the animator never saw');
{
    // "i perambulate to school" glossed as i / walk / school: "to" was dropped as
    // grammar, "perambulate" was paraphrased to "walk".
    const tokens = [
        { gloss: 'i', arabic: 'انا', kind: 'sign', from: 'i', via: 'exact' },
        { gloss: 'walk', arabic: 'امشي', kind: 'paraphrase', from: 'perambulate', via: 'exact' },
        { gloss: 'school', arabic: 'مدرسة', kind: 'sign', from: 'school', via: 'exact' },
    ];
    const animator = [
        { input: 'i', english: 'i', arabic: 'انا', status: 'exact', via: null },
        { input: 'walk', english: 'walk', arabic: 'امشي', status: 'exact', via: null },
        { input: 'school', english: 'school', arabic: 'مدرسة', status: 'exact', via: null },
    ];
    const merged = mergeMappings(animator, tokens);
    check('one entry per sign, nothing invented', merged.length === 3, `${merged.length}`);
    check('the paraphrased entry records what the user typed',
        merged[1].from === 'perambulate' && merged[1].via === 'paraphrase',
        JSON.stringify(merged[1]));
    check('and still reports a sign, so it is not flagged as unsigned',
        merged[1].english === 'walk');
    check('the grammar word that was dropped is not listed as a failure',
        !merged.some(m => m.input === 'to'));
    check('untouched entries are passed through by identity', merged[0] === animator[0]);

    // A word nothing can sign has to reach the UI, or the notice goes quiet.
    const withSkip = mergeMappings(
        [{ input: 'i', english: 'i', arabic: '', status: 'exact', via: null }],
        [
            { gloss: 'i', arabic: '', kind: 'sign', from: 'i', via: 'exact' },
            { gloss: 'gizmoish', arabic: '', kind: 'skip', from: 'gizmoish', via: 'none' },
        ]
    );
    check('an unsignable word is added', withSkip.length === 2, `${withSkip.length}`);
    check('with no english, which is what the UI keys the notice off',
        withSkip[1].input === 'gizmoish' && withSkip[1].english === null,
        JSON.stringify(withSkip[1]));
    check('and a status that is not "stop", so it is not treated as grammar',
        withSkip[1].status === 'unknown');
    check('in the position it was typed in, not appended blindly',
        withSkip[0].input === 'i' && withSkip[1].input === 'gizmoish');

    // Alignment can only be assumed when the counts agree.
    const misaligned = mergeMappings(
        [{ input: 'i', english: 'i' }, { input: 'stray', english: 'stray' }],
        [
            { gloss: 'i', kind: 'sign', from: 'i' },
            { gloss: 'gizmoish', kind: 'skip', from: 'gizmoish' },
        ]
    );
    check('a count mismatch leaves the animator list intact',
        misaligned[0].input === 'i' && misaligned[1].input === 'stray');
    check('and still appends what the animator could not know about',
        misaligned.length === 3 && misaligned[2].input === 'gizmoish',
        JSON.stringify(misaligned.map(m => m.input)));

    check('no tokens means the animator list is returned untouched',
        mergeMappings(animator, null) === animator);
    check('no animator list and no tokens is an empty list',
        mergeMappings(undefined, undefined).length === 0);
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length > 0) {
    console.log(failures.map(f => `  - ${f}`).join('\n'));
    process.exit(1);
}
console.log('ALL GLOSS PLAN CHECKS PASSED');
assert.ok(true);
