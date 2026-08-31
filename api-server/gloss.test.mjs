/**
 * Checks for the sentence → ASL gloss layer.
 *
 * Groq is stubbed at `globalThis.fetch`, so this runs offline and deterministically
 * and still exercises the parts that only exist because the network is
 * unreliable: model rotation on a 429, the timeout deadline, the two cache layers,
 * and what happens when no model answers at all — which is now a thrown error
 * rather than a quietly downgraded answer.
 *
 * The load-bearing assertion is that the local vocabulary is authoritative — a
 * gloss the model invents must never reach the animator, because the animator
 * would 404 on it and the sentence would lose a word silently.
 *
 * Run:  node gloss.test.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Must be set before the module is imported: it reads the key and cache path once.
const CACHE = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-test-'));
process.env.GLOSS_CACHE_DIR = CACHE;
process.env.GROQ_API_KEY = 'test-key-not-real';
process.env.GROQ_MODELS = 'fast-model,slow-model';
// Far below the shipped 12s/40s. The point of the real budget is to let a slow
// model finish; the point of this one is that a check does not wait for it.
process.env.GROQ_TIMEOUT_MS = '400';
process.env.GROQ_BUDGET_MS = '1500';

const { translateToGloss, setVocabulary, glossStatus, normalizeArabic,
        glossStats, resetGlossStats, rankModelIds, __internals } = await import('./gloss.js');

let failures = 0;
function check(label, ok, detail = '') {
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  — ${detail}` : ''}`);
}
function eq(label, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    check(label, a === e, `got ${a}, want ${e}`);
}

// ── A vocabulary shaped like renderable-words.json ────────────────────────────
// Named, because two other module instances are handed the same list: the
// "restarted server" in section 8 and the no-key child in 2b. A vocabulary that
// drifted between them would look like a caching bug.
const VOCAB = [
    { english: 'a', tier: 'ready', arabic: ['أ'] },
    { english: 'you', tier: 'ready', arabic: ['أنت'] },
    { english: 'i', tier: 'ready', arabic: ['أنا'] },
    { english: 'go', tier: 'ready', arabic: ['يذهب'] },
    { english: 'store', tier: 'fetch', arabic: ['متجر'] },
    { english: 'tomorrow', tier: 'ready', arabic: ['غدا'] },
    { english: 'happy', tier: 'ready', arabic: ['سعيد'] },
    { english: 'water', tier: 'ready', arabic: ['ماء'] },
    { english: 'want', tier: 'ready', arabic: ['يريد'] },
    { english: 'name', tier: 'ready', arabic: ['اسم'] },
    { english: 'what', tier: 'ready', arabic: ['ماذا'] },
    { english: 'thank you', tier: 'ready', arabic: ['شكرا'] },
    { english: 'book', tier: 'ready', arabic: ['كتاب'] },
    { english: 'run', tier: 'ready', arabic: ['يجري'] },
    { english: 'not', tier: 'ready', arabic: ['ليس'] },
    { english: 'know', tier: 'ready', arabic: ['يعرف'] },
    // For section 15. "mosque" is deliberately absent — that absence is what sends
    // it to the paraphrase store — while both halves of "prayer house" are present,
    // so the check can tell "kept the whole paraphrase" from "kept the first word".
    { english: 'pray', tier: 'ready', arabic: ['يصلي'] },
    { english: 'house', tier: 'ready', arabic: ['منزل'] },
];
setVocabulary(VOCAB);

// ── fetch stub ────────────────────────────────────────────────────────────────
let calls = [];
let responder = null;

globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), model: body?.model, messages: body?.messages });
    if (String(url).endsWith('/models')) {
        return json200({ data: [{ id: 'fast-model' }, { id: 'slow-model' }, { id: 'whisper-large' }] });
    }
    return responder(body, init);
};

function json200(obj) {
    return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => obj,
    };
}
/** A chat completion carrying `obj` as the model's JSON answer. */
function completion(obj) {
    return json200({ choices: [{ message: { content: JSON.stringify(obj) } }] });
}
function status(code, headers = {}, body = {}) {
    return {
        ok: false,
        status: code,
        headers: { get: k => headers[k] ?? null },
        json: async () => body,
    };
}

function reset() {
    calls = [];
    fs.rmSync(CACHE, { recursive: true, force: true });
    fs.mkdirSync(CACHE, { recursive: true });
}

// ══ 1. Fast paths never touch the network ═════════════════════════════════════
reset();
responder = () => { throw new Error('the network must not be used here'); };
{
    const r = await translateToGloss('a', { literal: true });
    eq('a literal lookup signs exactly what was asked', r.words, ['a']);
    check('a literal lookup makes no request', calls.length === 0);
    check('a literal lookup is reported as such', r.source === 'literal');

    const two = await translateToGloss('thank you');
    eq('a known phrase resolves whole', two.words, ['thank you']);
    check('two known words skip the model', calls.length === 0, JSON.stringify(calls));

    const arabic = await translateToGloss('ماء');
    eq('a single Arabic word resolves through the dictionary', arabic.words, ['water']);
    eq('and carries its Arabic caption', arabic.arabic, ['ماء']);
}

// ══ 2. Every model failing is a failed request, not a quiet downgrade ═════════
// This is the check that encodes the trade. Signing a sentence in the order it was
// typed is not a smaller version of the right answer — it is a different sentence,
// and it used to be indistinguishable from the right one in the response. So a
// gloss that cannot be got is an error the endpoint turns into a 503, and the rule
// engine below is reachable only on purpose.
reset();
responder = () => status(500);
{
    let thrown = null;
    try {
        await translateToGloss('are you going to the store tomorrow');
    } catch (e) { thrown = e; }
    check('a sentence no model could gloss throws instead of answering quietly',
        !!thrown, 'it returned a value');
    check('and is flagged so the endpoint can tell it from a bug',
        !!thrown && thrown.glossFailed === true);
    check('carrying what the attempts said, for the log line',
        !!thrown && Array.isArray(thrown.attempts) && thrown.attempts.length > 0,
        JSON.stringify(thrown && thrown.attempts));
    check('every model was tried twice over before giving up',
        calls.filter(c => !c.url.endsWith('/models')).length >= 4,
        `${calls.length} calls`);
    const onDisk = fs.readdirSync(CACHE).filter(f => f.endsWith('.json') && f !== 'paraphrase.json');
    eq('and nothing was written, so a retry is a real retry', onDisk, []);
    check('the layer reports that the rule engine is not in play',
        glossStatus().allowRules === false, String(glossStatus().allowRules));
}

// ══ 2b. The rule engine still exists, for a deployment with no key ════════════
// Kept, not deleted: an install with no GROQ_API_KEY has to do something, and
// English word order is that something. A child process, because the key is read
// once at import. It also covers the ordering rules themselves, which is the only
// place they are still asserted.
{
    const script = [
        "const g = await import(process.argv[1]);",
        "g.setVocabulary(JSON.parse(process.argv[2]));",
        "const a = await g.translateToGloss('are you going to the store tomorrow');",
        "const b = await g.translateToGloss('what is your name');",
        "process.stdout.write(JSON.stringify({",
        "  a: a.words, b: b.words, source: a.source, enabled: g.glossStatus().enabled }));",
    ].join('\n');
    const env = { ...process.env };
    // Empty, not deleted. gloss.js reads api-server/.env by hand and only fills in
    // variables that are *undefined* — so deleting this would hand the child the
    // developer's real key and send the check to the network.
    env.GROQ_API_KEY = '';
    const child = spawnSync(process.execPath, [
        '--input-type=module', '-e', script,
        new URL('./gloss.js', import.meta.url).href,
        JSON.stringify(VOCAB),
    ], { env, encoding: 'utf-8' });

    check('with no key the layer still answers rather than failing every sentence',
        child.status === 0, (child.stderr || '').slice(0, 400));
    const out = child.status === 0
        ? JSON.parse(child.stdout)
        : { a: [], b: [], source: null, enabled: null };
    eq('time first, copula and articles dropped, going lemmatized',
        out.a, ['tomorrow', 'you', 'go', 'store']);
    eq('the question word goes last', out.b, ['name', 'what']);
    check('and it says which engine that was, so it is never mistaken for the AI',
        out.source === 'rules-nokey', String(out.source));
    check('while reporting the layer as not enabled', out.enabled === false, String(out.enabled));
}

// ══ 2c. What is actually sent to a reasoning model ════════════════════════════
// The bug behind "the translator messes up the word order": max_tokens was 320,
// gpt-oss spends tokens on reasoning before it writes anything, the JSON never
// closed, and Groq answered 400 json_validate_failed. The old handler read any 400
// as a retired model id and cooled it for an hour — so both good models blacklisted
// themselves within two sentences and a weaker one was left doing the glossing.
reset();
{
    let sent = null;
    responder = (body) => { sent = body; return completion({ gloss: ['i', 'go'] }); };
    await translateToGloss('i am going to the store tomorrow now');
    check('the completion cap is high enough for a reasoning model to finish',
        sent && sent.max_tokens >= 1024, JSON.stringify(sent && sent.max_tokens));
    check('and JSON mode is still asked for',
        sent && sent.response_format && sent.response_format.type === 'json_object');
    check('a non-reasoning id is not sent a reasoning knob it may reject',
        sent && sent.reasoning_effort === undefined, JSON.stringify(sent && sent.reasoning_effort));
}


