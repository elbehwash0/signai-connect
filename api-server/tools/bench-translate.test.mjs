/**
 * Checks for the benchmark's decisions, not its numbers.
 *
 *     node tools/bench-translate.test.mjs
 *
 * bench-translate.mjs answers one question — "is the after at least as fast as
 * the before, and does it sign no less" — and the answer is a exit code somebody
 * will trust without reading the table. Everything that turns measurements into
 * that answer is here:
 *
 *   * The noise floor. Warm cache hits are single-digit milliseconds, so a
 *     percentage alone flags identical code as a 50% regression. Without the
 *     floor the tool fails constantly and gets ignored, which is worse than
 *     having no tool.
 *   * The floor not swallowing real regressions. The same clamp that hides 2ms
 *     of jitter must not hide 2 seconds, so both ends are pinned.
 *   * Coverage. A run that got faster by signing fewer words has to fail. This
 *     is the one where a passing exit code would be actively misleading.
 *   * Inconclusive. Two runs of the offline rule engine agree perfectly and
 *     prove nothing; that has to be a failure, not a pass.
 *   * Group construction. Groups are derived from the live vocabulary, so this
 *     pins that the Arabic group is Arabic, that literal lookups carry the flag
 *     that makes them literal, that the was-mislabeled group only contains words
 *     the server really has, and that two runs measure the same sentences —
 *     without which the two columns are not comparable at all.
 *
 * No server, no daemon, no network: this runs anywhere Node does.
 */
import { buildGroups, median, coverageOf, netCold, verdict, parseArgs, ms, delta }
    from './bench-translate.mjs';

let failures = 0;
function check(label, ok, detail = '') {
    if (!ok) failures++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  — ${detail}` : ''}`);
}
function eq(label, actual, expected) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    check(label, a === e, `got ${a}, want ${e}`);
}
function group(name) { console.log(`\n${name}`); }

/** verdict() reports to stdout; the tests want its exit code and its text. */
function silently(fn) {
    const real = console.log;
    const lines = [];
    console.log = (...args) => lines.push(args.join(' '));
    try { return { code: fn(), out: lines.join('\n') }; } finally { console.log = real; }
}

// ── 1. Medians ────────────────────────────────────────────────────────────────
group('1. the middle sample, not the average of the outliers');

check('an odd count takes the middle', median([5, 1, 3]) === 3);
check('an even count averages the two middles', median([1, 2, 3, 4]) === 2.5);
check('one sample is its own median', median([7]) === 7);
check('no samples is zero, not NaN', median([]) === 0);
// The reason for medians at all: one 60-second daemon stall in five samples.
check('a single stall does not move it', median([4, 5, 60000, 4, 5]) === 5);

// ── 2. Coverage from a response ───────────────────────────────────────────────
group('2. how many words a response actually signed');

eq('a landmarks payload reports its words and skips',
    coverageOf({ words: ['a', 'b', 'c'], skipped: [{ word: 'd' }], totalFrames: 90 }),
    { signed: 3, skipped: 1, frames: 90 });
eq('a body with nothing in it is zero, not a crash',
    coverageOf(null), { signed: 0, skipped: 0, frames: 0 });
eq('a body with the wrong shapes is zero too',
    coverageOf({ words: 'three', totalFrames: 'lots' }),
    { signed: 0, skipped: 0, frames: 0 });

// ── 3. Groups from a vocabulary ───────────────────────────────────────────────
group('3. the groups are built from what the server actually has');

const VOCAB = [];
for (let i = 0; i < 40; i++) {
    VOCAB.push({ english: `ready${i}`, tier: 'ready', arabic: [`ع${i}`] });
}
for (let i = 0; i < 12; i++) {
    VOCAB.push({ english: `later${i}`, tier: 'fetch', arabic: [`ل${i}`] });
}
VOCAB.push({ english: 'nolabel', tier: 'ready', arabic: [] });
VOCAB.push({ english: 'thank you', tier: 'ready', arabic: ['شكرا'] });

const OPT = { words: 4, groups: null };
const built = buildGroups(VOCAB, ['ready3', 'ready7', 'ready11', 'ready19', 'nosuchword'], OPT);
const byName = Object.fromEntries(built.map(g => [g.name, g]));

