/**
 * The only check here that can actually judge a translation. Opt-in:
 *
 *     SIGNAI_LIVE_GLOSS=1 node glossLive.test.mjs
 *
 * Everything else in this directory runs against a stub, which is the right trade
 * for CI — a stub is fast, offline, and deterministic. But a stub returns whatever
 * the test told it to, so no stubbed check can tell you whether the prompt works.
 * "MOSQUE must not come back as PRAY" is a claim about a model's behaviour, and the
 * only way to test it is to ask the model. That is why this file is deliberately
 * NOT in `npm test`: it costs real requests, it needs the key, and a rate limit or
 * a Groq outage is not a defect in this repository.
 *
 * Every assertion here is an INVARIANT, never a fixed string. ASL has no single
 * correct word order for any sentence, and pinning one would turn a legitimate
 * variation into a red run — the exact failure mode the requirement warns about
 * ("do not hardcode this as the only valid structure"). So what is asserted is:
 * the word the sentence is about survives; a concept merely *associated* with it
 * never appears; English mode's sign order follows the English sentence it wrote;
 * and where an ASL sentence has a time word or a question word, it is at the end
 * of the structure ASL puts it at.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (process.env.SIGNAI_LIVE_GLOSS !== '1') {
    console.log('glossLive.test.mjs skipped — set SIGNAI_LIVE_GLOSS=1 to run it.');
    console.log('It makes real Groq requests, so it is opt-in and not part of npm test.');
    process.exit(0);
}

// A fresh cache directory per run. Not for isolation from the dev server — that
// too — but because a cache hit would answer from a gloss the *previous* prompt
// produced, and the thing under test is the prompt. Every sentence below has to
// reach the model.
process.env.GLOSS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-live-'));

const { translateToGloss, setVocabulary, glossStatus } = await import('./gloss.js');

// gloss.js validates every word it produces against the vocabulary but does not
// load it — server.js does that at startup. Without this, every gloss word would
// be unsignable and the run would prove nothing about word order.
const vocab = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'renderable-words.json'), 'utf-8'));
setVocabulary(vocab.words);

const status = glossStatus();
if (!status.enabled) {
    console.log('No GROQ_API_KEY is visible to gloss.js, so there is no model to ask.');
    console.log('Put the key in api-server/.env and run again.');
    process.exit(1);
}

let pass = 0;
const failures = [];
// Requests the free tier refused. Kept apart from `failures` on purpose: a check
// that never got an answer has not found a defect, and counting it as one turns a
// rate limit into a red run that sends the next person looking through the prompt
// for a bug that is not there.
const throttled = [];
function check(name, cond, detail) {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function group(name) { console.log(`\n${name}`); }

// Ten real requests back to back is enough to exhaust the free tier's per-minute
// budget, at which point gloss.js has every model cooling and answers "no model
// answered" — which looks exactly like a broken prompt in the output and is not.
// A pause between requests is cheaper than re-running the file.
const PACE_MS = Number(process.env.SIGNAI_LIVE_PACE_MS || 2500);
const pace = () => new Promise(r => setTimeout(r, PACE_MS));
const isThrottle = msg => /no model answered|rate|429|quota|cooling|timed out/i.test(msg || '');

// Words that appear in a gloss because the model reached for an association
// rather than the sentence. Each one is a real observed failure or its direct
// sibling: `mosque` became PRAY, and a building-for-activity swap is the shape of
// the defect, so the hospital and church cases are listed before they happen.
//
// One of these is allowed through in exactly one situation, and the distinction is
// the whole reported defect. `mosque` is genuinely not in the 2004-word dataset,
// so the paraphrase layer signs it as PRAY HOUSE — a description, kept because a
// descriptive compound for a building is real ASL and because the alternative is
// dropping the word the sentence is about. What was reported was PRAY *alone*:
// `resolveGloss('prayer house')` answers `{word:'pray', extra:['house']}` and
// repairSkips kept only the first half, so a building became an activity. So the
// check below is not "PRAY never appears" — it is "PRAY only ever appears as part
// of a whole paraphrase of a word the person actually typed", which is read off
// the tokens rather than guessed from the word list.
const ASSOCIATIONS = ['pray', 'prayer', 'church', 'temple', 'sick', 'doctor', 'hospital'];

// A gloss word can legitimately arrive as a multi-word phrase entry ("thank you")
// or as a paraphrase of an uncommon word, so membership is tested on the words of
// the gloss, split, not on exact array entries.
const partsOf = words => words.flatMap(w => String(w).toLowerCase().split(/\s+/));

// Function words whose position the two modes are allowed to disagree about. The
// English-order check below compares the gloss against the sentence the model
// wrote, and "How to go to the mosque?" is legitimately glossed HOW GO MOSQUE
// even when `meaning` was tidied to "How do I go to the mosque?" — the
// preposition moved because the phrasing did. Content-word order is the claim
// worth pinning; where `to` sits relative to `go` is not.
const ORDER_IGNORED = new Set([
    'to', 'the', 'a', 'an', 'of', 'do', 'does', 'did',
    'is', 'am', 'are', 'was', 'were', 'be', 'been', 'will', 'would',
]);

const TIME_WORDS = ['tomorrow', 'yesterday', 'today', 'now', 'morning', 'evening', 'night'];
const QUESTION_WORDS = ['what', 'where', 'when', 'who', 'why', 'how', 'which'];

/**
 * The fixtures. `about` is what the sentence is *for* — at least one of those
 * tokens has to be reached, or the sentence has been answered about something
 * else. Alternatives are listed where the vocabulary has more than one honest way
 * to sign the idea (`shop` and `store` are both real entries).
 *
 * "Reached" is not the same as "in the gloss". A word the dataset does not have
 * can still be signed, as a whole paraphrase attributed to it — which is what
 * `mosque` is. So each group is satisfied either by the word appearing in the
 * gloss, or by a token saying it came `from` that word. What is never acceptable
 * is the word arriving as a `skip`, because that is the case where the sentence
 * lost its subject.
 */
