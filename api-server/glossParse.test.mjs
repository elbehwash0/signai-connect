/**
 * Checks for reading a model's answer — and for what a malformed one costs.
 *
 * Separate from gloss.test.mjs for one concrete reason: that file rate-limits
 * `fast-model` on purpose to prove the rotation handles a 429, and a 429 cools the
 * model for the 30 seconds the retry-after header asks for. Every later section in
 * that file therefore runs with one usable model, and "a bad answer costs one step
 * down the list" cannot be observed when there is nothing to step to. This file
 * gets a module instance with nothing cooling in it.
 *
 * Why any of this exists: `response_format: { type: 'json_object' }` constrains
 * Groq's decoder, so a bare JSON.parse of the completion is normally safe — and for
 * the two gpt-oss models on the account this ships against, it is. It is the rest
 * of the rotation that needs cover. Reasoning-tuned ids emit a <think> preamble,
 * some fence their output in ```json, and an id that ignores response_format
 * altogether usually answers 400 but not always. Before this, an answer that would
 * not parse threw an error with no `.retry` marker, which abandoned the gloss for
 * the entire sentence and fell through to the offline rule engine while several
 * working models sat untried — a silent quality loss on precisely the requests the
 * AI layer is there for.
 *
 * Run:  node glossParse.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CACHE = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-parse-test-'));
process.env.GLOSS_CACHE_DIR = CACHE;
process.env.GROQ_API_KEY = 'test-key-not-real';
process.env.GROQ_MODELS = 'first-model,second-model,third-model';
process.env.GROQ_TIMEOUT_MS = '400';
process.env.GROQ_BUDGET_MS = '2000';

const { translateToGloss, setVocabulary, parseModelJson } = await import('./gloss.js');

setVocabulary([
    { english: 'i', tier: 'ready', arabic: ['أنا'] },
    { english: 'go', tier: 'ready', arabic: ['يذهب'] },
    { english: 'tomorrow', tier: 'ready', arabic: ['غدا'] },
    { english: 'water', tier: 'ready', arabic: ['ماء'] },
    { english: 'want', tier: 'ready', arabic: ['يريد'] },
    { english: 'book', tier: 'ready', arabic: ['كتاب'] },
    { english: 'know', tier: 'ready', arabic: ['يعرف'] },
    { english: 'not', tier: 'ready', arabic: ['ليس'] },
]);

let failures = 0;
function check(label, ok, detail = '') {
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  — ${detail}` : ''}`);
}
function eq(label, actual, expected) {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    check(label, a === b, `got ${a}, want ${b}`);
}

// ── fetch stub ────────────────────────────────────────────────────────────────
let responder = null;
globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (String(url).endsWith('/models')) {
        return json200({
            data: [{ id: 'first-model' }, { id: 'second-model' }, { id: 'third-model' }],
        });
    }
    return responder(body, init);
};
function json200(obj) {
    return { ok: true, status: 200, headers: new Map(), json: async () => obj };
}
/** A completion carrying `text` verbatim — the point is that it is not clean JSON. */
function raw(text) {
    return json200({ choices: [{ message: { content: text } }] });
}
function reset() {
    fs.rmSync(CACHE, { recursive: true, force: true });
    fs.mkdirSync(CACHE, { recursive: true });
}

// ══ 1. The wrappings an answer actually arrives in ════════════════════════════
{
    eq('bare JSON, the normal case, parses',
        parseModelJson('{"gloss":["pizza","i","like"]}').gloss, ['pizza', 'i', 'like']);
    eq('a ```json fence is unwrapped',
        parseModelJson('```json\n{"gloss":["book"]}\n```').gloss, ['book']);
    eq('an unlabelled fence too',
        parseModelJson('```\n{"gloss":["water"]}\n```').gloss, ['water']);
    eq('a think block before the object is discarded',
        parseModelJson('<think>time goes first here</think>{"gloss":["tomorrow"]}').gloss,
        ['tomorrow']);
    eq('so is a closing tag with no opener, which is how streamed reasoning arrives',
        parseModelJson('reasoning text</think>\n{"gloss":["now"]}').gloss, ['now']);
    eq('prose either side of the object is stepped over',
        parseModelJson('Sure! {"gloss":["help"]} Hope that helps.').gloss, ['help']);
    eq('nested objects survive the outermost-brace fallback',
        parseModelJson('note: {"gloss":["car"],"alt":{"car":["drive"]}} done').alt.car,
        ['drive']);
    eq('and a fence wrapped around a think block, which is the worst realistic case',
        parseModelJson('<think>hmm</think>\n```json\n{"gloss":["go"]}\n```').gloss, ['go']);

    // A think block cut off by max_tokens has no closing tag, so everything after
    // the opener is the model still thinking out loud. Refusing it is the honest
    // outcome — it never answered — and section 2 shows what that refusal costs.
    for (const bad of [
        '',
        'no object here at all',
        '<think>still reasoning when the token budget ran ou',
        '```json\n[1,2,3',
        null,
        undefined,
    ]) {
        let threw = false;
        try { parseModelJson(bad); } catch { threw = true; }
        check(`no object in the answer is a failure, not a guess: ${JSON.stringify(bad)}`, threw);
    }
}