check('every expected group is present',
    ['single-ready', 'literal-lookup', 'phrase', 'sentence-english', 'sentence-arabic',
     'was-mislabeled', 'not-downloaded', 'long'].every(n => n in byName),
    Object.keys(byName).join(','));

const readySet = new Set(VOCAB.filter(v => v.tier === 'ready').map(v => v.english));
check('single-ready is one downloaded word per sentence',
    byName['single-ready'].sentences.every(s => readySet.has(s)));
check('literal-lookup asks for a literal lookup',
    byName['literal-lookup'].body.literal === true);
check('and the ordinary groups do not',
    byName['sentence-english'].body.literal === undefined);
// A multi-word vocabulary entry is one sign; splitting it would make the group
// measure two signs and a phrase lookup that never happens. It is also why the
// single-word groups filter spaces out — a space in a name means a phrase.
eq('phrase uses the multi-word entry whole', byName['phrase'].sentences, ['thank you']);
check('and no single-word group picked it up',
    !byName['single-ready'].sentences.includes('thank you')
    && !byName['sentence-english'].sentences.join(' ').includes('thank'));
check('sentence-english is --words words long',
    byName['sentence-english'].sentences.every(s => s.split(' ').length === 4));
check('long is three times that',
    byName['long'].sentences.every(s => s.split(' ').length === 12));

const ARABIC_RE = /[؀-ۿ]/;
check('sentence-arabic is Arabic',
    byName['sentence-arabic'].sentences.every(s => ARABIC_RE.test(s)));
check('and never picks the ready word that has no Arabic label',
    !byName['sentence-arabic'].sentences.join(' ').includes('nolabel'));
check('while the English group is free to use it',
    byName['single-ready'].sentences.includes('nolabel')
    || byName['sentence-english'].sentences.join(' ').includes('nolabel')
    || byName['long'].sentences.join(' ').includes('nolabel'));

check('not-downloaded uses words with no clip',
    byName['not-downloaded'].sentences.join(' ').split(' ').every(w => w.startsWith('later')));

// The reported bug's group. A name the daemon corrected but that is not in the
// vocabulary cannot be animated, so putting it in the group would fail the run
// for the wrong reason.
const mis = byName['was-mislabeled'].sentences.join(' ').split(' ');
check('was-mislabeled only contains words the server has',
    mis.every(w => readySet.has(w)), mis.join(','));
check('and drops the corrected name that is not in the vocabulary',
    !mis.includes('nosuchword'));

// Both phases have to measure the same text or the two columns are unrelated.
const again = buildGroups(VOCAB, ['ready3', 'ready7', 'ready11', 'ready19'], OPT);
eq('a second build produces the same sentences',
    again.map(g => g.sentences), built.map(g => g.sentences));
// ...and not simply the vocabulary in the order it arrived.
check('which are not just the first words in order',
    byName['sentence-english'].sentences[0] !== 'ready0 ready1 ready2 ready3',
    byName['sentence-english'].sentences[0]);

const one = buildGroups(VOCAB, [], { words: 4, groups: ['long'] });
eq('--group narrows to what was asked for', one.map(g => g.name), ['long']);

const empty = buildGroups([], [], OPT);
eq('an empty vocabulary yields no groups', empty, []);

// ── 4. The verdict ────────────────────────────────────────────────────────────
group('4. what counts as a regression');

/** A phase record shaped like runPhase's, with only the fields verdict reads. */
function phase(name, groups, bySource = { groq: 4 }) {
    return {
        phase: name,
        groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, {
            name: k, failures: [], signed: 10, bytesPerFrame: 900, ...v,
        }])),
        // The baseline is this code with no key, so `before` reports the layer off.
        // Saying `true` here would model a comparison that cannot mean anything.
        gloss: { enabled: name !== 'before', calls: 4, totalMs: 100, bySource },
    };
}
const OPTV = { tolerance: 0.15, floor: 25 };

{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } }),
        phase('after', { g: { warmMedian: 90, coldAdjusted: 900 } }),
    ], OPTV));
    check('faster on both, same coverage, passes', r.code === 0, r.out);
    check('and says so', /AT LEAST AS FAST/.test(r.out));
}

