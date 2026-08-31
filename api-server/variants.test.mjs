/**
 * Checks for the spelling layer between what a person types and what can be signed.
 *
 *     node variants.test.mjs
 *
 * The user's report was one sentence: "hi i am going for shoping wanna come with
 * me?" came back saying 'wanna' and 'me' had no sign. Neither was a gap in the
 * dataset. 'me' is in the vocabulary and had simply never been downloaded — that
 * half is the acquisition queue's problem. 'wanna' and 'hi' are spelling gaps:
 * the vocabulary has 'want' and 'hello', and no suffix rule reaches either. This
 * file pins the layer that closes them, and pins the one thing that layer must
 * never break.
 *
 * That one thing: every letter of the alphabet is a sign. 'u' is in the
 * vocabulary as the fingerspelled letter U, so a map that turned every 'u' into
 * 'you' everywhere would make the letter unreachable — and the requirement is
 * explicit that "sometimes u is mapped into the letter u itself … depends on the
 * output of the online ai/nlp". The design answer is that expansion happens on
 * *typed input only*, while resolveGloss — which is what the model's answer goes
 * through — keeps exact match first. Both halves are asserted below.
 *
 * No network and no key: GROQ_API_KEY is blanked before the import, so every
 * translation here takes the offline rule path. That is deliberate. The whole
 * point is that these sentences work on a machine that cannot reach Groq at all.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Both must be set before the import. The module reads the key once, and it also
// reads api-server/.env — where the user's real key lives — for any variable not
// already defined. An empty string counts as defined, so this is what keeps a
// check run off the network.
process.env.GROQ_API_KEY = '';
process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'variants-test-'));

const { translateToGloss, setVocabulary, __internals } = await import('./gloss.js');
const { expandChatSpeak, resolveGloss, CHAT_SPEAK, SIGN_VARIANTS, known } = __internals;
// The same folding translateToGloss applies before it looks anything up. Imported
// so the reachability check below is against the real thing.
const { normalizeSentence } = await import('./cacheKeys.js');

let passed = 0;
const failures = [];

function check(label, ok, detail = '') {
    if (ok) { passed++; console.log(`  PASS  ${label}`); }
    else { failures.push(label); console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
}
function eq(label, actual, expected) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    check(label, a === e, `got ${a}, want ${e}`);
}
function group(name) { console.log(`\n${name}`); }

// A small vocabulary shaped like renderable-words.json. Two entries are load
// bearing. 'u' is the fingerspelled letter, exactly as the real file has it at
// line 16818 — without it the precedence checks below would pass for the wrong
// reason. And 'me' sits at tier "fetch", which is the state it was actually in
// when the user was told it "isn't in dataset": present in the vocabulary,
// simply never downloaded. Tier is the acquirer's business, not this layer's, so
// a fetch-tier word must still gloss as a sign here.
const VOCAB = [
    { english: 'u', tier: 'ready' },
    { english: 'r', tier: 'fetch' },
    { english: 'you', tier: 'ready' },
    { english: 'i', tier: 'ready' },
    { english: 'me', tier: 'fetch' },
    { english: 'my', tier: 'fetch' },
    { english: 'hello', tier: 'ready' },
    { english: 'goodbye', tier: 'fetch' },
    { english: 'go', tier: 'ready' },
    { english: 'come', tier: 'ready' },
    { english: 'with', tier: 'ready' },
    { english: 'for', tier: 'fetch' },
    { english: 'want', tier: 'ready' },
    { english: 'shop', tier: 'fetch' },
    { english: 'store', tier: 'fetch' },
    { english: 'thanks', tier: 'fetch' },
    { english: 'thank you', tier: 'fetch' },
    { english: 'please', tier: 'ready' },
    { english: 'mother', tier: 'fetch' },
    { english: 'child', tier: 'fetch' },
    { english: 'people', tier: 'fetch' },
    { english: 'sick', tier: 'fetch' },
    { english: 'know', tier: 'fetch' },
    { english: 'not', tier: 'ready' },
    { english: 'would', tier: 'fetch' },
    { english: 'yes', tier: 'fetch' },
    { english: 'no', tier: 'fetch' },
    { english: 'help', tier: 'fetch' },
];
setVocabulary(VOCAB);

group('expandChatSpeak — typed spelling to something signable');
eq('u becomes you', expandChatSpeak(['u']), ['you']);
eq('r becomes are, so "r u" is a sentence and not two letters',
    expandChatSpeak(['r', 'u']), ['are', 'you']);
eq('wanna becomes two words', expandChatSpeak(['wanna']), ['want', 'to']);
eq('hi becomes hello', expandChatSpeak(['hi']), ['hello']);
eq('dunno becomes do not know', expandChatSpeak(['dunno']), ['do', 'not', 'know']);
eq('an unmapped word is untouched', expandChatSpeak(['shopping']), ['shopping']);
eq('case and padding folded', expandChatSpeak([' U ', 'Wanna']), ['you', 'want', 'to']);
eq('empty tokens dropped', expandChatSpeak(['', '  ', 'me']), ['me']);
eq('an apostrophe contraction expands', expandChatSpeak(["don't"]), ['do', 'not']);
eq("'d reads as would", expandChatSpeak(["i'd"]), ['i', 'would']);

group('map invariants — the rules that keep these two lists safe to grow');
// Every letter of the alphabet is a fingerspelled sign, so a single-letter key
// makes that sign unreachable from *sentence* input. Two are whitelisted, 'u' and
// 'r', and they are safe for the same reason: the expansion happens before the
// resolver and never inside it — which is what the next group checks — and it is
// skipped entirely in literal mode, which is the only place a fingerspelled letter
// is what was meant. Anything else added here would cost a letter for a spelling
// nobody types.
const LETTER_KEYS_ALLOWED = ['r', 'u'];
const letterKeys = [...CHAT_SPEAK.keys()]
    .filter(k => k.length === 1 && !LETTER_KEYS_ALLOWED.includes(k));
eq('no single-letter keys beyond the two whitelisted', letterKeys, []);
// Expansion is a single pass by design (one map lookup per token, no loop), so a
// value that is itself a key would silently only half-expand.
const cascading = [...CHAT_SPEAK.entries()]
    .flatMap(([k, v]) => v.split(' ').filter(p => CHAT_SPEAK.has(p)).map(p => `${k}->${p}`));
eq('no expansion needs a second pass', cascading, []);
const selfMapped = [...SIGN_VARIANTS.entries()].filter(([k, v]) => k === v).map(([k]) => k);
eq('no variant maps a word to itself', selfMapped, []);
// The regression this whole file exists to prevent, stated as flatly as it can
// be: the resolver-side map must never mention either whitelisted letter. A key
// here would fire inside resolveGloss, where literal mode cannot skip it, and the
// fingerspelled sign would be gone from every path at once.
eq('no whitelisted letter is a resolver variant',
    LETTER_KEYS_ALLOWED.filter(k => SIGN_VARIANTS.has(k)), []);
// A key the sentence folding would rewrite is a key that can never match. This is
// what makes the apostrophe entries provably reachable rather than decorative.
const unreachable = [...CHAT_SPEAK.keys()].filter(k => normalizeSentence(k) !== k);
eq('every key survives sentence folding', unreachable, []);

group('resolver precedence — a sign the vocabulary has always wins');
const uHit = resolveGloss('u');
check('the letter U still resolves to itself',
    uHit && uHit.word === 'u' && uHit.via === 'exact',
    `got ${JSON.stringify(uHit)}`);
// And the same for the second whitelisted letter, generically: whatever is in the
// whitelist has to survive the resolver untouched, or the expansion has cost a
// sign instead of reaching one.
const shadowed = LETTER_KEYS_ALLOWED
    .filter(k => (resolveGloss(k) || {}).word !== k);
eq('every whitelisted letter still resolves to itself', shadowed, []);
// Generic form of the same rule: for every variant key the vocabulary knows as a
// sign of its own, exact match must answer first. 'shop' is the live example —
// SIGN_VARIANTS maps it to 'store', and it must not.
const hijacked = [...SIGN_VARIANTS.keys()]
    .filter(known)
    .filter(k => (resolveGloss(k) || {}).word !== k);
eq('no variant hijacks a word the vocabulary has', hijacked, []);
// And it does fire when the vocabulary genuinely has nothing.
for (const [from, to] of [['kid', 'child'], ['unwell', 'sick'], ['guys', 'people']]) {
    const hit = resolveGloss(from);
    check(`${from} reaches ${to}`, hit && hit.word === to, `got ${JSON.stringify(hit)}`);
}
const typo = resolveGloss('shoping');
check('the typo shoping reaches shop', typo && typo.word === 'shop',
    `got ${JSON.stringify(typo)}`);

group('the sentence from the report — offline, no key, no network');
// "hi i am going for shoping wanna come with me?" is the exact input that came
// back claiming 'wanna' and 'me' had no sign. Every word of it must now resolve,
// with no model involved: 'hi' by expansion, 'wanna' by expansion plus DROP
// swallowing the 'to', 'going' and the typo 'shoping' by the suffix rules, and
// 'me' simply by being in the vocabulary — its tier is the acquirer's problem.
const reported = await translateToGloss('hi i am going for shoping wanna come with me?');
eq('every word signs', reported.words,
    ['hello', 'i', 'go', 'for', 'shop', 'want', 'come', 'with', 'me']);
eq('nothing is reported as having no sign', reported.skipped, []);
check('no model was reached', reported.provider === 'rules-nokey',
    `provider was ${reported.provider}`);
// The animation cache keys on this, and the sign order is no longer the words as
// typed, so it must be true or the expanded sentence would reuse the old clips.
check('counts as a rewrite', reported.rewritten === true);

// Item #4's requirement, at the only level this module controls: two spellings of
// the same sentence must produce the same glosses, which is what lets the per-word
// animation cache serve both from one set of clips.
const longhand = await translateToGloss('hello i am going for shopping want to come with me');
eq('chat spelling and longhand agree', longhand.words, reported.words);

// Mid-sentence, 'u' is the pronoun. This is the half of the requirement that the
// letter check above must not be allowed to break.
const midSentence = await translateToGloss('i want u with me');
eq('u inside a sentence signs YOU', midSentence.words, ['i', 'want', 'you', 'with', 'me']);
eq('and skips nothing', midSentence.skipped, []);

// The vocabulary has multi-word entries, and expansion happens before the phrase
// lookup, so "thank u" reaches the single THANK YOU sign rather than two signs.
const thanks = await translateToGloss('thank u');
eq('thank u is one sign', thanks.words, ['thank you']);
check('matched as a phrase', thanks.source === 'phrase', `source was ${thanks.source}`);

group('negation, the case where getting it wrong inverts the sentence');
// Without the contraction entries, "don't" reaches lemmaCandidates, whose last
// rule strips everything from the apostrophe on. That yields 'do', which DROP then
// removes — so "i don't know" signed as I KNOW. The expansion keeps the NOT.
const negated = await translateToGloss("i don't know");
eq('the negation survives', negated.words, ['i', 'not', 'know']);
// Same sentence off a phone keyboard, which types U+2019. The fold in
// normalizeSentence is what makes these two agree; unfolded, the apostrophe became
// a space and the 't' was signed as the fingerspelled letter T.
const curly = await translateToGloss('i don’t know');
eq('a typographic apostrophe reads the same', curly.words, negated.words);
// The requirement's other example: "'d" and the word written out should land on the
// same signs, which is what lets them share one animation.
const contracted = await translateToGloss("i'd go with u");
eq("i'd expands to i would", contracted.words, ['i', 'would', 'go', 'with', 'you']);
const spelledOut = await translateToGloss('i would go with you');
eq('and agrees with the longhand', spelledOut.words, contracted.words);

group('the letter stays reachable');
// A dictionary lookup means "sign exactly this", so literal mode does not expand
// at all — this is the path the admin word list and the per-word pages use.
const asLetter = await translateToGloss('u', { literal: true });
eq('literal u is the letter', asLetter.words, ['u']);
check('taken by the literal path', asLetter.source === 'literal',
    `source was ${asLetter.source}`);
// Typed on its own, 'u' is also the letter: a whole-input exact match is treated
// as "sign exactly this" by the same rule that makes typing "the" sign THE. The
// expansion only changes what happens when 'u' is one word among several, which
// is the case the requirement describes.
const bare = await translateToGloss('u');
eq('bare u is still the letter', bare.words, ['u']);

console.log(`\n${passed} passed, ${failures.length} failed`);
try {
    fs.rmSync(process.env.GLOSS_CACHE_DIR, { recursive: true, force: true });
} catch { /* a leftover temp directory is not a failure */ }
if (failures.length) {
    console.log(failures.map(f => `  - ${f}`).join('\n'));
    process.exit(1);
}