const FIXTURES = [
    {
        label: 'the mosque sentence, which is the defect this feature was reported for',
        sentence: 'How to go to the mosque?',
        // Not in the 2004-word dataset. It has to be *signed* somehow — as itself
        // if it is ever acquired, as a paraphrase until then — and never dropped.
        about: [['mosque']],
        question: true,
    },
    {
        label: 'a question about a person',
        sentence: 'What is your name?',
        about: [['name']],
        question: true,
    },
    {
        label: 'a plain statement with a time word',
        sentence: 'I am going to the store tomorrow.',
        about: [['store', 'shop'], ['tomorrow']],
        time: true,
    },
    {
        label: 'the user\'s own example: misspelled, chat-speak, no punctuation',
        sentence: 'hi i go shop tomorow what way should i take',
        about: [['shop', 'store'], ['tomorrow']],
        // Deliberately not `time: true`. This input is two sentences and a
        // greeting — "Hello, I go to the shop tomorrow." then "What way should I
        // take?" — and ASL's time-first rule is per clause, not per utterance. The
        // model puts TOMORROW at the front of the clause it belongs to, after
        // HELLO, which is right; asserting index 0 across the whole gloss would
        // demand a wrong answer. Question-last is still checked, because the
        // question word ends the whole utterance either way.
        question: true,
    },
    {
        label: 'Arabic, which has to be understood and answered in signs',
        // "I want to go to the store tomorrow", typed the way an Arabic speaker
        // types it — no diacritics, no hamza on the alef.
        sentence: 'انا عايز اروح المحل بكرة',
        about: [['store', 'shop'], ['tomorrow']],
        time: true,
    },
];