{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } }),
        phase('after', { g: { warmMedian: 400, coldAdjusted: 1000 } }),
    ], OPTV));
    check('four times slower warm fails', r.code === 1);
    check('and names the group and the numbers', /g: warm 100ms → 400ms/.test(r.out), r.out);
}

// The floor. 4ms → 6ms is +50% and is two runs of the same code.
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 4, coldAdjusted: 7 } }),
        phase('after', { g: { warmMedian: 6, coldAdjusted: 19 } }),
    ], OPTV));
    check('a few milliseconds of jitter is not a regression', r.code === 0, r.out);
}
// The same clamp must not hide a real one.
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 4, coldAdjusted: 7 } }),
        phase('after', { g: { warmMedian: 2400, coldAdjusted: 7 } }),
    ], OPTV));
    check('but 4ms to 2.4s is', r.code === 1, r.out);
}
// Cold gets twice the allowance because it is one sample including a real render.
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 50, coldAdjusted: 4000 } }),
        phase('after', { g: { warmMedian: 50, coldAdjusted: 5000 } }),
    ], OPTV));
    check('cold within twice the allowance passes', r.code === 0, r.out);
}
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 50, coldAdjusted: 4000 } }),
        phase('after', { g: { warmMedian: 50, coldAdjusted: 9000 } }),
    ], OPTV));
    check('and beyond it does not', r.code === 1, r.out);
    check('reported as the adjusted column, not raw cold',
        /cold less gloss/.test(r.out), r.out);
}

// The one that matters most: faster because it did less.
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000, signed: 20 } }),
        phase('after', { g: { warmMedian: 40, coldAdjusted: 400, signed: 14 } }),
    ], OPTV));
    check('twice as fast but signing six fewer words fails', r.code === 1, r.out);
    check('and says why', /not faster/.test(r.out), r.out);
}
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000, signed: 14 } }),
        phase('after', { g: { warmMedian: 100, coldAdjusted: 1000, signed: 20 } }),
    ], OPTV));
    check('signing more is a note, not a problem', r.code === 0, r.out);
    check('and it is reported', /6 more word/.test(r.out), r.out);
}

// Two runs of the rule engine agree with each other and prove nothing.
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } }, { rules: 4 }),
        phase('after', { g: { warmMedian: 90, coldAdjusted: 900 } }, { rules: 4 }),
    ], OPTV));
    check('a run that never reached Groq fails as inconclusive', r.code === 1, r.out);
    check('and distinguishes a loaded key from a missing one',
        /calls themselves failed/.test(r.out), r.out);
}
{
    const noKey = phase('after', { g: { warmMedian: 90, coldAdjusted: 900 } }, { rules: 4 });
    noKey.gloss.enabled = false;
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } }, { rules: 4 }),
        noKey,
    ], OPTV));
    check('a missing key says to set the key', /No key is loaded/.test(r.out), r.out);
}

// A failed request is a problem even when every timing looks fine.
{
    const bad = phase('after', { g: { warmMedian: 90, coldAdjusted: 900 } });
    bad.groups.g.failures = [{ sentence: 'x', why: 'timeout' }];
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } }), bad,
    ], OPTV));
    check('a request that failed fails the run', r.code === 1);
    check('with the reason attached', /timeout/.test(r.out), r.out);
}

// The wire format was deliberately left alone; a change is worth saying out loud.
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000, bytesPerFrame: 900 } }),
        phase('after', { g: { warmMedian: 100, coldAdjusted: 1000, bytesPerFrame: 1400 } }),
    ], OPTV));
    check('a moved payload size is noted', /wire format moved/.test(r.out), r.out);
    check('but does not fail the run on its own', r.code === 0, r.out);
}

// A single phase is a measurement, not a comparison, and cannot fail on a delta.
{
    const r = silently(() => verdict([
        phase('only', { g: { warmMedian: 100, coldAdjusted: 1000 } }),
    ], OPTV));
    check('one phase alone just reports', r.code === 0 && /MEASURED/.test(r.out), r.out);
}

// A group present in one phase and not the other is skipped rather than crashing.
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 }, extra: { warmMedian: 1 } }),
        phase('after', { g: { warmMedian: 90, coldAdjusted: 900 } }),
    ], OPTV));
    check('an unmatched group is skipped, not compared against nothing', r.code === 0, r.out);
}