// ══ 3. A normal Groq answer ═══════════════════════════════════════════════════
reset();
responder = () => completion({ gloss: ['tomorrow', 'i', 'go', 'store'] });
{
    const r = await translateToGloss('I am going to the store tomorrow');
    eq('the model’s order is used', r.words, ['tomorrow', 'i', 'go', 'store']);
    eq('Arabic captions come from our own dictionary, not the model',
        r.arabic, ['غدا', 'أنا', 'يذهب', 'متجر']);
    check('the answering model is reported', r.model === 'fast-model', r.model);
    // The bound is the point, not the exact number: the vocabulary is ~2000 words
    // and putting it in the prompt would cost ~3.5k tokens a call, which empties the
    // free tier's per-minute budget in three sentences. The prompt grew when it was
    // asked to state the sentence's meaning and to judge function words per sentence
    // instead of from a fixed list, again when the ASL rules gained the
    // no-substitution and no-fixed-order rules, and again when both modes gained the
    // clause rules — so this is looser than it was and still an order of magnitude
    // away from carrying the vocabulary. It is also a fixed cost per mode, cached by
    // Groq, where the vocabulary would be paid on every call.
    check('the whole vocabulary is not in the prompt',
        !calls.some(c => (c.messages || []).some(m => m.content.length > 6500)),
        `longest ${Math.max(...calls.flatMap(c => (c.messages || []).map(m => m.content.length)))}`);
    check('signable input words are named in the prompt so they survive',
        calls.some(c => (c.messages || []).some(m => /Already signable/.test(m.content))));

    const chatCalls = calls.filter(c => !c.url.endsWith('/models')).length;
    const again = await translateToGloss('I am going to the store tomorrow');
    check('the same sentence is answered from memory', again.cached === true);
    check('and costs no request',
        calls.filter(c => !c.url.endsWith('/models')).length === chatCalls);
    eq('with the same result', again.words, r.words);
}

// ══ 4. The vocabulary overrules the model ═════════════════════════════════════
reset();
responder = () => completion({
    gloss: ['tomorrow', 'i', 'perambulate', 'emporium'],
    alt: { perambulate: ['ambulate', 'saunter'], emporium: ['shop', 'store'] },
});
{
    const r = await translateToGloss('tomorrow i shall perambulate to the emporium');
    eq('an unsignable gloss falls to its simpler alternative',
        r.words, ['tomorrow', 'i', 'store']);
    const para = r.tokens.find(t => t.gloss === 'store');
    check('and is marked as a paraphrase, with the word it replaced',
        para.kind === 'paraphrase' && para.from === 'emporium',
        JSON.stringify(para));
    check('a gloss with no signable alternative at all is not passed to the animator',
        !r.words.includes('perambulate') && !r.words.includes('walk'));
    check('but it is still reported so the caption can show it',
        r.skipped.some(s => s.word === 'perambulate'), JSON.stringify(r.skipped));
}

// ══ 5. Rate limits move to the next model, they do not fail the request ═══════
reset();
{
    let seen = [];
    responder = (body) => {
        seen.push(body.model);
        if (body.model === 'fast-model') return status(429, { 'retry-after': '30' });
        return completion({ gloss: ['water', 'i', 'want'] });
    };
    const r = await translateToGloss('i would like some water please');
    eq('the next model answers', r.words, ['water', 'i', 'want']);
    check('both models were tried, in order', seen[0] === 'fast-model' && seen[1] === 'slow-model',
        JSON.stringify(seen));
    check('the rate-limited model is recorded as cooling',
        glossStatus().cooling.includes('fast-model'), JSON.stringify(glossStatus().cooling));

    // The next sentence must not spend a request re-discovering the 429.
    seen = [];
    await translateToGloss('i want water tomorrow please');
    check('a cooling model is not tried again straight away',
        !seen.includes('fast-model'), JSON.stringify(seen));
    check('the model that worked is tried first', seen[0] === 'slow-model', JSON.stringify(seen));
}

// ══ 6. A hung model does not hang the sentence forever ════════════════════════
// The budget is still real — what changed is what happens when it runs out. It used
// to be an answer in English word order; it is now a failure the endpoint reports.
reset();
{
    responder = (body, init) => new Promise((resolve, reject) => {
        // Honour the abort signal the way fetch does, so the deadline is real.
        const t = setTimeout(() => resolve(completion({ gloss: ['happy'] })), 30000);
        init.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));
        });
    });
    const t0 = Date.now();
    let thrown = null;
    try { await translateToGloss('i am very happy to see you today'); }
    catch (e) { thrown = e; }
    const took = Date.now() - t0;
    check('a model that never answers fails the request', !!thrown && thrown.glossFailed === true);
    check('within the configured budget rather than the model’s own patience',
        took < 1800, `${took}ms`);
    check('and the failure names the timeout, not something vaguer',
        !!thrown && /timeout/i.test(String(thrown.message)), String(thrown && thrown.message));
}

// ══ 7. Base forms, doubled signs, and words we simply cannot sign ═════════════
reset();
responder = () => completion({ gloss: ['books', 'running', 'happy', 'happy', 'xyzzy'] });
{
    const r = await translateToGloss('the books are running happily and happily xyzzy');
    eq('plurals and -ing resolve to the base sign, a repeat collapses, junk drops out',
        r.words, ['book', 'run', 'happy']);
    const lem = r.tokens.find(t => t.gloss === 'book');
    check('the substitution is recorded as a lemma, not a paraphrase',
        lem.kind === 'sign' && lem.via === 'lemma', JSON.stringify(lem));
}

// ══ 8. The disk cache outlives the process ════════════════════════════════════
{
    const files = fs.readdirSync(CACHE).filter(f => f.endsWith('.json') && f !== 'paraphrase.json');
    check('a gloss was written to disk', files.length > 0, JSON.stringify(fs.readdirSync(CACHE)));

    // A second module instance is a stand-in for a restarted server: same cache
    // directory, empty memory.
    const fresh = await import('./gloss.js?restart=1');
    fresh.setVocabulary(VOCAB);
    const before = calls.length;
    const r = await fresh.translateToGloss('the books are running happily and happily xyzzy');
    check('a restarted server reuses the gloss from disk', r.cached === true, r.source);
    check('and makes no request', calls.length === before, `${calls.length - before} calls`);
    eq('with the same tokens', r.words, ['book', 'run', 'happy']);
}

// ══ 9. The key never leaves this module ═══════════════════════════════════════
{
    const snapshot = JSON.stringify(glossStatus());
    check('glossStatus does not contain the API key',
        !snapshot.includes(process.env.GROQ_API_KEY));
    check('but does report that the layer is enabled', glossStatus().enabled === true);
    check('Arabic folding matches the animator', normalizeArabic('أهلاً') === 'اهلا');
}

// ══ 10. Which path answered ═══════════════════════════════════════════════════
// The benchmark harness decides whether a comparison is meaningful from these
// counts. If a run it labels "with the NLP layer" spent every sentence in the
// rule engine, it measured the offline path twice — so a source that stopped
// being counted would turn that into a silent pass.
{
    resetGlossStats();
    check('reset means nothing has been counted', glossStats().calls === 0);

    await translateToGloss('a', { literal: true });
    await translateToGloss('thank you');
    await translateToGloss('i go');
    await translateToGloss('');
    const s = glossStats();
    eq('each fast path is counted under its own name',
        [s.bySource.literal, s.bySource.phrase, s.bySource.direct, s.bySource.empty],
        [1, 1, 1, 1]);
    check('and the total matches', s.calls === 4, JSON.stringify(s));
    check('none of those four rewrote anything', s.rewrote === 0, String(s.rewrote));

    resetGlossStats();
    const r = await translateToGloss('do you know what my name is');
    check('a real answer is counted as groq', glossStats().bySource.groq === 1,
        JSON.stringify(glossStats()));
    check('and as a rewrite, since the order changed',
        glossStats().rewrote === 1 && r.rewritten === true);
    await translateToGloss('do you know what my name is');
    check('the second identical sentence is counted as a cache hit',
        glossStats().bySource.cache === 1, JSON.stringify(glossStats()));
    check('status carries the same counts', glossStatus().calls.calls === 2,
        JSON.stringify(glossStatus().calls));
}