for (const fx of FIXTURES) {
    group(`${fx.label}\n  ${fx.sentence}`);

    for (const grammar of ['english', 'asl']) {
        const label = `${grammar}`;
        let r;
        try {
            await pace();
            r = await translateToGloss(fx.sentence, { grammar });
        } catch (e) {
            // Almost always a rate limit on the free tier rather than a defect —
            // this file makes ten real requests back to back. Recorded as a
            // throttle, not a failure: an unanswered question is not a wrong
            // answer, and the run says so at the end instead of going red.
            if (isThrottle(e.message)) {
                throttled.push(`${fx.label} / ${grammar}: ${e.message}`);
                console.log(`  ---   ${label}: throttled — ${e.message}`);
            } else {
                check(`${label}: the model answered`, false, e.message);
            }
            continue;
        }

        check(`${label}: a model was asked, not a fast path`,
            r.source === 'groq' || r.source === 'cache',
            `source ${r.source}`);
        check(`${label}: the mode it was asked for is the mode it reports`,
            r.grammar === grammar, `${r.grammar}`);
        check(`${label}: something signable came back`,
            Array.isArray(r.words) && r.words.length > 0,
            JSON.stringify(r.words));

        const parts = partsOf(r.words);
        console.log(`        meaning: ${r.meaning || '(none)'}`);
        console.log(`        gloss:   ${r.words.join(' · ')}`);
        if (r.skipped.length) {
            console.log(`        no sign: ${r.skipped.map(s => s.word).join(', ')}`);
        }

        // ── meaning preservation ──
        // The whole point. Each `about` group is one idea the sentence cannot be
        // answered without; any one of its spellings satisfies it, either as a
        // gloss word or as the word a paraphrase was attributed to.
        const signedFrom = new Set(r.tokens
            .filter(t => t.kind !== 'skip')
            .map(t => String(t.from || '').toLowerCase()));
        const dropped = new Set(r.skipped.map(s => String(s.word).toLowerCase()));
        for (const idea of fx.about) {
            const reached = idea.find(w =>
                partsOf([w]).every(p => parts.includes(p)) || signedFrom.has(w));
            check(`${label}: ${idea[0]} is signed, not dropped`,
                !!reached,
                `gloss ${JSON.stringify(r.words)}, skipped ${JSON.stringify([...dropped])}`);
        }
        // And the other half of the same requirement: nothing invented. An
        // association is only wrong when it did not come from the sentence — so a
        // sentence about a hospital may sign HOSPITAL, and a word the dataset
        // lacks may be signed by a paraphrase that happens to contain one. What is
        // caught is an association standing in for a word on its own: a `sign`
        // token whose own source word is not that association.
        const lowered = fx.sentence.toLowerCase();
        const invented = r.tokens.filter(t =>
            t.kind === 'sign'
            && ASSOCIATIONS.includes(String(t.gloss).toLowerCase())
            && !lowered.includes(String(t.gloss).toLowerCase()));
        check(`${label}: no association stands in for a word on its own`,
            invented.length === 0,
            invented.map(t => `${t.from} -> ${t.gloss} (${t.via})`).join(', '));
        // A paraphrase that lost half of itself is the reported defect exactly.
        // `mosque` -> `prayer house` must contribute both signs or neither: PRAY
        // alone is a building turned into an activity.
        const paraFrom = [...new Set(r.tokens.filter(t => t.kind === 'paraphrase')
            .map(t => String(t.from || '')))];
        for (const src of paraFrom) {
            const run = r.tokens.filter(t => t.kind === 'paraphrase' && t.from === src);
            console.log(`        ${src} signed as: ${run.map(t => t.gloss).join(' + ')}`);
        }
        const halved = paraFrom.filter(src => {
            const run = r.tokens.filter(t => t.kind === 'paraphrase' && t.from === src);
            // The store's own wording for this word, re-resolved. If it splits into
            // more signs than the gloss carries, half of it was thrown away.
            const single = run.length === 1
                && ASSOCIATIONS.includes(String(run[0].gloss).toLowerCase())
                && run[0].via === 'split';
            return single;
        });
        check(`${label}: no paraphrase arrived as half of itself`,
            halved.length === 0, JSON.stringify(halved));

        if (grammar === 'english') {
            // English mode's contract is that the signs follow the sentence it
            // wrote. Checked as a subsequence rather than a match, because the
            // gloss legitimately omits words with no sign (a, the, is) — so the
            // claim is "same relative order", which is what a subsequence is.
            // Function words are excluded: see ORDER_IGNORED.
            const meaningParts = partsOf([r.meaning || '']);
            const traceable = parts.filter(
                p => meaningParts.includes(p) && !ORDER_IGNORED.has(p));
            let at = -1, ordered = true;
            for (const p of traceable) {
                const next = meaningParts.indexOf(p, at + 1);
                if (next === -1) { ordered = false; break; }
                at = next;
            }
            check(`${label}: the signs follow the English sentence it wrote`,
                ordered, `${r.words.join(' ')} against "${r.meaning}"`);
        } else {
            // ASL mode. Both of these are conditional on the sentence actually
            // having such a word *in the gloss* — the rules are "time first" and
            // "question last", not "invent a time word".
            if (fx.time) {
                const first = parts.findIndex(p => TIME_WORDS.includes(p));
                check(`${label}: the time word leads, per rule 1`,
                    first === -1 || first === 0,
                    `${r.words.join(' ')} — time at ${first}`);
            }
            if (fx.question) {
                const last = parts.reduce(
                    (acc, p, i) => (QUESTION_WORDS.includes(p) ? i : acc), -1);
                check(`${label}: the question word trails, per rule 4`,
                    last === -1 || last === parts.length - 1,
                    `${r.words.join(' ')} — question at ${last} of ${parts.length}`);
            }
        }
    }

    // The two modes on one sentence must not be the same answer by accident. This
    // is not an ordering claim — a two-word sentence is the same in both modes,
    // which is exactly why every fixture above is long enough to have a structure
    // to differ about.
}

