/**
 * Checks for the grammar-mode module.
 *
 * The interesting part of this file is not the toggle — it is that the stored
 * value is outside the code's control. A hand-edited localStorage entry, or one
 * left by an older build, must not reach the server: `grammar` is resolved
 * leniently there (anything that is not 'english' is ASL), so an unvalidated
 * string would silently sign in ASL while the switch on screen read English.
 * That is invisible in a browser and one assertion here.
 *
 * Run:  node frontend/src/lib/grammarMode.test.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// Same approach as pacer.test.mjs: the module body is plain JavaScript once the
// signatures are stripped, so running the real source avoids a bundler and keeps
// this test honest about what ships. Each replacement is exact rather than a
// pattern, so an edit that changes a signature fails loudly here instead of
// quietly testing a different function.
const src = readFileSync(join(here, 'grammarMode.ts'), 'utf8');
const js = src
    .replace("export type GrammarMode = 'english' | 'asl';", '')
    .replace(': readonly GrammarMode[] =', ' =')
    .replace(': GrammarMode = ', ' = ')
    .replace(/: Record<GrammarMode, string> =/g, ' =')
    .replace('isGrammarMode(value: unknown): value is GrammarMode', 'isGrammarMode(value)')
    .replace('otherGrammarMode(mode: GrammarMode): GrammarMode', 'otherGrammarMode(mode)')
    .replace('readGrammarMode(): GrammarMode', 'readGrammarMode()')
    .replace('let stored: string | null = null;', 'let stored = null;')
    .replace('writeGrammarMode(mode: GrammarMode): GrammarMode', 'writeGrammarMode(mode)')
    .replace(/^export /gm, '');
if (js.includes('GrammarMode>') || js.includes(': GrammarMode')) {
    throw new Error('a type annotation survived the strip — update the replacements');
}

// `localStorage` is a parameter, so it shadows the global the module reads and
// each case gets its own store with no leakage between them.
const build = new Function('localStorage', `${js}
    return { isGrammarMode, otherGrammarMode, readGrammarMode, writeGrammarMode,
             DEFAULT_GRAMMAR_MODE, GRAMMAR_MODES, GRAMMAR_LABELS, GRAMMAR_HINTS };`);

function fakeStore(initial = {}) {
    const data = { ...initial };
    return {
        data,
        getItem: k => (k in data ? data[k] : null),
        setItem: (k, v) => { data[k] = String(v); },
    };
}

const throwingStore = {
    getItem() { throw new Error('storage disabled'); },
    setItem() { throw new Error('storage disabled'); },
};

let failures = 0;
function check(label, actual, expected) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
    if (!ok) console.log(`        expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// ── The default ───────────────────────────────────────────────────────────────
{
    const m = build(fakeStore());
    check('default is English', m.DEFAULT_GRAMMAR_MODE, 'english');
    check('nothing stored reads as English', m.readGrammarMode(), 'english');
    check('both modes offered, English first', m.GRAMMAR_MODES, ['english', 'asl']);
    check('every mode has a label',
        m.GRAMMAR_MODES.map(x => typeof m.GRAMMAR_LABELS[x]), ['string', 'string']);
    check('every mode has a hint',
        m.GRAMMAR_MODES.map(x => typeof m.GRAMMAR_HINTS[x]), ['string', 'string']);
    check('the labels are the user\'s words',
        [m.GRAMMAR_LABELS.english, m.GRAMMAR_LABELS.asl],
        ['English Grammar', 'ASL Grammar']);
}

// ── Recognition ───────────────────────────────────────────────────────────────
{
    const m = build(fakeStore());
    check('english is a mode', m.isGrammarMode('english'), true);
    check('asl is a mode', m.isGrammarMode('asl'), true);
    check('ASL uppercase is not', m.isGrammarMode('ASL'), false);
    check('an empty string is not', m.isGrammarMode(''), false);
    check('null is not', m.isGrammarMode(null), false);
    check('undefined is not', m.isGrammarMode(undefined), false);
    check('an object is not', m.isGrammarMode({ mode: 'asl' }), false);
}

// ── Reading a stored choice ───────────────────────────────────────────────────
{
    check('a stored asl is honoured',
        build(fakeStore({ 'signai.grammar_mode': 'asl' })).readGrammarMode(), 'asl');
    // The one that matters: a value from outside this code must not be trusted.
    check('a junk value falls back instead of being passed on',
        build(fakeStore({ 'signai.grammar_mode': 'ASL Grammar' })).readGrammarMode(), 'english');
    check('an empty stored value falls back',
        build(fakeStore({ 'signai.grammar_mode': '' })).readGrammarMode(), 'english');
    // Private browsing throws on access rather than returning null.
    check('storage that throws still yields a working mode',
        build(throwingStore).readGrammarMode(), 'english');
}

// ── Writing ───────────────────────────────────────────────────────────────────
{
    const store = fakeStore();
    const m = build(store);
    check('write returns what it stored', m.writeGrammarMode('asl'), 'asl');
    check('written under a namespaced key', Object.keys(store.data), ['signai.grammar_mode']);
    check('round-trips', m.readGrammarMode(), 'asl');
    check('and back again', [m.writeGrammarMode('english'), m.readGrammarMode()],
        ['english', 'english']);
    // A bad argument is coerced rather than stored, so a later read cannot be the
    // one that has to cope with it.
    check('a junk argument stores the default', m.writeGrammarMode('klingon'), 'english');
    check('storage that throws does not throw out of write',
        build(throwingStore).writeGrammarMode('asl'), 'asl');
}

// ── Toggling ──────────────────────────────────────────────────────────────────
{
    const m = build(fakeStore());
    check('english toggles to asl', m.otherGrammarMode('english'), 'asl');
    check('asl toggles to english', m.otherGrammarMode('asl'), 'english');
    check('toggling twice returns', m.otherGrammarMode(m.otherGrammarMode('asl')), 'asl');
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