// ══ 11. A failure is not remembered, and a 400 is not a death sentence ════════
// There used to be a short-lived memo of fallback answers here, so a sentence that
// had failed replayed for free. With no fallback to remember, the opposite property
// is the one that matters: a failed sentence must be genuinely retried, because the
// retry is all the user has.
//
// The second half is the cool-down split. A 400 saying "this model id does not
// exist" is worth believing for an hour. A 400 saying the JSON did not validate is
// a bad minute, not a retired model — cooling it for an hour is how two working
// models took themselves out of service and left the glossing to a weaker one.
reset();
resetGlossStats();
{
    const SENT = 'i do not know what your name is today';
    let attempts = 0;
    responder = () => { attempts += 1; return status(500); };

    let thrown = null;
    try { await translateToGloss(SENT); } catch (e) { thrown = e; }
    check('a sentence no model answered fails', !!thrown && thrown.glossFailed === true);
    check('having actually tried the models', attempts >= 2, String(attempts));

    const spent = attempts;
    responder = () => { attempts += 1; return completion({ gloss: ['i', 'know', 'not'] }); };
    const later = await translateToGloss(SENT);
    check('an immediate retry really asks again rather than replaying the failure',
        attempts > spent, `${attempts - spent} more`);
    // WHAT is restored locally: the responder drops it, the input has it, and it is
    // one of the words whose absence changes what the sentence asks — "i know not"
    // and "i know not what" are different claims. Nothing after WHAT in the input
    // survived the gloss, so it lands past the last word that did. See
    // MEANING_CRITICAL; the point being checked here is only that the retry reached
    // a model at all.
    eq('and gets the real answer', later.words, ['i', 'know', 'not', 'what']);
    check('which is reported as a real answer', later.source === 'groq', later.source);
    check('nothing was ever counted as reaching Groq for the failed attempt',
        glossStats().bySource.groq === 1, JSON.stringify(glossStats().bySource));
}

// ══ 11b. The two kinds of 400 ═════════════════════════════════════════════════
reset();
{
    // A malformed-JSON 400 from the first model: cooled, but briefly, and the
    // request still succeeds on the next one.
    responder = (body) => (body.model === 'fast-model'
        ? status(400, {}, { error: { code: 'json_validate_failed', message: 'failed to generate JSON' } })
        : completion({ gloss: ['water', 'i', 'want'] }));
    const r = await translateToGloss('i really would like a glass of water');
    eq('a model that produced unparseable JSON is skipped, not fatal',
        r.words, ['water', 'i', 'want']);
    const cooling = glossStatus().cooling;
    check('and it is cooling, so the next sentence does not re-buy the 400',
        cooling.includes('fast-model'), JSON.stringify(cooling));
    check('but only ids the account actually listed can ever be cooled',
        cooling.every(id => ['fast-model', 'slow-model'].includes(id)),
        JSON.stringify(cooling));
}

// ══ 12. Which model answers, and why that was the bug ════════════════════════
// The reported symptoms — "it messes up the word order", "the same phrase
// translates differently when I try it again" — were not a prompt problem. None
// of the wanted ids matched what the account's /models listed, the old code then
// appended "anything else" *in API order*, and Groq happened to list an agentic
// compound endpoint first. An endpoint that decides to call tools and answers in
// prose returns a gloss that parses sometimes. Nothing failed, so nothing said so.
{
    // GROQ_MODELS is pinned to fast-model,slow-model at the top of this file, so
    // these checks read against that preference rather than the shipped defaults.
    // The defaults get their own process below.
    const LISTED = [
        'groq/compound-mini',        // agentic: the model that was doing the work
        'whisper-large-v3',          // transcription: cannot chat at all
        'meta-llama/guard-4-12b',    // a classifier, answers safe/unsafe
        'slow-model',
        'fast-model',
        'playai-tts',
        'some-vendor/kraken-405b',   // unknown, and enormous
        'some-vendor/wren-8b-instant',
    ];
    const { ordered, matched, excluded } = rankModelIds(LISTED);

    check('the agentic compound endpoint is refused outright',
        excluded.includes('groq/compound-mini') && !ordered.includes('groq/compound-mini'),
        JSON.stringify(ordered));
    check('so are the models that cannot answer a chat at all',
        ['whisper-large-v3', 'meta-llama/guard-4-12b', 'playai-tts']
            .every(id => excluded.includes(id) && !ordered.includes(id)),
        JSON.stringify(excluded));
    eq('what is wanted comes first, in the order it was asked for',
        ordered.slice(0, 2), ['fast-model', 'slow-model']);
    check('and how many were found is reported, not inferred', matched === 2, String(matched));
    // The tail is the part that has to be ordered on purpose: a small fast model
    // is what a short structured rewrite wants, and a 405b model would spend the
    // whole attempt budget being thorough.
    eq('an unknown small fast model outranks an unknown huge one',
        ordered.slice(2), ['some-vendor/wren-8b-instant', 'some-vendor/kraken-405b']);

    check('a retired id is dropped even though /models still lists it',
        !rankModelIds([{ id: 'fast-model', active: false }, { id: 'slow-model' }])
            .ordered.includes('fast-model'));
    eq('junk in the list is ignored rather than crashing the layer',
        rankModelIds([null, { id: '  ' }, 'fast-model', { nope: 1 }]).ordered, ['fast-model']);
    eq('and an empty list produces an empty order, not a throw',
        rankModelIds([]).ordered, []);

    // With nothing wanted present, the old code's whole list was Groq's ordering.
    // Now matched is 0 — which is the signal glossStatus surfaces — and the tail
    // is still sorted by what the task needs.
    const blind = rankModelIds(['zeta-70b', 'alpha-8b-instant', 'groq/compound']);
    check('nothing matching is reported as nothing matching', blind.matched === 0,
        String(blind.matched));
    eq('and the fallback order is ranked, not whatever the API listed first',
        blind.ordered, ['alpha-8b-instant', 'zeta-70b']);

    check('the live discovery path drops whisper from the tried list',
        !glossStatus().models.includes('whisper-large'),
        JSON.stringify(glossStatus().models));
    check('and status says how many wanted models the key actually has',
        glossStatus().preferredMatched === 2, JSON.stringify(glossStatus().preferredMatched));
    eq('while naming what it wanted, so a rename is visible',
        glossStatus().wanted, ['fast-model', 'slow-model']);
}

// ══ 13. The shipped defaults, against the ids a real key actually serves ═════
// This has to run in a child process: MODEL_PREFERENCE is read from the
// environment once, at import, and this file pins GROQ_MODELS at the top so the
// rotation checks above are deterministic. The defaults are the thing that
// actually broke — they were written as full ids, Groq renamed them, and every
// entry silently stopped matching — so asserting them against a plausible list is
// not enough. LISTED below is verbatim what `tools/groq-models.mjs` reported for
// the account this ships against, all 14 ids, so this section fails if the
// defaults drift away from a catalogue that exists.
{
    const script = [
        "const { rankModelIds, glossStatus } = await import(process.argv[1]);",
        "const r = rankModelIds(JSON.parse(process.argv[2]));",
        "process.stdout.write(JSON.stringify({",
        "  ordered: r.ordered, matched: r.matched, excluded: r.excluded,",
        "  wanted: glossStatus().wanted }));",
    ].join('\n');
    const LISTED = [
        'meta-llama/llama-prompt-guard-2-86m',
        'groq/compound-mini',
        'openai/gpt-oss-safeguard-20b',
        'whisper-large-v3',
        'meta-llama/llama-prompt-guard-2-22m',
        'groq/compound',
        'whisper-large-v3-turbo',
        'openai/gpt-oss-20b',
        'openai/gpt-oss-120b',
        'allam-2-7b',
        'canopylabs/orpheus-arabic-saudi',
        'canopylabs/orpheus-v1-english',
        'qwen/qwen3.6-27b',
        'qwen/qwen3.8-27b',
    ];
    const env = { ...process.env };
    delete env.GROQ_MODELS;
    const child = spawnSync(process.execPath, [
        '--input-type=module', '-e', script,
        new URL('./gloss.js', import.meta.url).href,
        JSON.stringify(LISTED),
    ], { env, encoding: 'utf-8' });

    check('the defaults can be read without a pinned GROQ_MODELS',
        child.status === 0, (child.stderr || '').slice(0, 300));
    const out = child.status === 0
        ? JSON.parse(child.stdout)
        : { ordered: [], wanted: [], excluded: [] };

    // Deliberately not `matched === wanted.length`. Two fragments — 8b-instant and
    // llama-3.3-70b — are kept for accounts that have them, and a fragment matching
    // nothing is now reported rather than silent, which is the whole point of
    // preferredMatched. What must not happen is the reverse: a *present* model going
    // unmatched, which is what put an agentic endpoint in charge.
    eq('every model this key can gloss with is one the defaults asked for',
        out.ordered, [
            'openai/gpt-oss-120b',
            'openai/gpt-oss-20b',
            'qwen/qwen3.8-27b',
            'qwen/qwen3.6-27b',
            'allam-2-7b',
        ]);
    check('so nothing is reached by ranked fallback at all',
        out.matched === out.ordered.length,
        `${out.matched} wanted of ${out.ordered.length} reachable`);
    check('the two absent fragments are visible as absent, not hidden',
        out.wanted.length - out.matched === 2,
        `${out.matched} of ${out.wanted.length}: ${JSON.stringify(out.wanted)}`);
    // 120b ahead of 20b, measured: 707-938ms against 916-1090ms, and a visibly
    // better gloss on awkward input. Both are only usable at all because the
    // completion cap is now high enough for them to finish reasoning.
    check('and the larger mixture-of-experts model answers first',
        out.ordered[0] === 'openai/gpt-oss-120b', String(out.ordered[0]));

    check('neither compound endpoint can be reached at any position',
        !out.ordered.some(id => id.includes('compound')), JSON.stringify(out.ordered));
    check('and they are named as excluded rather than quietly missing',
        ['groq/compound', 'groq/compound-mini'].every(id => out.excluded.includes(id)),
        JSON.stringify(out.excluded));
    // These two are why MODEL_EXCLUDE is not just /compound/. They generate speech,
    // and nothing in either id says audio, tts, or even sound — so the first version
    // of the regex let them through and they sorted 4th and 5th, reachable on any
    // request where both gpt-oss models were cooling off after a 429.
    check('the speech models whose ids do not mention speech are refused too',
        ['canopylabs/orpheus-arabic-saudi', 'canopylabs/orpheus-v1-english']
            .every(id => out.excluded.includes(id) && !out.ordered.includes(id)),
        JSON.stringify(out.excluded));
    check('every id is accounted for as either reachable or excluded',
        out.ordered.length + out.excluded.length === LISTED.length,
        `${out.ordered.length} + ${out.excluded.length} vs ${LISTED.length}`);
}