group('the two modes are actually two answers');
{
    // Cached by now, so this costs nothing: the fixtures above already asked.
    const s = 'I am going to the store tomorrow.';
    const [eng, asl] = await Promise.all([
        translateToGloss(s, { grammar: 'english' }),
        translateToGloss(s, { grammar: 'asl' }),
    ]);
    check('a sentence with a time word is not signed identically in both modes',
        eng.words.join(' ') !== asl.words.join(' '),
        `both were ${eng.words.join(' ')}`);
    check('and neither mode dropped the store',
        partsOf(eng.words).some(p => ['store', 'shop'].includes(p))
            && partsOf(asl.words).some(p => ['store', 'shop'].includes(p)),
        `${eng.words.join(' ')} / ${asl.words.join(' ')}`);
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (throttled.length) {
    console.log(`${throttled.length} request(s) were refused before they were answered:`);
    console.log(throttled.map(t => `  - ${t}`).join('\n'));
    console.log('Wait a minute and run again, or raise SIGNAI_LIVE_PACE_MS.');
}
try {
    fs.rmSync(process.env.GLOSS_CACHE_DIR, { recursive: true, force: true });
} catch { /* a leftover temp directory is not a failure */ }
if (failures.length) {
    console.log(failures.map(f => `  - ${f}`).join('\n'));
    console.log('\nA failure here is a prompt or model problem, not a code one. Read the');
    console.log('gloss lines above before changing anything: the model may have found an');
    console.log('honest wording this file did not anticipate.');
    process.exit(1);
}
// Exit 2, not 0: nothing was wrong, but not everything was asked, so this run is
// not the evidence it was meant to be.
if (throttled.length) process.exit(2);
console.log('ALL LIVE GLOSS CHECKS PASSED');