// ── 4b. The baseline has to be the layer switched off ─────────────────────────
group('4b. a baseline that is not a baseline');

{
    const on = phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } });
    on.gloss.enabled = true;
    const r = silently(() => verdict([
        on, phase('after', { g: { warmMedian: 100, coldAdjusted: 1000 } }),
    ], OPTV));
    check('a before phase with the layer still on fails', r.code === 1, r.out);
    check('and says the columns are the same code path', /not a baseline/.test(r.out), r.out);
}
{
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } }),
        phase('after', { g: { warmMedian: 100, coldAdjusted: 1000 } }),
    ], OPTV));
    check('while the ordinary pairing does not complain', r.code === 0, r.out);
}
// A dropped /api/status leaves runPhase unable to say which path answered. Saying
// "no key" then would send somebody to edit a .env that is already correct.
{
    const blind = phase('after', { g: { warmMedian: 100, coldAdjusted: 1000 } }, { rules: 4 });
    blind.gloss.unknown = true;
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } }, { rules: 4 }), blind,
    ], OPTV));
    check('an unreadable status says so instead of blaming the key',
        /which path was taken is unknown/.test(r.out) && !/No key is loaded/.test(r.out), r.out);
}
{
    const some = phase('after', { g: { warmMedian: 100, coldAdjusted: 1000 } });
    some.gloss.unmeasured = 3;
    const r = silently(() => verdict([
        phase('before', { g: { warmMedian: 100, coldAdjusted: 1000 } }), some,
    ], OPTV));
    check('unmeasured gloss time is disclosed as a note',
        /no readable gloss cost/.test(r.out), r.out);
    check('and does not fail the run by itself', r.code === 0, r.out);
}

// ── 4c. Subtracting the gloss from the right sentence ─────────────────────────
group('4c. the gloss cost comes off the sentence that paid it');

eq('each sentence loses its own gloss time',
    netCold([1000, 1200, 900], [200, 400, 100]), [800, 800, 800]);
// The bug this replaced: one sentence whose gloss fell back cost the whole budget,
// that total was averaged over the group, and the average came off every sentence —
// so the column read 0ms, and verdict's `x > 0` guard then skipped the cold
// assertion entirely. A regression detector that switches itself off in the slow
// run is worse than not having one.
{
    const cold = [3000, 3100, 3050, 3080], gloss = [800, 850, 5200, 820];
    eq('a single expensive gloss does not drag the others under',
        netCold(cold, gloss), [2200, 2250, 0, 2260]);
    const perSentence = gloss.reduce((a2, b2) => a2 + b2, 0) / gloss.length;
    check('which the group-average version understated by half',
        Math.round(median(cold) - perSentence) === 1148
        && median(netCold(cold, gloss)) === 2225,
        `${Math.round(median(cold) - perSentence)} vs ${median(netCold(cold, gloss))}`);
}
eq('an unreadable cost is charged to the animation, never guessed',
    netCold([1000, 1000], [null, 300]), [1000, 700]);
eq('and a gloss longer than the request clamps at zero, not below',
    netCold([100], [5200]), [0]);

// ── 5. Formatting and options ─────────────────────────────────────────────────
group('5. the table reads the way it claims to');

check('sub-second times are milliseconds', ms(420) === '420ms');
check('and longer ones are seconds', ms(4200) === '4.20s');
check('a slower after is signed', delta(100, 150).trim() === '+50%');
check('a faster one is not', delta(100, 50).trim() === '-50%');
check('a zero baseline has no percentage', delta(0, 50).trim() === '—');

const opt = parseArgs(['--repeats', '5', '--tolerance', '0.3', '--floor', '10',
                       '--phase', 'after', '--group', 'long,phrase']);
check('options parse', opt.repeats === 5 && opt.tolerance === 0.3 && opt.floor === 10);
eq('a single phase is a list of one', opt.phases, ['after']);
eq('groups split on commas', opt.groups, ['long', 'phrase']);
check('and the defaults are the documented ones',
    parseArgs([]).repeats === 3 && parseArgs([]).tolerance === 0.15
    && parseArgs([]).floor === 25 && parseArgs([]).words === 6);

console.log(`\n${failures === 0 ? 'ALL BENCH HARNESS CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