// Reading a model's answer — the fence/think-block tolerance and what a
// malformed answer costs the sentence — is glossParse.test.mjs. It needs a module
// instance with no cooled models in it, and this file has deliberately rate-limited
// one by the time it gets here.

// ══ 14. Two grammar modes, and exactly one prompt per request ═════════════════
// The load-bearing part is what was *sent*, not what came back. A call that asked
// for both word orders and let the caller pick one would look identical in the
// response and cost a second gloss list of output tokens on every translation.
reset();
{
    const { SYSTEM_PROMPTS, cacheKey, PROMPT_VERSION } = __internals;

    check('there are exactly two prompts, one per mode',
        Object.keys(SYSTEM_PROMPTS).sort().join(',') === 'asl,english',
        Object.keys(SYSTEM_PROMPTS).join(','));
    check('and they are different documents',
        SYSTEM_PROMPTS.asl !== SYSTEM_PROMPTS.english);

    // The ordering rules are the entire difference between the modes. English mode
    // carrying any of them would mean the switch changes the caption and not the
    // signs, which is the one way this feature could look finished and not be.
    const ASL_ORDERING = [
        'Time first', 'Topic then comment', 'Question words go last',
        'Negation follows the verb',
    ];
    check('the ASL prompt states its ordering rules',
        ASL_ORDERING.every(r => SYSTEM_PROMPTS.asl.includes(r)),
        JSON.stringify(ASL_ORDERING.filter(r => !SYSTEM_PROMPTS.asl.includes(r))));
    check('and the English prompt states none of them',
        ASL_ORDERING.every(r => !SYSTEM_PROMPTS.english.includes(r)),
        JSON.stringify(ASL_ORDERING.filter(r => SYSTEM_PROMPTS.english.includes(r))));
    check('the English prompt forbids ASL reordering in as many words',
        /Keep natural English word order/.test(SYSTEM_PROMPTS.english)
            && /Do NOT reorder into ASL structure/.test(SYSTEM_PROMPTS.english));
    check('and never asks for ASL gloss order',
        !/into American Sign Language gloss order/.test(SYSTEM_PROMPTS.english));
    // The user's own caveat: the example structures are not the only valid ones.
    check('the ASL prompt says its rules are a grammar, not a template',
        /no single word order that fits every sentence/.test(SYSTEM_PROMPTS.asl));

    // Everything below holds in *both* modes. The mosque defect is a reading
    // failure rather than an ordering one, so English mode can produce it too, and
    // the tolerance for imperfect input is a property of the input, not the output.
    const TEMPLATE = '{"meaning":"...","gloss":["word",...],"alt":{"word":["simpler","simpler2"]}}';
    for (const mode of ['asl', 'english']) {
        check(`the ${mode} prompt forbids swapping a word for an associated concept`,
            /mosque is a building, not PRAY/.test(SYSTEM_PROMPTS[mode])
                && /A hospital is a building, not SICK/.test(SYSTEM_PROMPTS[mode]));
        check(`the ${mode} prompt forbids working one word at a time`,
            /Do not convert the words/.test(SYSTEM_PROMPTS[mode])
                && /do not add anything the person did not say/.test(SYSTEM_PROMPTS[mode]));
        check(`the ${mode} prompt expects a real person's typing`,
            /misspelled/.test(SYSTEM_PROMPTS[mode])
                && /chat-speak/.test(SYSTEM_PROMPTS[mode])
                && /half a sentence/.test(SYSTEM_PROMPTS[mode])
                && /written in Arabic/.test(SYSTEM_PROMPTS[mode]));
        check(`the ${mode} prompt asks for the meaning before the gloss`,
            /Write it before deciding the gloss/.test(SYSTEM_PROMPTS[mode]));
        check(`the ${mode} prompt asks for one JSON shape holding one gloss list`,
            SYSTEM_PROMPTS[mode].split(TEMPLATE).length === 2
                && SYSTEM_PROMPTS[mode].includes('One "gloss" list and no more'),
            `${SYSTEM_PROMPTS[mode].split(TEMPLATE).length - 1} templates`);
        // The cap is why the reported cat sentence came back as exactly 14 tokens
        // with its second clause mangled. A long sentence is long; there is nothing
        // to fix about that, and a gloss that fits by dropping a clause is wrong.
        check(`the ${mode} prompt does not cap the gloss length`,
            !/under 14 glosses/.test(SYSTEM_PROMPTS[mode])
                && /There is no length limit/.test(SYSTEM_PROMPTS[mode]));
        check(`the ${mode} prompt forbids dropping a clause to be shorter`,
            /never/.test(SYSTEM_PROMPTS[mode])
                && /drop or merge a clause, a verb, a subject or a negation/.test(SYSTEM_PROMPTS[mode]));
        // The self-check. Both reported meaning losses — IF and STAY from the
        // conditional, the whole second clause from the cat sentence — are visible by
        // comparing the model's own "meaning" against its own gloss, so it is asked to.
        check(`the ${mode} prompt asks the model to check its gloss against its meaning`,
            /check your "gloss" against your own "meaning"/.test(SYSTEM_PROMPTS[mode])
                && /every negation/.test(SYSTEM_PROMPTS[mode])
                && /every time word/.test(SYSTEM_PROMPTS[mode]));
        check(`the ${mode} prompt treats a clause as a unit`,
            /Never interleave words from two/.test(SYSTEM_PROMPTS[mode])
                && /never merge two clauses into one/.test(SYSTEM_PROMPTS[mode])
                && /Keep the word that joins them/.test(SYSTEM_PROMPTS[mode]));
        check(`the ${mode} prompt keeps each clause's own subject`,
            /two clauses and two I's/.test(SYSTEM_PROMPTS[mode]));
        check(`the ${mode} prompt handles reported speech as two clauses`,
            /Reported speech is two clauses/.test(SYSTEM_PROMPTS[mode]));
        // Every paraphrase defect in the bug reports came from this layer being
        // asked about a word that has no synonym, so neither prompt asks for one.
        check(`the ${mode} prompt does not ask for alts on grammar words`,
            /Do not put an "alt" entry on a pronoun/.test(SYSTEM_PROMPTS[mode]));
    }

    // ── the clause rules, per mode ──
    // ASL states the clause order because ASL has one; English states that the
    // order is the English one, so the same fragment cannot satisfy both.
    check('the ASL prompt states the order for each clause type',
        /Condition first, and keep IF/.test(SYSTEM_PROMPTS.asl)
            && /Cause after the result, with BECAUSE between them/.test(SYSTEM_PROMPTS.asl)
            && /Contrast with BUT between the two clauses/.test(SYSTEM_PROMPTS.asl)
            && /Time clause first/.test(SYSTEM_PROMPTS.asl)
            && /A request keeps ASK and keeps who is being asked/.test(SYSTEM_PROMPTS.asl));
    // "home my in her" was in the report. A possessive after its noun is not a
    // word-order variant, it is a different phrase.
    check('the ASL prompt puts a possessive before the thing it owns',
        /possessive comes before the thing it owns/.test(SYSTEM_PROMPTS.asl)
            && /Never "home my"/.test(SYSTEM_PROMPTS.asl));
    check('the ASL prompt forbids repeating a subject pronoun in one clause',
        /Do not repeat a subject pronoun inside one clause/.test(SYSTEM_PROMPTS.asl));
    check('the English prompt keeps the clause order the English has',
        /the clauses stay in the order the English has them/.test(SYSTEM_PROMPTS.english));
    // "I was going to go shopping" -> I HAPPEN GO SHOPPING, reported as unacceptable.
    check('the English prompt forbids turning an auxiliary into a content word',
        /WAS is not/.test(SYSTEM_PROMPTS.english)
            && /HAPPEN/.test(SYSTEM_PROMPTS.english)
            && /A verb phrase keeps its own words/.test(SYSTEM_PROMPTS.english));
    // "he" -> THAT MAN, "him" -> THAT BOY, both reported.
    check('the English prompt keeps pronouns as pronouns',
        /Pronouns stay pronouns/.test(SYSTEM_PROMPTS.english)
            && /that man/.test(SYSTEM_PROMPTS.english));

    // ── one prompt goes out, and it is the selected one ──
    // A different sentence per case: the memory cache is not cleared by reset(),
    // and the third case shares ASL's key by design, so reusing one sentence would
    // turn the assertion into a cache hit that proves nothing.
    const cases = [
        ['english', 'english', 'im going 2 the store tmrw'],
        ['asl', 'asl', 'i wanna go 2 the store tmrw'],
        [undefined, 'asl', 'do u want 2 go 2 the store tmrw'],
    ];
    for (const [grammar, expected, sentence] of cases) {
        calls = [];
        responder = () => completion({
            meaning: 'I am going to the store tomorrow.', gloss: ['i', 'go', 'store'],
        });
        const r = await translateToGloss(sentence, grammar === undefined ? {} : { grammar });
        const chat = calls.filter(c => !c.url.endsWith('/models'));
        const systems = chat.flatMap(c => (c.messages || []).filter(m => m.role === 'system'));
        check(`grammar ${String(grammar)}: exactly one completion request`,
            chat.length === 1, `${chat.length} requests`);
        check(`grammar ${String(grammar)}: carrying exactly one system message`,
            systems.length === 1, `${systems.length} system messages`);
        check(`grammar ${String(grammar)}: and it is the ${expected} prompt`,
            systems.length === 1 && systems[0].content === SYSTEM_PROMPTS[expected]);
        check(`grammar ${String(grammar)}: the result reports the mode it is in`,
            r.grammar === expected, String(r.grammar));
    }

    // Lenient exactly as the endpoint is, so a caller that never heard of the
    // option — the dictionary page, the lesson player, the benches — is unchanged.
    calls = [];
    responder = () => completion({ gloss: ['water'] });
    const junk = await translateToGloss('can i have a glass of cold water please',
        { grammar: 'klingon' });
    check('an unknown grammar is ASL rather than an error', junk.grammar === 'asl', junk.grammar);

    // ── the cache key ──
    check('the two modes are two cache entries',
        cacheKey('i go store tomorrow', false, 'english')
            !== cacheKey('i go store tomorrow', false, 'asl'));
    check('ASL is the unmarked one, so glosses cached before the mode existed keep their name',
        cacheKey('i go store tomorrow', false, 'asl')
            === cacheKey('i go store tomorrow', false, undefined));
    check('the mode composes with the literal marker rather than replacing it',
        new Set([
            cacheKey('u', false, 'asl'), cacheKey('u', true, 'asl'),
            cacheKey('u', false, 'english'), cacheKey('u', true, 'english'),
        ]).size === 4);
    const legacyAsl = crypto.createHash('md5')
        .update(`p${PROMPT_VERSION}:i go store`).digest('hex');
    check('an ASL key is byte-identical to the shape it had before the mode existed',
        cacheKey('i go store', false, 'asl') === legacyAsl,
        `${cacheKey('i go store', false, 'asl')} vs ${legacyAsl}`);
    const engKey = crypto.createHash('md5')
        .update(`p${PROMPT_VERSION}:eng:i go store`).digest('hex');
    check('and the English segment sits after the version, before the literal marker',
        cacheKey('i go store', false, 'english') === engKey,
        `${cacheKey('i go store', false, 'english')} vs ${engKey}`);
    // Not for the mode — `eng:` handles that — but because the ASL rules themselves
    // gained rule 9, so every gloss cached under the old wording could still hold
    // the substitution defect and has to be re-earned. Version 5 is the multi-clause
    // rewrite plus the removal of the 14-gloss cap, and every gloss cached under 4
    // was earned under that cap.
    check('the prompt version is 5', PROMPT_VERSION === 5, String(PROMPT_VERSION));

    // ── neither mode is ever served the other's answer ──
    reset();
    responder = body => (body.messages[0].content === SYSTEM_PROMPTS.english
        ? completion({ meaning: 'I am going to the big store tomorrow.', gloss: ['i', 'go', 'store', 'tomorrow'] })
        : completion({ meaning: 'I am going to the big store tomorrow.', gloss: ['tomorrow', 'i', 'go', 'store'] }));
    const SAME = 'im going 2 the big store tmrw';
    const eng = await translateToGloss(SAME, { grammar: 'english' });
    const asl = await translateToGloss(SAME, { grammar: 'asl' });
    eq('English mode signs in English order', eng.words, ['i', 'go', 'store', 'tomorrow']);
    eq('ASL mode signs the same sentence in ASL order', asl.words, ['tomorrow', 'i', 'go', 'store']);
    check('both had to ask, so neither read the other\'s entry',
        calls.filter(c => !c.url.endsWith('/models')).length === 2,
        String(calls.filter(c => !c.url.endsWith('/models')).length));
    const engAgain = await translateToGloss(SAME, { grammar: 'english' });
    check('but switching back is free', engAgain.cached === true, engAgain.source);
    eq('and returns the first answer\'s order, not the last one\'s', engAgain.words, eng.words);
    check('a cached answer still says which mode it belongs to',
        engAgain.grammar === 'english', String(engAgain.grammar));

    // ── the four fast paths ──
    // None asks a model, and all four preserve input order, which is the same
    // sequence in either mode. They still carry the requested mode, because the
    // receipt has to name a switch position even when nothing was glossed.
    reset();
    responder = () => { throw new Error('a fast path must not reach the network'); };
    for (const grammar of ['english', 'asl']) {
        const lit = await translateToGloss('a', { literal: true, grammar });
        const phrase = await translateToGloss('thank you', { grammar });
        const direct = await translateToGloss('i go', { grammar });
        const empty = await translateToGloss('', { grammar });
        eq(`${grammar}: the four fast paths are unmoved by the mode`,
            [lit.words, phrase.words, direct.words, empty.words],
            [['a'], ['thank you'], ['i', 'go'], []]);
        eq(`${grammar}: and each still reports its own source`,
            [lit.source, phrase.source, direct.source, empty.source],
            ['literal', 'phrase', 'direct', 'empty']);
        check(`${grammar}: while carrying the mode that was asked for`,
            [lit, phrase, direct, empty].every(r => r.grammar === grammar));
    }
    check('and none of them made a request', calls.length === 0, JSON.stringify(calls));
}

// ══ 15. A paraphrase arrives whole, or it is not a paraphrase ═════════════════
// "How to go to the mosque?" came back as PRAY TO GO HOW. No model invented PRAY
// and no prompt was to blame: `mosque` glossed correctly, `mosque` is not in the
// vocabulary, the paraphrase store offered "prayer house", and `resolveGloss`
// answers that with { word: 'pray', extra: ['house'] } — of which `repairSkips`
// kept only the first word. A building became an activity by dropping half a
// phrase. This is the offline reproduction, so the defect class cannot come back
// without a red line here.
reset();
{
    const { resolveGloss } = __internals;

    const split = resolveGloss('prayer house');
    check('a two-word paraphrase resolves to both of its words',
        !!split && split.word === 'pray' && Array.isArray(split.extra)
            && split.extra.length === 1 && split.extra[0] === 'house',
        JSON.stringify(split));

    // End to end. The two calls are told apart by the user message rather than the
    // system one, because the word "simpler" appears in both prompts.
    const isParaphraseCall = body => /^Words: /.test(body.messages[1].content);
    responder = body => (isParaphraseCall(body)
        ? completion({ mosque: ['prayer house'] })
        : completion({ meaning: 'How do I get to the mosque?', gloss: ['mosque', 'go'] }));
    const r = await translateToGloss('how to go to the mosque');
    check('the place is not replaced by the activity alone',
        r.words.includes('house'), JSON.stringify(r.words));
    eq('both halves survive, in order, ahead of the rest of the sentence',
        r.words, ['pray', 'house', 'go']);
    const extra = r.tokens.find(t => t.gloss === 'house');
    check('and the second half is credited to the word it stood in for',
        !!extra && extra.kind === 'paraphrase' && extra.from === 'mosque',
        JSON.stringify(extra));
    check('so nothing in the sentence is reported as unsignable',
        r.skipped.length === 0, JSON.stringify(r.skipped));

    // Three words, because the first version of the fix inserted the extras one at
    // a time "right after the token", which reversed them.
    responder = body => (isParaphraseCall(body)
        ? completion({ blicket: ['i go house'] })
        : completion({ gloss: ['blicket'] }));
    const many = await translateToGloss('the blicket is over there somewhere');
    eq('a three-word paraphrase keeps its order rather than reversing',
        many.words, ['i', 'go', 'house']);
}

// ══ 15b. The store that caused it is retired, not inherited ═══════════════════
// The paraphrase store is keyed by bare word and has no expiry — that is the point
// of it, one round trip per word per install. It also means the entry behind the
// defect was permanent: `PROMPT_VERSION` does not reach this file, so no prompt
// bump would ever have removed `"mosque": ["pray", ...]`. It would have been
// applied from disk before any model was asked.
{
    const { PARA_VERSION } = __internals;
    const paraPath = path.join(CACHE, 'paraphrase.json');
    check('the paraphrase store has a version of its own',
        PARA_VERSION === 3, String(PARA_VERSION));

    // Unversioned, which is exactly what a store written before this change is.
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(paraPath, JSON.stringify({ mosque: ['pray', 'church'] }));

    // A second module instance, because the loaded one has the store in memory.
    const fresh = await import('./gloss.js?para=1');
    fresh.setVocabulary(VOCAB);
    calls = [];
    responder = body => (/^Words: /.test(body.messages[1].content)
        ? completion({ mosque: ['prayer house'] })
        : completion({ gloss: ['mosque', 'go'] }));
    const r = await fresh.translateToGloss('how do i get to the mosque from here');
    check('an unversioned store is discarded rather than trusted',
        !r.words.includes('church'), JSON.stringify(r.words));
    check('so the word is asked about again under the current instructions',
        calls.some(c => (c.messages || []).some(m => /^Words: /.test(m.content))));
    eq('and it resolves to the place, not the activity alone',
        r.words, ['pray', 'house', 'go']);
    const saved = JSON.parse(fs.readFileSync(paraPath, 'utf-8'));
    check('the rewritten store carries the version, so this happens once',
        saved.__v === PARA_VERSION, JSON.stringify(saved));
}

// ══ 16. The resolution ladder: irregular verbs and homographs ═════════════════
// Both are vocabulary-fidelity failures, and they fail in opposite directions.
//
// An irregular past has no clip and no suffix to undo, so it fell down the whole
// ladder to the paraphrase layer and came back as a *different word* — the store on
// the development machine held said -> ["told","spoke","stated"]. A homograph has
// the opposite problem: SAW and LEFT are both in the vocabulary as a tool and a
// direction, so the exact match answered first and the lemma ladder was never
// consulted. One needed a table; the other needed the reading decided before
// resolution, from the neighbouring words.
{
    const LADDER_VOCAB = [
        ...VOCAB,
        // the base forms an irregular past has to reach
        { english: 'say', tier: 'ready', arabic: ['يقول'] },
        { english: 'see', tier: 'ready', arabic: ['يرى'] },
        { english: 'leave', tier: 'ready', arabic: ['يترك'] },
        { english: 'take', tier: 'ready', arabic: ['يأخذ'] },
        { english: 'give', tier: 'ready', arabic: ['يعطي'] },
        { english: 'tell', tier: 'ready', arabic: ['يخبر'] },
        { english: 'come', tier: 'ready', arabic: ['يأتي'] },
        { english: 'make', tier: 'ready', arabic: ['يصنع'] },
        { english: 'think', tier: 'ready', arabic: ['يفكر'] },
        { english: 'find', tier: 'ready', arabic: ['يجد'] },
        // the two spellings that are also words in their own right, which is the
        // whole difficulty: without these entries there is nothing to get wrong.
        { english: 'saw', tier: 'ready', arabic: ['منشار'] },
        { english: 'left', tier: 'ready', arabic: ['يسار'] },
        { english: 'turn', tier: 'ready', arabic: ['يستدير'] },
        { english: 'friend', tier: 'ready', arabic: ['صديق'] },
        { english: 'my', tier: 'ready', arabic: ['ملكي'] },
        { english: 'yesterday', tier: 'ready', arabic: ['أمس'] },
    ];
    const mod = await import('./gloss.js?ladder=1');
    mod.setVocabulary(LADDER_VOCAB);
    const { resolveGloss, lemmaCandidates, homographReading, IRREGULAR_VERBS } = mod.__internals;

    // ── irregular pasts reach their base form ──
    const IRREGULARS = [
        ['said', 'say'], ['went', 'go'], ['took', 'take'], ['gave', 'give'],
        ['told', 'tell'], ['came', 'come'], ['made', 'make'], ['thought', 'think'],
        ['found', 'find'], ['seen', 'see'], ['taken', 'take'], ['given', 'give'],
    ];
    const wrong = IRREGULARS.filter(([past, base]) => resolveGloss(past)?.word !== base);
    check('an irregular past resolves to the base form the vocabulary has',
        wrong.length === 0,
        JSON.stringify(wrong.map(([p, b]) => `${p}->${resolveGloss(p)?.word ?? 'null'} want ${b}`)));
    // The table is consulted first on purpose. Under the -ed rule "said" is tried as
    // "sai" — knowledge before arithmetic, or the arithmetic answers first.
    check('the table is the first candidate, ahead of the suffix guesses',
        lemmaCandidates('said')[0] === 'say', JSON.stringify(lemmaCandidates('said')));
    // An entry whose base form is absent must cost nothing: every caller checks the
    // value against the vocabulary, so the table can name words we do not have.
    check('an entry whose base form has no clip resolves to nothing, not to a wrong sign',
        resolveGloss('swum') === null, JSON.stringify(resolveGloss('swum')));
    // Junk in the table is invisible in a translation and permanent, so it is checked
    // directly: an identity mapping is a no-op that hides a missing lemma rule, and
    // an auxiliary would add a DO or a BE sign that ASL does not use for past tense.
    const identities = [...IRREGULAR_VERBS.entries()].filter(([k, v]) => k === v);
    check('the table has no identity mappings', identities.length === 0,
        JSON.stringify(identities));
    const auxiliaries = ['did', 'done', 'was', 'were', 'been', 'had', 'has'];
    check('and does not map an auxiliary onto a content sign',
        auxiliaries.every(a => !IRREGULAR_VERBS.has(a)),
        JSON.stringify(auxiliaries.filter(a => IRREGULAR_VERBS.has(a))));

    // ── homographs are read from the words around them ──
    check('after a verb-ish word, SAW is the act of seeing',
        homographReading('saw', 'i') === 'see', homographReading('saw', 'i'));
    check('after a determiner it is the tool',
        homographReading('saw', 'a') === 'saw' && homographReading('saw', 'the') === 'saw');
    check('LEFT after a subject is the act of leaving',
        homographReading('left', 'he') === 'leave', homographReading('left', 'he'));
    check('but not after TURN or a preposition',
        homographReading('left', 'turn') === 'left'
            && homographReading('left', 'on') === 'left'
            && homographReading('left', 'my') === 'left');
    check('a word that is not a homograph is returned untouched',
        homographReading('go', 'i') === 'go' && homographReading('book', 'the') === 'book');

    // ── end to end, both readings ──
    reset();
    responder = () => completion({
        meaning: 'I saw my friend yesterday.',
        gloss: ['i', 'saw', 'my', 'friend', 'yesterday'],
    });
    const sentence = await mod.translateToGloss('i saw my friend yesterday');
    eq('in a sentence, SAW signs SEE', sentence.words,
        ['i', 'see', 'my', 'friend', 'yesterday']);
    eq('and the caption Arabic follows the sign that is shown, not the spelling',
        sentence.arabic[1], 'يرى');
    check('the token still records the word the person typed',
        sentence.tokens[1].from === 'saw', sentence.tokens[1].from);

    // A dictionary lookup is the case the guard exists for: one word, no neighbours,
    // and there SAW is the tool — that is what the dictionary page is asking about.
    calls = [];
    responder = () => { throw new Error('a dictionary lookup must not reach the network'); };
    const lookup = await mod.translateToGloss('saw', { literal: true });
    eq('a literal lookup of SAW is still the tool', lookup.words, ['saw']);
    const plain = await mod.translateToGloss('left', { literal: true });
    eq('and a literal lookup of LEFT is still the direction', plain.words, ['left']);

    responder = () => completion({
        meaning: 'Turn left at the store.',
        gloss: ['turn', 'left', 'store'],
    });
    const turn = await mod.translateToGloss('turn left at the store');
    eq('TURN LEFT keeps the direction in a sentence too', turn.words,
        ['turn', 'left', 'store']);
}

// ══ 17. Grammar words are never traded for a different concept ════════════════
// Every substitution in the bug reports came from this one layer, and none of them
// was a model failure: the model returned the right word and the paraphrase pass
// replaced it because the vocabulary had no clip. WAS became HAPPEN, HE became THAT
// MAN, HIM became THAT BOY, and ANYMORE became NOW — which inverts the sentence.
//
// A paraphrase is a good trade for a content word and a bad one for a grammar word,
// because a grammar word has no synonym. So the closed class is not asked about at
// all, and the honest answer — "this has no sign" — is what the caller gets.
{
    const GRAMMAR_VOCAB = [
        ...VOCAB,
        { english: 'say', tier: 'ready', arabic: ['يقول'] },
        { english: 'call', tier: 'ready', arabic: ['يتصل'] },
        { english: 'me', tier: 'ready', arabic: ['لي'] },
        { english: 'later', tier: 'ready', arabic: ['لاحقا'] },
        { english: 'will', tier: 'ready', arabic: ['سوف'] },
        { english: 'home', tier: 'ready', arabic: ['منزل'] },
        { english: 'her', tier: 'ready', arabic: ['لها'] },
        { english: 'my', tier: 'ready', arabic: ['ملكي'] },
        { english: 'in', tier: 'ready', arabic: ['في'] },
        { english: 'hate', tier: 'ready', arabic: ['يكره'] },
        { english: 'cat', tier: 'ready', arabic: ['قطة'] },
        { english: 'that', tier: 'ready', arabic: ['ذلك'] },
        { english: 'man', tier: 'ready', arabic: ['رجل'] },
        { english: 'now', tier: 'ready', arabic: ['الآن'] },
        { english: 'happen', tier: 'ready', arabic: ['يحدث'] },
        { english: 'shopping', tier: 'ready', arabic: ['تسوق'] },
        // 'he', 'him', 'was' and 'anymore' are deliberately absent. That absence is
        // the whole situation: they are what the store had entries for, and THAT and
        // MAN and NOW and HAPPEN are all present, so a guess would resolve.
    ];

    reset();
    // The store is primed with exactly the entries observed on disk, so this is not a
    // hypothetical: with the guard removed these checks fail with THAT MAN.
    fs.writeFileSync(path.join(CACHE, 'paraphrase.json'), JSON.stringify({
        __v: __internals.PARA_VERSION,
        he: ['him', 'that man', 'the guy'],
        him: ['that guy', 'that boy', 'that man'],
        was: ['existed', 'happened', 'occurred'],
        anymore: ['now', 'any longer', 'nowadays'],
    }));
    // Imported after the file is written: the store is read once, at load.
    const mod = await import('./gloss.js?grammar=1');
    mod.setVocabulary(GRAMMAR_VOCAB);
    const { NEVER_PARAPHRASE } = mod.__internals;

    calls = [];
    responder = body => (/^Words: /.test(body.messages[1].content)
        ? completion({})
        : completion({
            meaning: 'He said he will call me later.',
            gloss: ['he', 'say', 'he', 'will', 'call', 'me', 'later'],
        }));
    const reported = await mod.translateToGloss('he said he will call me later',
        { grammar: 'english' });
    eq('HE is not signed as THAT MAN', reported.words,
        ['say', 'will', 'call', 'me', 'later']);
    check('it is reported as having no sign, which is what it has',
        reported.skipped.some(s => s.word === 'he'), JSON.stringify(reported.skipped));
    check('and no paraphrase was even asked for',
        !calls.some(c => (c.messages || []).some(m => /^Words: /.test(m.content))),
        'a grammar word was sent to the paraphrase layer');

    calls = [];
    responder = body => (/^Words: /.test(body.messages[1].content)
        ? completion({})
        : completion({
            meaning: 'I do not want her in my home anymore.',
            gloss: ['i', 'want', 'not', 'her', 'in', 'my', 'home', 'anymore'],
        }));
    const anymore = await mod.translateToGloss('i dont want her in my home anymore',
        { grammar: 'english' });
    check('ANYMORE is not signed as NOW, which would invert the sentence',
        !anymore.words.includes('now'), JSON.stringify(anymore.words));
    check('and NOT survives, so the sentence still means what it said',
        anymore.words.includes('not'), JSON.stringify(anymore.words));

    calls = [];
    responder = body => (/^Words: /.test(body.messages[1].content)
        ? completion({})
        : completion({
            meaning: 'I was going to go shopping.',
            gloss: ['i', 'was', 'go', 'shopping'],
        }));
    const wasGoing = await mod.translateToGloss('i was going to go shopping',
        { grammar: 'english' });
    check('WAS is not signed as HAPPEN',
        !wasGoing.words.includes('happen'), JSON.stringify(wasGoing.words));
    eq('and the rest of the sentence is untouched', wasGoing.words,
        ['i', 'go', 'shopping']);

    // The control. Without it this section would pass just as well with the
    // paraphrase layer deleted, which is not the change that was made.
    calls = [];
    responder = body => (/^Words: /.test(body.messages[1].content)
        ? completion({ emporium: ['store'] })
        : completion({ meaning: 'I go to the emporium.', gloss: ['i', 'go', 'emporium'] }));
    const content = await mod.translateToGloss('i go to the emporium every tuesday');
    check('an unknown content word is still paraphrased, as it always was',
        content.words.includes('store'), JSON.stringify(content.words));
    check('so the layer is intact and only the closed class is exempt',
        calls.some(c => (c.messages || []).some(m => /^Words: /.test(m.content))));

    // Directly, because the set is the specification and a missing entry is a bug
    // that only shows up on the one sentence containing that word.
    const EXEMPT = ['was', 'he', 'him', 'anymore', 'will', 'would', 'because',
        'if', 'but', 'the', 'of', 'is', 'have', 'they', 'it', 'us'];
    check('the closed class is exempt from paraphrasing',
        EXEMPT.every(w => NEVER_PARAPHRASE.has(w)),
        JSON.stringify(EXEMPT.filter(w => !NEVER_PARAPHRASE.has(w))));
    // And these are not: a degree word or a content word has real synonyms, and
    // exempting them would leave holes the paraphrase layer exists to fill.
    const OPEN = ['too', 'very', 'mosque', 'emporium', 'homework', 'busy'];
    check('and content words, including the degree words, still are not',
        OPEN.every(w => !NEVER_PARAPHRASE.has(w)),
        JSON.stringify(OPEN.filter(w => NEVER_PARAPHRASE.has(w))));
}

// ══ 18. Meaning-critical words the model drops are put back locally ═══════════
// "If it rains tomorrow, we should stay home." came back as TOMORROW RAIN WE SHOULD
// HOME: the condition and the action both gone. The prompt is where that is fixed,
// but a prompt is a request and this is a guarantee, so the small closed set of
// words whose absence changes what the sentence *asserts* is checked locally and
// restored when it is missing.
//
// Deliberately local and deliberately offline. A corrective second model call would
// be the obvious alternative and is the wrong one: one request per interaction is a
// requirement of this feature, and a retry would make the answer depend on which
// model happened to serve it.
{
    const CLAUSE_VOCAB = [
        ...VOCAB,
        { english: 'if', tier: 'ready', arabic: ['إذا'] },
        { english: 'rain', tier: 'ready', arabic: ['مطر'] },
        { english: 'we', tier: 'ready', arabic: ['نحن'] },
        { english: 'should', tier: 'ready', arabic: ['يجب'] },
        { english: 'stay', tier: 'ready', arabic: ['يبقى'] },
        { english: 'home', tier: 'ready', arabic: ['منزل'] },
        { english: 'because', tier: 'ready', arabic: ['لأن'] },
        { english: 'tired', tier: 'ready', arabic: ['متعب'] },
        { english: 'work', tier: 'ready', arabic: ['يعمل'] },
        { english: 'night', tier: 'ready', arabic: ['ليل'] },
        { english: 'all', tier: 'ready', arabic: ['كل'] },
        { english: 'when', tier: 'ready', arabic: ['متى'] },
        { english: 'finish', tier: 'ready', arabic: ['ينهي'] },
        // 'unless' is absent on purpose: a word with no clip must be *reported* as
        // dropped and must not be inserted, or a data gap starts to look like a
        // translation that succeeded.
    ];
    const mod = await import('./gloss.js?clauses=1');
    mod.setVocabulary(CLAUSE_VOCAB);
    const { restoreCritical, missingCritical, auditMeaning, MEANING_CRITICAL } = mod.__internals;

    // ── the pure function ──
    const cond = restoreCritical(
        ['if', 'it', 'rains', 'tomorrow', 'we', 'should', 'stay', 'home'],
        ['tomorrow', 'rain', 'we', 'should', 'home']);
    eq('IF goes in front of the clause it introduces, not on the end',
        cond.glosses, ['if', 'tomorrow', 'rain', 'we', 'should', 'home']);
    eq('and it is named as restored', cond.restored, ['if']);
    check('a gloss that lost nothing critical is returned unchanged',
        restoreCritical(['i', 'go', 'tomorrow'], ['tomorrow', 'i', 'go']).restored.length === 0);
    // The anchor is the nearest surviving *input* neighbour, so a reordered gloss
    // still places the marker in the right clause rather than at the end.
    const because = restoreCritical(
        ['i', 'am', 'tired', 'because', 'i', 'worked', 'all', 'night'],
        ['tired', 'i', 'work', 'all', 'night']);
    check('BECAUSE lands after the word before it, not appended',
        because.glosses.indexOf('because') === because.glosses.indexOf('tired') + 1,
        JSON.stringify(because.glosses));
    // A word with no clip is a different report and has to stay one.
    const noClip = restoreCritical(
        ['i', 'go', 'unless', 'it', 'rains'], ['i', 'go', 'rain']);
    eq('a critical word with no sign is not inserted', noClip.restored, []);
    eq('but it is still counted as missing, for whoever fixes the data',
        missingCritical(['i', 'go', 'unless', 'it', 'rains'], ['i', 'go', 'rain']),
        ['unless']);
    // Coverage is compared through the lemma ladder, or every past tense in the
    // input would look like a word the model had dropped.
    eq('a word the model kept in another form is not "missing"',
        missingCritical(['when', 'i', 'finished'], ['when', 'i', 'finish']), []);
    check('a contraction still counts as a negation',
        missingCritical(['i', 'dont', 'know'], ['i', 'know']).includes('not'),
        JSON.stringify(missingCritical(['i', 'dont', 'know'], ['i', 'know'])));
    // The set is small on purpose: the words whose absence makes the sentence false,
    // not the words whose absence makes it poorer. Content-word fidelity is the
    // prompt's job, and a general "put everything back" would undo the model's
    // summarising along with its mistakes.
    check('the critical set holds the markers and not the content words',
        ['if', 'not', 'because', 'but', 'when', 'should', 'will']
            .every(w => MEANING_CRITICAL.has(w))
            && !MEANING_CRITICAL.has('shopping') && !MEANING_CRITICAL.has('friend'));

    // ── end to end, with the model dropping IF exactly as reported ──
    reset();
    responder = () => completion({
        meaning: 'If it rains tomorrow, we should stay home.',
        gloss: ['tomorrow', 'rain', 'we', 'should', 'stay', 'home'],
    });
    const r = await mod.translateToGloss('if it rains tomorrow we should stay home');
    check('the conditional survives a model that dropped it',
        r.words[0] === 'if', JSON.stringify(r.words));
    eq('and is credited to the repair rather than to the model',
        r.tokens.filter(t => t.via === 'restored').map(t => t.gloss), ['if']);
    // The distinction the report kept blurring: the AI losing a word and the word
    // having no clip are two different bugs with two different owners.
    const audit = auditMeaning('if it rains tomorrow we should stay home', r);
    eq('the audit names it as an AI omission, separately from the data gaps',
        audit.dropped, ['if']);
    check('while the rest of the meaning is accounted for',
        audit.covered.includes('should'), JSON.stringify(audit.covered));
    // A model that kept it needs no repair, and must not be credited with one.
    responder = () => completion({
        meaning: 'If it rains tomorrow, we should stay home.',
        gloss: ['if', 'tomorrow', 'rain', 'we', 'should', 'stay', 'home'],
    });
    const kept = await mod.translateToGloss('if it rains tomorrow we should all stay home');
    check('a gloss that kept its marker is not touched',
        kept.tokens.every(t => t.via !== 'restored'), JSON.stringify(kept.words));
    eq('and the audit reports nothing dropped',
        auditMeaning('if it rains tomorrow we should all stay home', kept).dropped, []);

    // Arabic is positional, so an insert into the gloss list has to be an insert
    // there too, or every caption after it belongs to its neighbour.
    responder = () => completion({
        meaning: 'If it rains tomorrow, we should stay home.',
        gloss: ['tomorrow', 'rain', 'we', 'should', 'stay', 'home'],
        ar: ['غدا', 'مطر', 'نحن', 'يجب', 'يبقى', 'منزل'],
    });
    const ar = await mod.translateToGloss('if it rains tomorrow then we should stay home');
    check('there is one caption per sign after a restore',
        ar.arabic.length === ar.words.length,
        `${ar.words.length} words, ${ar.arabic.length} captions`);
    const home = ar.words.indexOf('home');
    check('and the words after the insert still carry their own captions',
        home > 0 && ar.arabic[home] === 'منزل', JSON.stringify(ar.arabic));
}

// ══ 19. Model choice does not drift toward whatever answered last ═════════════
// `stickyModel` used to be promoted to the front of the candidate list. That reads
// as "prefer the model we like" and behaves as "prefer whichever model answered
// last" — and the model that answered last is often a tail-ranked one that only got
// a turn because the preferred ids were cooling off. Once it answered it was asked
// first on every later request, so one rate limit became a permanent downgrade, with
// nothing in the response to say the sentence had been glossed by a weaker model.
//
// Stickiness now applies only inside the preferred prefix, so it can still avoid a
// pointless round trip between two wanted ids and cannot reorder a wanted model
// behind an unwanted one.
{
    // GROQ_MODELS is read at import, so the preference needs its own instance. One
    // wanted id and one that is merely on the account is the shape that inverted.
    const realModels = process.env.GROQ_MODELS;
    process.env.GROQ_MODELS = 'good-model';
    const mod = await import('./gloss.js?sticky=1');
    process.env.GROQ_MODELS = realModels;
    mod.setVocabulary(VOCAB);

    const realFetch = globalThis.fetch;
    const seen = [];
    let coolOnce = true;
    globalThis.fetch = async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : null;
        if (String(url).endsWith('/models')) {
            return json200({ data: [{ id: 'junk-model' }, { id: 'good-model' }] });
        }
        seen.push(body.model);
        // Unavailable for the first sentence only, which is exactly how the
        // downgrade used to become permanent.
        if (body.model === 'good-model' && coolOnce) {
            coolOnce = false;
            return status(429, { 'retry-after': '0' });
        }
        return completion({ meaning: 'I want water.', gloss: ['i', 'want', 'water'] });
    };
    try {
        // Discovery ranks MODEL_PREFERENCE matches first, whatever order /models
        // answered in — which is the property the rest of this depends on.
        check('a wanted model is tried before one that is merely present',
            (await mod.translateToGloss('do i want a drink of water')) && seen[0] === 'good-model',
            JSON.stringify(seen));
        check('and the unwanted one answered only because the wanted one was cooling',
            seen.includes('junk-model'), JSON.stringify(seen));
        check('which is what made it sticky', mod.glossStatus().preferred === 'junk-model',
            String(mod.glossStatus().preferred));

        seen.length = 0;
        await mod.translateToGloss('can you give me some water now');
        check('but the next sentence is asked of the preferred model first',
            seen[0] === 'good-model', JSON.stringify(seen));
        check('so one rate limit is not a permanent downgrade',
            !seen.includes('junk-model'), JSON.stringify(seen));
        check('and the status still reports which model last answered',
            mod.glossStatus().preferred === 'good-model',
            String(mod.glossStatus().preferred));
    } finally {
        globalThis.fetch = realFetch;
    }
}