// ══ 2. A bad answer costs one model, not the sentence ════════════════════════
reset();
{
    const seen = [];
    responder = (body) => {
        seen.push(body.model);
        if (body.model === 'first-model') {
            return raw('Sure, in ASL you would sign: tomorrow i go');
        }
        return raw(JSON.stringify({ gloss: ['tomorrow', 'i', 'go'] }));
    };

    const r = await translateToGloss('i go tomorrow');
    eq('the sentence is still glossed by a model, not dropped to the rules',
        r.words, ['tomorrow', 'i', 'go']);
    check('and it is reported as a real answer rather than a fallback',
        r.source === 'groq', String(r.source));
    eq('the unreadable answer cost exactly one step down the list',
        seen, ['first-model', 'second-model']);
    check('the model credited is the one that answered',
        r.model === 'second-model', String(r.model));
}

// ══ 3. The failed model does not become the preferred one ════════════════════
// `stickyModel` means "this one answered usefully, ask it first next time". It is
// set after the parse rather than before it, so a model whose output could not be
// read cannot promote itself to the front of the rotation and charge every
// subsequent sentence an extra round trip.
reset();
{
    const seen = [];
    responder = (body) => {
        seen.push(body.model);
        return raw(JSON.stringify({ gloss: ['i', 'know', 'not'] }));
    };
    const r = await translateToGloss('i do not know');
    check('a later sentence starts from the model that worked',
        seen.length === 1 && seen[0] === 'second-model', JSON.stringify(seen));
    check('so it costs one request, not two', r.source === 'groq', String(r.source));
}

// ══ 4. Every model failing to be readable is a failed request ════════════════
// There is no floor under this any more. An answer nobody can parse is not an
// answer, and the rule engine that used to catch it produced English word order —
// which reads as a different sentence rather than as a slightly worse one. So the
// whole rotation is asked twice and then the request fails, and /api/text-to-sign
// turns that into a 503 the user can retry.
reset();
{
    const seen = [];
    responder = (body) => {
        seen.push(body.model);
        return raw('<think>I will explain instead of answering');
    };
    let thrown = null;
    try { await translateToGloss('i want water'); }
    catch (e) { thrown = e; }
    check('every model is asked, twice over, before giving up',
        seen.length === 6, JSON.stringify(seen));
    eq('and each of the three is one of them',
        [...new Set(seen)].sort(), ['first-model', 'second-model', 'third-model']);
    check('the sentence is not signed in some other order instead',
        !!thrown && thrown.glossFailed === true, String(thrown && thrown.message));
    check('and the failure carries what the last few attempts said',
        !!thrown && thrown.attempts.length > 0 && /unparseable/.test(thrown.attempts.join(' ')),
        JSON.stringify(thrown && thrown.attempts));
}

// ══ 5. A readable answer with nothing in it is not a readable answer ═════════
// `{}` parses. It is still not a gloss, and the rotation has to treat it the same
// way — this is separate from the parse because a model can hold the format and
// still say nothing.
reset();
{
    const seen = [];
    responder = (body) => {
        seen.push(body.model);
        if (body.model === 'first-model') return raw('{}');
        if (body.model === 'second-model') return raw('{"gloss":[]}');
        return raw(JSON.stringify({ gloss: ['book', 'i', 'want'] }));
    };
    const r = await translateToGloss('i want a book');
    // Sorted, because the rotation starts from whatever last answered — section 3
    // left `second-model` sticky — and which one is asked first is not the point
    // here. That each is asked exactly once, and that a parseable non-answer does
    // not end the search, is.
    eq('an empty object and an empty gloss both step down the list',
        seen.slice().sort(), ['first-model', 'second-model', 'third-model']);
    eq('and the sentence is glossed by the one that answered properly',
        r.words, ['book', 'i', 'want']);
}

fs.rmSync(CACHE, { recursive: true, force: true });
console.log('');
console.log(failures === 0 ? 'ALL GLOSS PARSE CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
