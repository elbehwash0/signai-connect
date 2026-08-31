/**
 * Checks for cacheKeys.js — the names every cache is keyed on.
 *
 * Run:  node cacheKeys.test.mjs
 *
 * This file exists because two modules used to compute these names separately
 * and disagreed, so the tool that deleted cached animations looked for
 * directories that had never existed. Nothing here talks to the network, the
 * filesystem, or Python.
 *
 * Arabic and invisible characters are built with String.fromCodePoint rather
 * than typed, for two reasons: an editor that normalises text cannot quietly
 * change what is being compared, and a reviewer can see which code point is
 * meant without trusting a font.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// gloss.js resolves its cache directory when it loads, and section 5 imports it.
// Point it at a temp directory so a check run can never read or write the cache a
// dev server is using.
process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cachekeys-'));

const {
    ANIMATION_CACHE_VERSION,
    normalizeArabic,
    normalizeSentence,
    planKey,
    sessionIdFor,
    stripInvisible,
} = await import('./cacheKeys.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function group(name) { console.log(`\n${name}`); }

const cp = (...codes) => String.fromCodePoint(...codes);
const ALEF = 0x0627;
const ALEF_HAMZA_ABOVE = 0x0623;
const ALEF_HAMZA_BELOW = 0x0625;
const ALEF_MADDA = 0x0622;
const YEH = 0x064A;
const ALEF_MAKSURA = 0x0649;
const FATHA = 0x064E;
const SHADDA = 0x0651;
const LAM = 0x0644;
const RLM = 0x200F;
const ZWJ = 0x200D;
const BOM = 0xFEFF;

// ── 1. The animation identity ────────────────────────────────────────────────
group('1. an animation directory is named the one way the deleter also computes');
{
    const expected = 'anim_' + crypto.createHash('md5')
        .update(`v${ANIMATION_CACHE_VERSION}:hello world`).digest('hex');
    check('the format is anim_<md5 of v<N>:body>',
        sessionIdFor('hello world') === expected,
        `${sessionIdFor('hello world')} vs ${expected}`);

    const lit = 'anim_' + crypto.createHash('md5')
        .update(`v${ANIMATION_CACHE_VERSION}:lit:u`).digest('hex');
    check('a literal lookup is marked, because "u" is a letter there and a word elsewhere',
        sessionIdFor('u', true) === lit, sessionIdFor('u', true));
    check('and so is not the same animation as the sentence "u"',
        sessionIdFor('u', true) !== sessionIdFor('u', false));

    check('the version is in every name, so a bump retires what is on disk',
        sessionIdFor('x') !== 'anim_' + crypto.createHash('md5').update('x').digest('hex'));
    check('the version is the number the source declares',
        ANIMATION_CACHE_VERSION === 3, `${ANIMATION_CACHE_VERSION}`);

    // The identity is deliberately *not* folded: a sentence keeps its case and
    // punctuation, so animations rendered before the gloss layer existed are
    // still found. Only the pointer folds.
    check('case is part of the identity, not folded away',
        sessionIdFor('Water') !== sessionIdFor('water'));
}

// ── 2. Arabic folding ────────────────────────────────────────────────────────
group('2. Arabic that looks the same resolves the same');
{
    const bare = cp(ALEF, LAM, ALEF);
    check('the three hamza-bearing alefs fold to a bare alef',
        normalizeArabic(cp(ALEF_HAMZA_ABOVE, LAM, ALEF)) === bare &&
        normalizeArabic(cp(ALEF_HAMZA_BELOW, LAM, ALEF)) === bare &&
        normalizeArabic(cp(ALEF_MADDA, LAM, ALEF)) === bare,
        JSON.stringify([
            normalizeArabic(cp(ALEF_HAMZA_ABOVE, LAM, ALEF)),
            normalizeArabic(cp(ALEF_HAMZA_BELOW, LAM, ALEF)),
            normalizeArabic(cp(ALEF_MADDA, LAM, ALEF)),
        ]));
    check('alef maksura folds to yeh',
        normalizeArabic(cp(ALEF_MAKSURA)) === cp(YEH));
    check('diacritics are dropped',
        normalizeArabic(cp(ALEF, FATHA, LAM, SHADDA, ALEF)) === bare,
        normalizeArabic(cp(ALEF, FATHA, LAM, SHADDA, ALEF)));
    check('but the letters themselves are kept',
        normalizeArabic(bare) === bare);
    check('Latin text is untouched', normalizeArabic('Store!') === 'Store!');
}

// ── 3. Invisible characters ──────────────────────────────────────────────────
group('3. marks that do not show on screen do not split a cache entry either');
{
    check('a right-to-left mark is removed',
        stripInvisible(`a${cp(RLM)}b`) === 'ab');
    check('so are the zero-width joiner and the byte-order mark',
        stripInvisible(`a${cp(ZWJ)}b${cp(BOM)}`) === 'ab');
    check('Arabic letters survive the strip',
        stripInvisible(cp(ALEF, LAM, ALEF)) === cp(ALEF, LAM, ALEF));
    check('two sentences that look identical reach one pointer',
        planKey({ sentence: `hello${cp(RLM)} world` }) === planKey({ sentence: 'hello world' }));
}

// ── 4. The pointer key folds; the identity does not ──────────────────────────
group('4. the pointer key answers "is this the same thing to type"');
{
    const base = planKey({ sentence: 'Are you going to the store tomorrow?' });
    check('case is folded',
        planKey({ sentence: 'ARE YOU GOING TO THE STORE TOMORROW?' }) === base);
    check('punctuation is folded',
        planKey({ sentence: 'are you going to the store tomorrow' }) === base);
    check('runs of whitespace are folded',
        planKey({ sentence: '  are   you  going to  the store tomorrow ' }) === base);

    check('apostrophes are kept, because the resolver acts on them',
        planKey({ sentence: "don't" }) !== planKey({ sentence: 'dont' }));
    check('and hyphens, for the same reason',
        planKey({ sentence: 'e-mail' }) !== planKey({ sentence: 'email' }));

    check('the mode is part of the key, because the payload shapes differ',
        planKey({ sentence: 'water', landmarks: true }) !== planKey({ sentence: 'water' }));
    check('and so is the literal flag',
        planKey({ sentence: 'u', literal: true }) !== planKey({ sentence: 'u' }));

    const expectedPointer = crypto.createHash('md5')
        .update(`v${ANIMATION_CACHE_VERSION}:sprite:water`).digest('hex');
    check('the format is md5 of v<N>:<mode>:<folded>',
        planKey({ sentence: 'Water!' }) === expectedPointer,
        `${planKey({ sentence: 'Water!' })} vs ${expectedPointer}`);
    check('so a version bump does not serve frames that were retired',
        planKey({ sentence: 'water' })
            !== crypto.createHash('md5').update('sprite:water').digest('hex'));

    check('a pointer key is a bare hash, never a session id',
        /^[0-9a-f]{32}$/.test(base), base);
    check('so it can never be confused with the gloss identity key',
        !base.includes(':'));
}

// ── 4b. The grammar mode ─────────────────────────────────────────────────────
group('4b. the two grammar modes are two different pointers, one identity');
{
    // The pointer is keyed on the raw sentence, before anything has been glossed,
    // so it is the one key where the modes are indistinguishable unless it says
    // so. Two failures without the segment, and the second is the worse one:
    // switching to English replays the ASL animation from the pointer, and two
    // requests for one sentence in different modes arriving together are
    // deduplicated into one — handing one caller the other's word order.
    check('English and ASL are different pointers',
        planKey({ sentence: 'i go store tomorrow', grammar: 'english' })
            !== planKey({ sentence: 'i go store tomorrow', grammar: 'asl' }));
    check('ASL is the unmarked default, so pointers written before the mode existed still resolve',
        planKey({ sentence: 'i go store tomorrow' })
            === planKey({ sentence: 'i go store tomorrow', grammar: 'asl' }));
    check('an unknown grammar is ASL, matching how the endpoint resolves it',
        planKey({ sentence: 'water', grammar: 'klingon' })
            === planKey({ sentence: 'water', grammar: 'asl' }));

    // Each dimension has to survive the others being set, or a combination
    // collides while every pair looks fine.
    const combos = [false, true].flatMap(literal =>
        [false, true].flatMap(landmarks =>
            ['asl', 'english'].map(grammar =>
                planKey({ sentence: 'u', literal, landmarks, grammar }))));
    check('grammar, mode and literal are eight distinct keys, not three overlapping ones',
        new Set(combos).size === 8, `${new Set(combos).size} distinct of 8`);

    const expectedEnglish = crypto.createHash('md5')
        .update(`v${ANIMATION_CACHE_VERSION}:sprite:eng:water`).digest('hex');
    check('the English segment sits after the mode and before the literal marker',
        planKey({ sentence: 'Water!', grammar: 'english' }) === expectedEnglish,
        `${planKey({ sentence: 'Water!', grammar: 'english' })} vs ${expectedEnglish}`);

    // The assertion that proves nothing on disk is orphaned. `sessionIdFor` takes
    // no grammar at all — for a rewritten gloss the body *is* the gloss words, so
    // the two modes already differ by content, and for a non-rewritten one both
    // modes produce the same animation and should share the directory.
    // `literal` has a default, so the declared arity is 1. Either way the point
    // stands: there is no third parameter for a grammar to arrive through.
    check('sessionIdFor takes no grammar argument',
        sessionIdFor.length === 1 && !/grammar/.test(sessionIdFor.toString()),
        `arity ${sessionIdFor.length}`);
    const legacy = 'anim_' + crypto.createHash('md5')
        .update(`v3:g:tomorrow i go store|`).digest('hex');
    check('an animation directory is byte-identical to the name it had before this feature',
        sessionIdFor('g:tomorrow i go store|') === legacy,
        sessionIdFor('g:tomorrow i go store|'));
    check('and a literal one too',
        sessionIdFor('u', true) === 'anim_' + crypto.createHash('md5')
            .update('v3:lit:u').digest('hex'));
    check('the animation cache version is still 3, so nothing is re-rendered',
        ANIMATION_CACHE_VERSION === 3, `${ANIMATION_CACHE_VERSION}`);
}

// ── 5. The one folding two modules have to agree on ──────────────────────────
group('5. gloss.js and cacheKeys.js fold Arabic identically');
{
    // gloss.js keys its own cache on its own copy of this function. If the two
    // ever drift, one module decides two sentences are the same and the other
    // decides they are not — which shows up as a gloss cache that appears to work
    // and a pointer cache that never hits, or the reverse. There is no way to
    // notice that by reading either file.
    const gloss = await import('./gloss.js');
    const samples = [
        cp(ALEF_HAMZA_ABOVE, LAM, ALEF),
        cp(ALEF_MADDA, LAM, ALEF_MAKSURA),
        cp(ALEF, FATHA, LAM, SHADDA, ALEF),
        cp(ALEF_HAMZA_BELOW) + 'x' + cp(ALEF_MAKSURA),
        'plain latin',
        '',
    ];
    const disagreements = samples.filter(s => gloss.normalizeArabic(s) !== normalizeArabic(s));
    check('every sample folds to the same string in both modules',
        disagreements.length === 0,
        JSON.stringify(disagreements.map(s => [gloss.normalizeArabic(s), normalizeArabic(s)])));

    // normalizeSentence is imported by gloss.js from here, so this only pins that
    // the import is still the one being used.
    check('normalizeSentence lowercases and folds punctuation',
        normalizeSentence('Hello, World!') === 'hello world',
        normalizeSentence('Hello, World!'));
    check('and trims',
        normalizeSentence('  hi  ') === 'hi');
    check('and survives an empty string',
        normalizeSentence('') === '' && normalizeSentence('!!!') === '');
    // A phone keyboard types U+2019, and the contraction map in gloss.js is keyed
    // on the ASCII apostrophe. Unfolded, "don’t" arrives as "don t" and the 't'
    // becomes the fingerspelled letter T in the middle of the sentence.
    check("a typographic apostrophe folds to the ASCII one",
        normalizeSentence('I don’t know') === "i don't know",
        normalizeSentence('I don’t know'));
    check('and so do the other apostrophe lookalikes',
        ['ʼ', '＇', '´', '`'].every(
            ch => normalizeSentence(`don${ch}t`) === "don't"));
    check('a real apostrophe is left alone',
        normalizeSentence("don't") === "don't");
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length > 0) {
    console.log(failures.map(f => `  - ${f}`).join('\n'));
    process.exit(1);
}
console.log('ALL CACHE KEY CHECKS PASSED');