// ══ 20. The pronouns are in the shipped vocabulary ════════════════════════════
// `he` -> `that man` and `him` -> `that boy` were reported as translation bugs. The
// paraphrase rung was the mechanism, and NEVER_PARAPHRASE closes it, but the reason
// there was anything to paraphrase is that WLASL never listed these five words and
// the export therefore had no row for them. Clips were acquired from elementalasl
// and landmark-extracted, so the honest answer is now a sign rather than either a
// substitution or a skip.
//
// Read from the real export on purpose. This is the one assertion in this file that
// is about shipped data instead of behaviour: a regenerated export that loses these
// rows puts the substitution back within reach, and nothing else here would notice.
{
    const shipped = JSON.parse(
        fs.readFileSync(new URL('./renderable-words.json', import.meta.url), 'utf8'));
    const rows = new Map((shipped.words || [])
        .map(w => [String(w.english || '').toLowerCase(), w]));
    for (const word of ['he', 'him', 'it', 'us', 'hers']) {
        const row = rows.get(word);
        check(`"${word}" has a row in the export`, !!row);
        check(`and a clip that plays, not one still to fetch`,
            !!row && row.tier === 'ready', row ? row.tier : 'absent');
    }
    // The other half of the same defect: even with a row, a paraphrase would still
    // reach for a synonym. There is no synonym for a pronoun.
    const { NEVER_PARAPHRASE } = __internals;
    for (const word of ['he', 'him', 'it', 'us', 'hers', 'she', 'her', 'they']) {
        check(`and "${word}" is never sent looking for a synonym`,
            NEVER_PARAPHRASE.has(word));
    }
    // An Arabic string already spoken for must not be re-pointed by a new row:
    // `us` claiming نحن would silently turn Arabic "we" into "us". Scoped to the
    // five rows added here — the export has one older collision of its own
    // (ازيك is on both `how` and `you`, from "how are you"), and widening this to
    // the whole file would be asserting something that was never true.
    const claims = new Map();
    for (const w of shipped.words || []) {
        for (const ar of w.arabic || []) {
            if (!claims.has(ar)) claims.set(ar, []);
            claims.get(ar).push(w.english);
        }
    }
    let stolen = null;
    for (const word of ['he', 'him', 'it', 'us', 'hers']) {
        for (const ar of (rows.get(word) || {}).arabic || []) {
            const owners = claims.get(ar) || [];
            if (owners.length > 1) stolen = `${ar}: ${owners.join(' / ')}`;
        }
    }
    check('and no Arabic word another row already owns', stolen === null, String(stolen));
}

fs.rmSync(CACHE, { recursive: true, force: true });
console.log('');
console.log(failures === 0 ? 'ALL GLOSS CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
