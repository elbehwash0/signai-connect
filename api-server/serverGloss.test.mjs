/**
 * End-to-end checks for the gloss layer inside the real server.
 *
 * Run:  node serverGloss.test.mjs
 *
 * This boots server.js as a child process with two stand-ins: a stub Groq that
 * speaks the OpenAI chat-completions shape, and fakeAnimatorDaemon.mjs in place
 * of the Python animator. Everything in between — the handler, the cache identity,
 * the dedup map, the queue, the NDJSON write, the skip merge, the landmarks file —
 * is the real code. Nothing here touches the network or the real animation cache.
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'signai-server-'));
const ANIM_DIR = path.join(TMP, 'animations');
const DAEMON_LOG = path.join(TMP, 'daemon-requests.jsonl');
// Words the stub animator can suddenly render. Empty until section 14 puts one in
// it, so every earlier section sees the world it was written against.
const HEAL_FILE = path.join(TMP, 'healed-words.txt');
const FAKE_KEY = 'gsk_stub_key_never_real_0000000000';

let pass = 0;
const failures = [];
function check(name, cond, detail) {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function group(name) { console.log(`\n${name}`); }

// ── What the exported vocabulary happens to be today ─────────────────────────
// The server loads the real renderable-words.json, so three of the checks below
// are about counts and tiers that come from it. They used to be written as
// literals (2001 / 2002 / `store` at tier fetch) and every regeneration of the
// export broke this suite for a reason that had nothing to do with the server:
// each word the background acquirer lands adds a row and can move one from
// `fetch` to `ready`. Read here instead, before the server is spawned, so the
// assertions say "one more than the file" rather than a number that expires.
const EXPORT = JSON.parse(
    fs.readFileSync(path.join(HERE, 'renderable-words.json'), 'utf8'));
const EXPORT_TOTAL = (EXPORT.words || []).length;
// The word section 9 has the daemon disagree with the file about. It must be at
// tier `fetch` in the export for there to be a retier at all, and it must be one
// no other section sends through the animator — those are configured as NO_DATA
// or fail markers and would collide.
const RESERVED = new Set(['zero', 'table', 'water', 'i', 'like', 'want', 'my',
                          'thing', 'gizmoish', 'zorbulate', 'quibblesnort',
                          'flumdiddle', '__boom__',
                          // Section 14's words. `stay` in particular is at tier
                          // `fetch`, so without this it could be chosen as the
                          // retier word and section 9 would move it to `ready`
                          // mid-run — which is exactly the condition section 14's
                          // last part asserts the absence of.
                          'cabbage', 'camel', 'candle', 'stay', 'curtain']);
const RETIER_WORD = ((EXPORT.words || []).find(
    w => w.tier === 'fetch' && !RESERVED.has(w.english)) || {}).english;
if (!RETIER_WORD) {
    console.log('  ABORT  no word at tier fetch in renderable-words.json — '
        + 'section 9 has nothing to reconcile');
    process.exit(1);
}

// ── Stub Groq ────────────────────────────────────────────────────────────────
// `answer` is what the next gloss call returns; `paraphrase` answers the
// unknown-word repair call. Requests are counted so a cache hit can be proven by
// the absence of one.
let answer = { gloss: [], alt: {} };
let paraphrase = {};
let glossCalls = 0;
let paraCalls = 0;
let lastPrompt = '';
/**
 * One entry per gloss call: the system messages it carried and the user message.
 *
 * Section 13 needs the system side, and it needs the *count* of system messages
 * rather than just the last one — "only the selected representation is generated"
 * is a claim about what was sent, and a request carrying both prompts, or one
 * prompt asking for both word orders, would look identical in the response.
 */
let glossRequests = [];
/**
 * Milliseconds to sit on a gloss call before answering. Section 11 turns this up to
 * prove the request genuinely waits for the model rather than answering around it;
 * every other section leaves it at zero and answers on a microtask.
 */
let glossDelayMs = 0;

const groq = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
        if (req.url.endsWith('/models')) {
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ data: [{ id: 'stub-fast' }, { id: 'stub-slow' }] }));
        }
        let content = '{}';
        let isGloss = false;
        try {
            const parsed = JSON.parse(body);
            const user = (parsed.messages || []).filter(m => m.role === 'user').pop();
            lastPrompt = (user && user.content) || '';
            if (lastPrompt.startsWith('Words: ')) { paraCalls++; content = JSON.stringify(paraphrase); }
            else {
                glossCalls++; isGloss = true; content = JSON.stringify(answer);
                glossRequests.push({
                    systems: (parsed.messages || []).filter(m => m.role === 'system')
                        .map(m => String(m.content || '')),
                    user: lastPrompt,
                });
            }
        } catch { /* fall through with {} */ }
        const send = () => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ choices: [{ message: { content } }] }));
        };
        // Only the gloss call is ever slowed. Delaying /models would push the delay
        // into startup for every section, and delaying the paraphrase repair call
        // would slow section 4 for nothing.
        if (isGloss && glossDelayMs > 0) setTimeout(send, glossDelayMs);
        else send();
    });
});
await new Promise(r => groq.listen(0, '127.0.0.1', r));
const GROQ_URL = `http://127.0.0.1:${groq.address().port}/v1`;

// ── Boot the real server ─────────────────────────────────────────────────────
// SIGNAI_PYTHON + SIGNAI_ANIMATOR_SCRIPT together turn the animator spawn into
// `node fakeAnimatorDaemon.mjs --daemon`. No shell, no wrapper script, so this
// runs the same on Windows as it does here.
const PORT = 3000 + Math.floor(Math.random() * 1500);
const server = spawn(process.execPath, [path.join(HERE, 'server.js')], {
    cwd: HERE,
    env: {
        ...process.env,
        PORT: String(PORT),
        SIGNAI_PYTHON: process.execPath,
        SIGNAI_ANIMATOR_SCRIPT: path.join(HERE, 'fakeAnimatorDaemon.mjs'),
        SIGNAI_ANIMATIONS_DIR: ANIM_DIR,
        GROQ_API_KEY: FAKE_KEY,
        GROQ_BASE_URL: GROQ_URL,
        GROQ_MODELS: 'stub-fast,stub-slow',
        GROQ_TIMEOUT_MS: '3000',
        GROQ_BUDGET_MS: '6000',
        GLOSS_CACHE_DIR: path.join(TMP, 'gloss-cache'),
        // Load-bearing, not tidiness. The plan pointer answers a repeated
        // sentence without a gloss call at all, so a pointer left behind by an
        // earlier run — or by the dev server — would make section 2 pass for the
        // wrong reason and section 3 fail outright.
        SIGNAI_PLAN_CACHE_DIR: path.join(TMP, 'plan-cache'),
        FAKE_DAEMON_LOG: DAEMON_LOG,
        // Real vocabulary words the stub animator refuses, and a marker that makes
        // a request fail outright. See fakeAnimatorDaemon.mjs. "table" is a second
        // NO_DATA word used only by section 12 — it must be a word the gloss layer
        // knows, or it never reaches the animator and there is no render-time skip
        // to test; and it must be one no other section says, because the acquire
        // re-ask throttle keys on the word for the whole run and a shared word
        // would make section 12's assertions timing races.
        FAKE_DAEMON_NO_DATA: 'zero,table,cabbage,stay',
        // Section 14's three render-time verdicts. `camel` has a file that extracts
        // to nothing, `candle` ran out of extraction budget on this request — the two
        // reasons the server must stop calling `no_data`. Both are real vocabulary
        // words at tier `ready` in the export, which is what makes them reachable:
        // the gloss layer would drop an invented word long before the animator saw
        // it, and a `fetch`-tier word is not one the re-check acts on.
        FAKE_DAEMON_DEAD_CLIP: 'camel,curtain',
        FAKE_DAEMON_BUDGET: 'candle',
        // Where a word goes to become available between two renders. Written by
        // section 14, re-read by the stub on every render.
        FAKE_DAEMON_HEAL_FILE: HEAL_FILE,
        // The window in which a repeated request for the same word is absorbed by
        // enqueueAcquire rather than rewritten to the daemon. Small enough that
        // section 12 can sleep past it and observe the re-offer, large enough that
        // its immediate cache hit is still inside it.
        SIGNAI_ACQUIRE_REASK_MS: '500',
        FAKE_DAEMON_FAIL: '__boom__',
        // A word the stub's background worker "finds" a clip for, so the
        // unsolicited acquired event has something to carry. See section 8.
        FAKE_DAEMON_ACQUIRES: 'zorbulate',
        // The vocabulary the stub claims to have on disk. RETIER_WORD is exported
        // as tier `fetch`, so declaring it ready here sets up exactly the drift
        // section 9 is about; "flumdiddle" is in no export at all.
        FAKE_DAEMON_VOCAB: `${RETIER_WORD}:ready,flumdiddle:ready`,
        // On for every request in this file, not just section 10. The reader has to
        // absorb a progress line without mistaking it for an animation result — if
        // it ever did, the queue would shift under a live task and sections 1-9
        // would fail wholesale, which is the regression worth catching loudly.
        FAKE_DAEMON_PROGRESS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
});
const serverLog = [];
server.stdout.on('data', d => serverLog.push(String(d)));
server.stderr.on('data', d => serverLog.push(String(d)));

const BASE = `http://127.0.0.1:${PORT}`;
async function waitForServer() {
    for (let i = 0; i < 100; i++) {
        try {
            const r = await fetch(`${BASE}/api/health`);
            if (r.ok) return true;
        } catch { /* not up yet */ }
        await new Promise(r => setTimeout(r, 100));
    }
    return false;
}
function shutdown() { try { server.kill('SIGKILL'); } catch { /* gone */ } groq.close(); }

// The daemon-vs-file reconcile runs once, when the daemon reports ready, and it
// re-seeds the gloss vocabulary — which retires cached glosses. Waiting for it here
// keeps that out of the middle of the cache assertions in sections 2 and 3.
async function waitForReconcile() {
    for (let i = 0; i < 60; i++) {
        try {
            const r = await (await fetch(`${BASE}/api/vocab-status`)).json();
            if (r && r.corrected && r.corrected.at) return r;
        } catch { /* daemon not up yet */ }
        await new Promise(r => setTimeout(r, 50));
    }
    return null;
}

async function post(sentence, opts = {}) {
    const r = await fetch(`${BASE}/api/text-to-sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sentence, ...opts }),
    });
    return { status: r.status, body: await r.json() };
}
async function progressOf(id, since = 0) {
    const r = await fetch(
        `${BASE}/api/translate-progress?id=${encodeURIComponent(id)}&since=${since}`
    );
    return { status: r.status, headers: r.headers, body: await r.json() };
}
function daemonRequests() {
    if (!fs.existsSync(DAEMON_LOG)) return [];
    return fs.readFileSync(DAEMON_LOG, 'utf8').trim().split('\n')
        .filter(Boolean).map(l => JSON.parse(l))
        .filter(r => !r.command);
}
function daemonCommands(name) {
    if (!fs.existsSync(DAEMON_LOG)) return [];
    return fs.readFileSync(DAEMON_LOG, 'utf8').trim().split('\n')
        .filter(Boolean).map(l => JSON.parse(l))
        .filter(r => r.command && (!name || r.command === name));
}
// The identity a sentence gets when the gloss did not rewrite it, recomputed
// here rather than imported so the format stays independently pinned. Only the
// version number comes from the source — see the same note in glossPlan.test.mjs.
const { ANIMATION_CACHE_VERSION } = await import('./cacheKeys.js');
function legacyHash(sentence, literal) {
    return 'anim_' + crypto.createHash('md5')
        .update(`v${ANIMATION_CACHE_VERSION}:${literal ? 'lit:' : ''}${sentence}`).digest('hex');
}
// Pointer files are named after what the user typed, so counting them is how
// "did this request leave a pointer behind" gets answered without reaching into
// the server's memory.
function pointerFiles() {
    try {
        return fs.readdirSync(path.join(TMP, 'plan-cache')).filter(n => n.endsWith('.json'));
    } catch {
        return [];
    }
}
// An animation is located by the directory that appeared, not by an id read off
// the response, because a landmarks-mode response does not carry one. The payload
// *is* the file — frames and all — so there is nothing a client could do with the
// directory name, and the cache-hit path (readCachedResponse, landmarksMode branch)
// returns that file verbatim. That verbatim replay is what makes section 11's
// "the provisional flag was not cached with them" worth checking at all, so it is
// the property to preserve rather than paper over with an extra field.
function animDirs() {
    try {
        return fs.readdirSync(ANIM_DIR).filter(d => d.startsWith('anim_'));
    } catch {
        return [];
    }
}
/**
 * Which grammar a system prompt is asking for, read off the prompt itself.
 *
 * Deliberately not imported from gloss.js — same reasoning as `legacyHash` above.
 * Matching on the rules the two modes cannot share means a prompt that was edited
 * into agreeing with the other mode is caught here, where importing the constant
 * would compare it against itself and pass.
 */
function promptModeOf(text) {
    const english = /Keep natural English word order/.test(text);
    const asl = /Time first/.test(text) && /Question words go last/.test(text);
    if (english && !asl) return 'english';
    if (asl && !english) return 'asl';
    return 'unknown';
}

try {
    if (!await waitForServer()) {
        console.log(serverLog.join(''));
        throw new Error('server never became healthy');
    }
    const reconciled = await waitForReconcile();

    // ── 1. A sentence is rewritten and sent as an ordered gloss list ─────────
    group('1. a sentence reaches the animator as signs, not as text');
    answer = { gloss: ['tomorrow', 'you', 'go', 'store'], alt: {} };
    const a = await post('Are you going to the store tomorrow?', { mode: 'landmarks' });
    let sent = daemonRequests();

    check('the request succeeded', a.status === 200 && a.body.status === 'ok',
        JSON.stringify(a.body).slice(0, 200));
    check('the animator was asked exactly once', sent.length === 1, `${sent.length}`);
    check('it received a word list', Array.isArray(sent[0] && sent[0].words));
    check('in ASL order', sent[0] && sent[0].words.join(' ') === 'tomorrow you go store',
        sent[0] && JSON.stringify(sent[0].words));
    check('with no sentence field to take precedence over it',
        sent[0] && sent[0].sentence === undefined);
    check('and literal set, so it does not re-drop the stop words',
        sent[0] && sent[0].literal === true);
    check('Arabic captions came from our own dictionary, not from the model',
        sent[0] && sent[0].arabic_words[0] === 'غداً', sent[0] && JSON.stringify(sent[0].arabic_words));
    check('the response carries the signs in gloss order',
        a.body.words.join(' ') === 'tomorrow you go store', JSON.stringify(a.body.words));
    check('frames were returned', Array.isArray(a.body.frames) && a.body.frames.length === 12,
        `${a.body.frames && a.body.frames.length}`);
    check('the model was called once', glossCalls === 1, `${glossCalls}`);
    check('the vocabulary was not pasted into the prompt', lastPrompt.length < 1600,
        `${lastPrompt.length} chars`);

    // The receipt. Without it a Groq answer, a remembered Groq answer and the
    // offline rule engine all come back looking exactly alike, which is why "the
    // translation takes almost no time, so I don't think it uses the AI" was not a
    // question this API could answer.
    check('the response says the model answered it, and which model',
        a.body.gloss && a.body.gloss.source === 'groq' && a.body.gloss.model === 'stub-fast',
        JSON.stringify(a.body.gloss));
    check('with the time it cost, so an instant reply is distinguishable from a fast one',
        a.body.gloss && typeof a.body.gloss.latencyMs === 'number' &&
        a.body.gloss.cached === false && a.body.gloss.rewritten === true,
        JSON.stringify(a.body.gloss));

    const dirs = fs.readdirSync(ANIM_DIR).filter(d => d.startsWith('anim_'));
    check('exactly one animation was cached', dirs.length === 1, dirs.join(','));
    check('its identity is not the raw sentence',
        !dirs.includes(legacyHash('Are you going to the store tomorrow?', false)));
    check('landmarks.json was written', dirs.length === 1 &&
        fs.existsSync(path.join(ANIM_DIR, dirs[0], 'landmarks.json')));
    // The receipt describes one request, so it must never be written down. The
    // cached file is returned verbatim on every later hit, and a `gloss` field baked
    // into it would go on crediting a model that answered once, months ago — the
    // same trap `provisional` fell into.
    const firstOnDisk = JSON.parse(
        fs.readFileSync(path.join(ANIM_DIR, dirs[0], 'landmarks.json'), 'utf-8'));
    check('but the receipt was not written into it',
        firstOnDisk.gloss === undefined && firstOnDisk.provisional === undefined,
        JSON.stringify(Object.keys(firstOnDisk)));

    // ── 2. The same sentence twice costs nothing ─────────────────────────────
    group('2. repeats are free');
    const before = { gloss: glossCalls, sent: sent.length };
    const again = await post('Are you going to the store tomorrow?', { mode: 'landmarks' });
    check('served from cache with the same signs',
        again.body.words.join(' ') === 'tomorrow you go store');
    check('the animator was not asked again', daemonRequests().length === before.sent);
    check('the model was not asked again', glossCalls === before.gloss, `${glossCalls}`);
    // The instant answer names itself instead of looking like a gloss that ran and
    // found nothing to do. `plan-cache` is the pointer path: this exact wording had
    // already been glossed *and* rendered, so neither step ran.
    check('and the repeat says so rather than crediting the model again',
        again.body.gloss && again.body.gloss.source === 'plan-cache' &&
        again.body.gloss.model === null && again.body.gloss.cached === true,
        JSON.stringify(again.body.gloss));

    // The pointer is what makes the line above true. Without it the cache check
    // happened *after* the gloss, so a repeat still paid for a model round trip
    // to arrive at frames that were already on disk.
    check('a pointer was written for the typed sentence', pointerFiles().length >= 1,
        `${pointerFiles().length} pointer files`);
    const pointerCount = pointerFiles().length;

    // The user's own examples of what should share an entry: the same words typed
    // with different case, spacing and punctuation. These fold to one pointer key,
    // so the second one costs neither a gloss nor a new pointer.
    const variant = await post('  are  you   going to the STORE tomorrow!!  ', { mode: 'landmarks' });
    check('a case and punctuation variant is the same sentence',
        variant.status === 200 && variant.body.words.join(' ') === 'tomorrow you go store',
        JSON.stringify(variant.body).slice(0, 200));
    check('and it too skipped the model', glossCalls === before.gloss, `${glossCalls}`);
    check('and the animator', daemonRequests().length === before.sent);
    check('sharing the pointer rather than adding one',
        pointerFiles().length === pointerCount, `${pointerFiles().length} vs ${pointerCount}`);

    const statusBody = await (await fetch(`${BASE}/api/status`)).json();
    check('/api/status reports the animation cache version',
        statusBody.cache && statusBody.cache.version === ANIMATION_CACHE_VERSION,
        JSON.stringify(statusBody.cache));
    check('and enough pointer stats to answer "is the cache working"',
        statusBody.cache && statusBody.cache.plan && statusBody.cache.plan.hits >= 2,
        JSON.stringify(statusBody.cache && statusBody.cache.plan));

    // ── 3. Two phrasings that sign the same share one animation ──────────────
    group('3. a different phrasing with the same signs reuses the animation');
    answer = { gloss: ['tomorrow', 'you', 'go', 'store'], alt: {} };
    // The rephrasing carries no meaning-critical word on purpose. This case pins
    // frame reuse, and a stub gloss that silently drops one — the earlier wording
    // here was "tomorrow *will* you be going" — now legitimately gets it restored
    // locally, which changes the signs and so changes the plan key. That is the
    // restore working; asking this check to tolerate it would blunt both.
    const rephrased = await post('tomorrow are you heading over to the store', { mode: 'landmarks' });
    check('the model was consulted for the new wording', glossCalls === before.gloss + 1,
        `${glossCalls}`);
    check('but the animator was not', daemonRequests().length === before.sent);
    check('and the answer is the same animation',
        rephrased.body.words.join(' ') === 'tomorrow you go store' &&
        rephrased.body.frames.length === 12);
    check('no second cache directory was created',
        fs.readdirSync(ANIM_DIR).filter(d => d.startsWith('anim_')).length === 1);
    // The distinction the receipt buys: this answered as fast as the cache hit above
    // did, but for a different reason — the model *was* asked, and only the frames
    // were reused. Reported as `groq`, not as a cache hit.
    check('a reused animation does not hide that the model was consulted',
        rephrased.body.gloss && rephrased.body.gloss.source === 'groq' &&
        rephrased.body.gloss.model === 'stub-fast',
        JSON.stringify(rephrased.body.gloss));

    // ── 4. Words with no sign are reported from both sides ───────────────────
    group('4. both kinds of unsignable word reach the caller');
    // Two different failures that both have to reach the caption line: the gloss
    // layer cannot sign "gizmoish" at all (not in the vocabulary, and the
    // paraphrase call offers nothing usable), while "zero" is a real vocabulary
    // word the animator itself has no clip for.
    answer = { gloss: ['i', 'like', 'gizmoish', 'zero'], alt: {} };
    paraphrase = { gizmoish: ['flibberty'] };
    const partial = await post('i like my gizmoish zero thing', { mode: 'landmarks' });
    const reported = (partial.body.skipped || []).map(s => s.word).sort();

    check('the paraphrase repair was attempted', paraCalls === 1, `${paraCalls}`);
    check('a word we cannot sign at all is reported',
        reported.includes('gizmoish'), JSON.stringify(partial.body.skipped));
    check('so is a word the animator has no clip for',
        reported.includes('zero'), JSON.stringify(partial.body.skipped));
    check('each keeps its own reason through the merge',
        (partial.body.skipped.find(s => s.word === 'gizmoish') || {}).reason === 'no_sign' &&
        (partial.body.skipped.find(s => s.word === 'zero') || {}).reason === 'no_data',
        JSON.stringify(partial.body.skipped));
    check('the signable part still animates', partial.body.words.join(' ') === 'i like',
        JSON.stringify(partial.body.words));
    check('the word with no sign at all never reached the animator',
        !daemonRequests().pop().words.includes('gizmoish'));
    check('the word the animator might have had was still offered to it',
        daemonRequests().pop().words.includes('zero'));

    // The "not signed" notice in the UI is built from word_mappings, not from
    // skipped, so a word the gloss layer dropped has to appear there too or the
    // notice quietly stops mentioning it.
    const unsigned = (partial.body.word_mappings || [])
        .filter(m => !m.english && m.status !== 'stop').map(m => m.input).sort();
    check('the UI notice can still name both dropped words',
        unsigned.join(',') === 'gizmoish,zero', JSON.stringify(partial.body.word_mappings));
    check('the grammar words the gloss dropped are not in the notice',
        !unsigned.includes('my') && !unsigned.includes('thing'), unsigned.join(','));

    const cachedFile = fs.readdirSync(ANIM_DIR).filter(d => d.startsWith('anim_'))
        .map(d => path.join(ANIM_DIR, d, 'landmarks.json'))
        .find(p => fs.existsSync(p) && JSON.parse(fs.readFileSync(p, 'utf8')).words.join(' ') === 'i like');
    const onDisk = JSON.parse(fs.readFileSync(cachedFile, 'utf8'));
    check('the cached copy reports both dropped words too',
        onDisk.skipped.map(s => s.word).sort().join(',') === 'gizmoish,zero',
        JSON.stringify(onDisk.skipped));

    // ── 5. A dictionary lookup keeps the identity it always had ──────────────
    group('5. dictionary lookups still hit the caches already on disk');
    const lookup = await post('water', { literal: true });
    const lookupSent = daemonRequests().pop();
    check('no model call was needed', glossCalls === before.gloss + 2, `${glossCalls}`);
    check('the animator got plain text', lookupSent.sentence === 'water');
    check('with no word list', lookupSent.words === undefined);
    check('literal was preserved', lookupSent.literal === true);
    check('and the session id is exactly what a pre-gloss build produced',
        lookup.body.sessionId === legacyHash('water', true),
        `${lookup.body.sessionId} vs ${legacyHash('water', true)}`);
    check('sprite mode answered with a manifest-derived payload',
        lookup.body.totalFrames === 3 && lookup.body.frameWidth === 400,
        JSON.stringify(lookup.body).slice(0, 160));

    // ── 6. Nothing leaks the key ─────────────────────────────────────────────
    group('6. status reports the layer without exposing the key');
    const status = await (await fetch(`${BASE}/api/status`)).json();
    check('the gloss layer is reported enabled', status.gloss && status.gloss.enabled === true,
        JSON.stringify(status.gloss));
    check('it lists the models it discovered',
        Array.isArray(status.gloss.models) && status.gloss.models.includes('stub-fast'),
        JSON.stringify(status.gloss.models));
    // The failure this exists to make visible: MODEL_PREFERENCE is matched as a
    // substring, so an id Groq renames stops matching silently, the ranked tail
    // becomes the whole list, and every sentence is glossed by a model nobody
    // chose. Zero here is that condition — and it is the state the account was
    // actually in, which is how an agentic compound endpoint ended up doing the
    // translating and scrambling the word order.
    check('it says how many of the models it asked for actually exist',
        status.gloss.preferredMatched === 2, `${status.gloss.preferredMatched}`);
    check('and names the ones it asked for, so a rename is visible rather than silent',
        Array.isArray(status.gloss.wanted) &&
        status.gloss.wanted.join(',') === 'stub-fast,stub-slow',
        JSON.stringify(status.gloss.wanted));
    check('and counts the glosses per model, so "which one answered" has an answer',
        status.gloss.calls && status.gloss.calls.byModel &&
        status.gloss.calls.byModel['stub-fast'] >= 1,
        JSON.stringify(status.gloss.calls && status.gloss.calls.byModel));
    check('it reports how many words it can validate against',
        // Everything the export has, plus the one word the daemon had that it did
        // not. Derived rather than written down: the export grows.
        status.gloss.vocabulary === EXPORT_TOTAL + 1,
        `${status.gloss.vocabulary} vs ${EXPORT_TOTAL + 1}`);
    check('the key appears nowhere in the status payload',
        !JSON.stringify(status).includes(FAKE_KEY));
    check('nor anywhere in the server log', !serverLog.join('').includes(FAKE_KEY));

    // ── 7. An animator failure is still an error, not a hang ────────────────
    group('7. a failing animation fails fast');
    // A literal lookup of a token nothing can sign: the gloss layer produces no
    // words, so the raw sentence goes down unchanged — which is also the guard
    // against sending the animator an empty word list. The stub is configured to
    // fail on this marker.
    const failed = await post('__boom__', { literal: true, mode: 'landmarks' });
    check('the caller gets an error', failed.status >= 400, `${failed.status} ${JSON.stringify(failed.body).slice(0, 120)}`);
    const retry = await post('__boom__', { literal: true, mode: 'landmarks' });
    check('and a retry is not blocked by a stale in-flight entry',
        retry.status >= 400 && retry.status < 600, `${retry.status}`);
    check('the failure was not cached',
        !fs.existsSync(path.join(ANIM_DIR, legacyHash('__boom__', true), 'landmarks.json')));

    // ── 8. Unsignable words are handed to the background clip hunter ─────────
    group('8. a word nothing can sign is looked for in the background');
    // "zorbulate" is in no vocabulary and the paraphrase call offers nothing, so
    // the gloss layer drops it — which means the animator never hears about it and
    // nothing would ever go looking unless this side asks.
    answer = { gloss: ['i', 'want', 'zorbulate'], alt: {} };
    paraphrase = {};
    const hunted = await post('i want to zorbulate', { mode: 'landmarks' });

    check('the sentence still animates the part that can be signed',
        hunted.body.words.join(' ') === 'i want', JSON.stringify(hunted.body.words));
    check('and still reports the word as unsignable',
        (hunted.body.skipped || []).some(s => s.word === 'zorbulate'),
        JSON.stringify(hunted.body.skipped));

    const asks = daemonCommands('acquire');
    check('the word was submitted for acquisition',
        asks.some(a => (a.words || []).includes('zorbulate')), JSON.stringify(asks));
    check('nothing signable was submitted with it',
        asks.every(a => !(a.words || []).includes('i') && !(a.words || []).includes('want')),
        JSON.stringify(asks));

    const acq = await (await fetch(`${BASE}/api/acquire-status`)).json();
    check('the queue is reportable', acq.status === 'ok' && acq.command === 'acquire-status',
        JSON.stringify(acq).slice(0, 160));

    // The stub answers with an `acquired` event 40 ms after the submission — a
    // message nobody asked for. Before command replies were matched by name, that
    // event was delivered to whatever waiter happened to be first in the queue and
    // the word was never learned.
    let learned = null;
    for (let i = 0; i < 40 && !learned; i++) {
        await new Promise(r => setTimeout(r, 25));
        const avail = await (await fetch(`${BASE}/api/available-words`)).json();
        learned = (avail.entries || []).find(w => w.english === 'zorbulate') || null;
    }
    check('the acquired clip entered the vocabulary', learned !== null);
    check('as a word that plays instantly', learned && learned.tier === 'ready',
        JSON.stringify(learned));
    check('and the counts moved with it', learned !== null &&
        (await (await fetch(`${BASE}/api/available-words`)).json()).counts.total
            === EXPORT_TOTAL + 2,
        JSON.stringify(learned));

    const vocabStatus = await (await fetch(`${BASE}/api/vocab-status`)).json();
    check('a vocab request still gets the vocab reply, not the stray event',
        vocabStatus.daemon === 'ok', JSON.stringify(vocabStatus).slice(0, 200));

    // ── 9. The exported list is corrected from the daemon at startup ─────────
    group('9. a word that is downloaded is not still advertised as needing a fetch');
    // The 56-word case: renderable-words.json is a snapshot, and words whose
    // landmarks were extracted after it was written stay marked `fetch` in it
    // forever — sorted below the ready words and badged as a download that is not
    // going to happen. Measured against the current data: 56 words, all of them
    // with .npy files already in data/processed/landmarks.
    check('the reconcile ran and was recorded', reconciled !== null &&
        reconciled.corrected && typeof reconciled.corrected.at === 'string',
        JSON.stringify(reconciled && reconciled.corrected));
    check('a word the file called fetch and the daemon calls ready was retiered',
        reconciled.corrected.retiered >= 1 &&
        reconciled.corrected.examples.some(e => e.startsWith(`${RETIER_WORD}: fetch`)),
        JSON.stringify(reconciled.corrected));
    check('a word only the daemon had was added',
        reconciled.corrected.added === 1, JSON.stringify(reconciled.corrected));
    check('the file is reported stale, with the command that fixes it',
        reconciled.stale === true && /export_renderable/.test(reconciled.hint || ''),
        JSON.stringify(reconciled.hint));

    const avail = await (await fetch(`${BASE}/api/available-words`)).json();
    const store = (avail.entries || []).find(w => w.english === RETIER_WORD);
    check('and the correction is what the API now serves',
        store && store.tier === 'ready', JSON.stringify(store));
    check('the added word is servable too',
        (avail.entries || []).some(w => w.english === 'flumdiddle'));

    // The daemon named two words; the file has two thousand. Trusting the daemon on
    // membership in both directions would have deleted almost the whole vocabulary.
    check('nothing was deleted for being absent from the daemon',
        avail.counts.total >= EXPORT_TOTAL, `${avail.counts.total}`);
    check('and those words are reported rather than silently dropped',
        Array.isArray(reconciled.missingFromDaemon) && reconciled.missingFromDaemon.length > 0,
        `${reconciled.missingFromDaemon && reconciled.missingFromDaemon.length}`);

    // ── 10. The request narrates itself ──────────────────────────────────────
    group('10. a translation reports its stages without quoting the user');
    // The handler answers once, somewhere between 40ms and half a minute later.
    // Everything below is about what the pill above the input box can say in the
    // meantime — and, just as much, about what it can never say.
    answer = { gloss: ['you', 'like', 'water'], alt: {} };
    paraphrase = {};
    const watched = 'p10watch';
    const typed = 'quixotic flibbertigibbet do you like cold water';
    const narrated = await post(typed, { mode: 'landmarks', progressId: watched });
    check('a request carrying a progress id still answers normally',
        narrated.status === 200 && narrated.body.words.join(' ') === 'you like water',
        JSON.stringify(narrated.body).slice(0, 200));

    const seen = await progressOf(watched);
    const stages = (seen.body.steps || []).map(s => s.stage);
    check('its record is readable', seen.body.known === true,
        JSON.stringify(seen.body).slice(0, 200));
    check('and served no-store, because the answer changes between polls',
        seen.headers.get('cache-control') === 'no-store', seen.headers.get('cache-control'));
    check('every stage a cold request passes through was recorded',
        ['folding', 'checking', 'understanding', 'planning', 'queued', 'rendering', 'done']
            .every(s => stages.includes(s)), stages.join(' '));
    check('in the order they happened',
        stages.indexOf('understanding') < stages.indexOf('planning') &&
        stages.indexOf('planning') < stages.indexOf('rendering') &&
        stages.indexOf('rendering') < stages.indexOf('done'), stages.join(' '));
    check('and the record closed as successful',
        seen.body.done === true && seen.body.ok === true && seen.body.stage === 'done',
        JSON.stringify(seen.body).slice(0, 200));

    const renderStep = (seen.body.steps || []).filter(s => s.stage === 'rendering').pop();
    check('the animator reported its own per-word position through the daemon',
        renderStep && renderStep.index === 3 && renderStep.total === 3,
        JSON.stringify(renderStep));
    check('and three progress lines are one step, not three',
        stages.filter(s => s === 'rendering').length === 1, stages.join(' '));

    // The point of the whole design. This sentence is still in the input box a few
    // pixels below the pill, and there is no auth in front of the read endpoint.
    const narration = JSON.stringify(seen.body);
    check('no part of what was typed appears anywhere in the progress payload',
        !/quixotic|flibbertigibbet|water|cold|like/i.test(narration), narration.slice(0, 300));
    check('nor the animation id, which names a directory on disk',
        !narration.includes('anim_'), narration.slice(0, 300));
    check('and the progress id itself never reached the animator',
        !daemonRequests().some(r => JSON.stringify(r).includes(watched)));

    // The fast path is what the user sees most often, and it is the one where a
    // pill stuck on the opening stage until the answer lands would look broken.
    const repeat = await post(typed, { mode: 'landmarks', progressId: 'p10repeat' });
    const repeatStages = ((await progressOf('p10repeat')).body.steps || []).map(s => s.stage);
    check('a repeat still answers', repeat.status === 200, `${repeat.status}`);
    check('and reports the cache hit rather than narrating a build that never ran',
        repeatStages.includes('cached') && !repeatStages.includes('rendering'),
        repeatStages.join(' '));
    check('ending settled, so the client stops polling instead of watching a dead id',
        repeatStages[repeatStages.length - 1] === 'done', repeatStages.join(' '));

    const badId = await progressOf('not a valid id');
    check('an unusable id is refused outright', badId.status === 400, `${badId.status}`);
    const unbegun = await progressOf('neverbegun');
    check('an id nobody has begun is a normal answer, not a 404 in the console',
        unbegun.status === 200 && unbegun.body.known === false,
        `${unbegun.status} ${JSON.stringify(unbegun.body)}`);

    const resumed = await progressOf(watched, seen.body.seq);
    check('polling from the high-water mark returns nothing to replay',
        resumed.body.known === true && resumed.body.steps.length === 0,
        JSON.stringify(resumed.body.steps));

    const silent = await post('you like water going to the store', { mode: 'landmarks' });
    check('a client that sends no id at all is unaffected', silent.status === 200,
        JSON.stringify(silent.body).slice(0, 160));

    // ── 11. A slow gloss is waited for, not gone around ──────────────────────
    group('11. a slow gloss is waited for, and one sentence has one word order');
    // This section used to check the opposite. Past a 700ms window the request went
    // ahead without the gloss, signed the words as typed, and left the model's answer
    // to land in cache for the next play — so the *first* play of any new sentence was
    // English word order and the *second* was ASL. A real round trip is 700ms at best
    // and 2.4-5.0s typically, so that was nearly every sentence, and "the same phrase
    // translates differently when I try it again" was the reported symptom.
    //
    // The trade is now the other way: the request waits. What is checked here is that
    // it waits, that the first play is already correct, and that the sentence gets one
    // word order rather than two.
    glossDelayMs = 900;   // slow, but well inside the 3000ms attempt timeout
    answer = { gloss: ['store', 'you', 'go', 'tomorrow', 'quibblesnort'], alt: {} };
    paraphrase = {};
    const GLOSSED = 'store you go tomorrow';
    // "quibblesnort" is in no vocabulary and the paraphrase stub offers nothing for
    // it, so the *gloss* reports it unsignable — which is what the acquire re-hook
    // below needs.
    const TYPED = 'tomorrow store you go quibblesnort';

    const pointersBefore = pointerFiles().length;
    const dirsBefore = animDirs();
    const callsBefore = glossCalls;
    const acquiresBefore = daemonCommands('acquire').length;
    const t11 = Date.now();
    const early = await post(TYPED, { mode: 'landmarks', progressId: 'p11early' });
    const early11Ms = Date.now() - t11;

    check('the request answers', early.status === 200,
        `${early.status} ${JSON.stringify(early.body).slice(0, 160)}`);
    check('having actually waited for the model rather than answering around it',
        early11Ms >= 900, `${early11Ms}ms`);
    check('the model was asked once', glossCalls === callsBefore + 1,
        `${glossCalls - callsBefore} calls`);
    // The mirror of the old check: the animator gets a resolved word list, not the
    // raw sentence to work out for itself. That distinction is what "as typed"
    // actually was — no gloss to send, so planAnimation handed over the sentence.
    const gloss11Sent = daemonRequests().pop();
    check('the animator was given the glossed word list, not the raw sentence',
        !!gloss11Sent && Array.isArray(gloss11Sent.words)
        && gloss11Sent.sentence === undefined,
        JSON.stringify(gloss11Sent).slice(0, 160));
    check('so the first play is already in ASL word order',
        early.body.words.join(' ') === GLOSSED, early.body.words.join(' '));
    check('which is not the order it was typed in',
        early.body.words.join(' ') !== TYPED, early.body.words.join(' '));
    check('and the receipt credits the model that answered',
        early.body.gloss && early.body.gloss.source === 'groq' &&
        early.body.gloss.model === 'stub-fast',
        JSON.stringify(early.body.gloss));
    check('nothing claims the answer is provisional any more',
        early.body.provisional === undefined, JSON.stringify(early.body).slice(0, 200));

    const earlyStages = ((await progressOf('p11early')).body.steps || []).map(s => s.stage);
    check('the pill was told the model hop was happening',
        earlyStages.includes('understanding'), earlyStages.join(' '));
    check('before the signs were chosen',
        earlyStages.indexOf('understanding') < earlyStages.indexOf('planning'),
        earlyStages.join(' '));
    check('and no stage claims the sentence was signed as typed',
        !earlyStages.includes('astyped'), earlyStages.join(' '));

    // A pointer *is* written now. It is read at the top of the next request, before
    // the gloss runs, and it is correct to serve these frames from it — they are the
    // model's own order. Suppressing it was only ever right while the frames were not.
    check('a pointer is left behind, so the next play skips the gloss entirely',
        pointerFiles().length === pointersBefore + 1,
        `${pointerFiles().length} vs ${pointersBefore}`);

    const earlyDirs = animDirs().filter(d => !dirsBefore.includes(d));
    check('one animation was cached', earlyDirs.length === 1, JSON.stringify(earlyDirs));
    let cached11 = null;
    try {
        cached11 = JSON.parse(fs.readFileSync(
            path.join(ANIM_DIR, earlyDirs[0] || '', 'landmarks.json'), 'utf8'));
    } catch { /* reported by the check below */ }
    check('the frames were written to it',
        cached11 !== null && Array.isArray(cached11.frames), JSON.stringify(earlyDirs));
    // The receipt describes this request, not this animation. Written into the file
    // it would make every later cache hit credit a model that answered once, months
    // ago, and report a latency from that day.
    check('and the per-request receipt was not cached with them',
        cached11 !== null && cached11.gloss === undefined,
        JSON.stringify(cached11 && Object.keys(cached11)));

    const acquired = daemonCommands('acquire').slice(acquiresBefore);
    check('the word the gloss could not sign was handed to the clip hunter',
        acquired.some(c => (c.words || []).includes('quibblesnort')),
        JSON.stringify(acquired));

    const callsBeforeRepeat = glossCalls;
    const t11b = Date.now();
    const late = await post(TYPED, { mode: 'landmarks', progressId: 'p11late' });
    const late11Ms = Date.now() - t11b;
    check('the next play of the same sentence has the same word order',
        late.status === 200 && late.body.words.join(' ') === GLOSSED,
        `${late.status} ${JSON.stringify(late.body.words)}`);
    check('and does not pay the 900ms again', late11Ms < 900, `${late11Ms}ms`);
    check('without asking the model again — the pointer answered first',
        glossCalls === callsBeforeRepeat, `${glossCalls - callsBeforeRepeat} calls`);
    // One wording, one animation. The old behaviour built a second one beside the
    // first, because the two plays glossed to two different word orders.
    const lateDirs = animDirs().filter(d => !dirsBefore.includes(d));
    check('and it is the same animation, not a second one built beside it',
        lateDirs.length === 1, JSON.stringify(lateDirs));

    // ── 11b. A gloss nothing can answer is a 503, not a wrong animation ──────
    group('11b. a gloss nothing can answer fails the request');
    // The other end of the same trade. Every model refusing used to fall through to
    // the offline rule engine, whose output is English word order with the grammar
    // words thinned — a different sentence, returned as if it were the right one.
    // Nothing is signed now, and the client is told why so it can offer a retry.
    glossDelayMs = 0;
    const pointersBefore11b = pointerFiles().length;
    const dirsBefore11b = animDirs();
    // An answer with no gloss array in it: parseable, and not an answer. Every model
    // in the rotation gives the same one, twice over, which is the whole rotation.
    answer = { note: 'I would rather explain than answer' };
    const dead = await post('you go to the store tomorrow morning please',
        { mode: 'landmarks', progressId: 'p11dead' });

    check('the request fails rather than signing something else',
        dead.status === 503, `${dead.status} ${JSON.stringify(dead.body).slice(0, 200)}`);
    check('naming the reason, so the page can say what to do about it',
        dead.body.reason === 'gloss-unavailable', JSON.stringify(dead.body.reason));
    check('and saying it is worth trying again',
        dead.body.retryable === true, JSON.stringify(dead.body.retryable));
    check('with a message written for the user, not a model id or a stack trace',
        typeof dead.body.message === 'string' && dead.body.message.length > 20
        && !/stub-|\bError\b|\bat [A-Za-z]+\.js/.test(dead.body.message),
        JSON.stringify(dead.body.message));
    check('no frames were built', dead.body.frames === undefined
        && dead.body.totalFrames === undefined, JSON.stringify(Object.keys(dead.body)));
    check('no animation was cached',
        animDirs().filter(d => !dirsBefore11b.includes(d)).length === 0,
        JSON.stringify(animDirs().filter(d => !dirsBefore11b.includes(d))));
    check('and no pointer was left, so a retry is a clean retry',
        pointerFiles().length === pointersBefore11b,
        `${pointerFiles().length} vs ${pointersBefore11b}`);
    const deadStages = ((await progressOf('p11dead')).body.steps || []).map(s => s.stage);
    check('the pill is told it failed rather than left on the last stage it saw',
        deadStages[deadStages.length - 1] === 'failed', deadStages.join(' '));

    answer = { gloss: [], alt: {} };

    // ── 12. A word the animator cannot play is asked for, and kept asked for ──
    // The vocabulary is not the wall it looked like: most of it is at tier
    // `fetch` — in the list, so the gloss layer keeps the word and plans it, but
    // with no clip on disk. Before this the animator's render-time skips were
    // merged, written and returned, and never handed to the worker that could go
    // and get them, so the response said "acquiring" about words nothing was
    // acquiring. That is what this section pins, in three parts: the render path
    // asks; a cached replay still says the word is on its way (and that claim is
    // not baked into the saved file); and a repeat only reaches the daemon again
    // once the re-ask window has passed.
    group('12. a word the vocabulary knows but cannot play is downloaded on demand');
    answer = { gloss: ['i', 'want', 'table'], alt: {} };
    paraphrase = {};
    const acquireCount = (w) => daemonCommands('acquire')
        .filter(a => (a.words || []).includes(w)).length;
    const countBefore = acquireCount('table');
    // Located by the directory that appeared, not by the word list: section 8
    // signs 'i want' too, after dropping 'zorbulate', so the content is not a
    // unique key. Same reason section 11 does it this way.
    const tableDirsBefore = animDirs();

    const fetching = await post('i want a table', { mode: 'landmarks' });
    check('the signable part animates while the missing word is reported',
        fetching.body.words.join(' ') === 'i want' &&
        (fetching.body.skipped || []).some(s => s.word === 'table'),
        JSON.stringify(fetching.body.words) + ' / ' + JSON.stringify(fetching.body.skipped));
    check('the render-time skip was handed to the clip hunter',
        acquireCount('table') === countBefore + 1,
        `${acquireCount('table') - countBefore} new command(s)`);
    check('and the response says so, so the UI can show "fetching" not "no sign"',
        Array.isArray(fetching.body.acquiring) && fetching.body.acquiring.includes('table'),
        JSON.stringify(fetching.body.acquiring));

    // The claim must not be stored with the animation. readCachedResponse serves
    // the saved file verbatim, so an `acquiring` field written into it would make
    // every later hit promise a download that may already have landed.
    const tableDir = animDirs().filter(d => !tableDirsBefore.includes(d));
    check('exactly one animation was cached for it', tableDir.length === 1,
        JSON.stringify(tableDir));
    const tableOnDisk = tableDir.length
        ? JSON.parse(fs.readFileSync(path.join(ANIM_DIR, tableDir[0], 'landmarks.json'), 'utf8'))
        : {};
    check('the words it was saved under are the signable ones',
        tableOnDisk.words && tableOnDisk.words.join(' ') === 'i want',
        JSON.stringify(tableOnDisk.words));
    check('the saved frames carry the skip list', Array.isArray(tableOnDisk.skipped) &&
        tableOnDisk.skipped.some(s => s.word === 'table'), JSON.stringify(tableOnDisk.skipped));
    check('but not the acquiring claim, which is about right now',
        tableOnDisk.acquiring === undefined, JSON.stringify(Object.keys(tableOnDisk)));

    // A cached replay still makes the claim, derived from the skip list at send
    // time — and it must not re-ask the daemon while the first ask is still fresh.
    //
    // Two replays, not one, and the reason is section 14: `table` is at tier `ready`
    // in the export, so the first replay spends this animation's one re-check on it,
    // re-renders, and gets the same skip back. That is the intended behaviour — the
    // clip might have landed — but it means the *settled* replay is the one that
    // proves the pointer still answers without a gloss call.
    await post('i want a table', { mode: 'landmarks' });
    const replay = await post('i want a table', { mode: 'landmarks' });
    check('the replay still names the word as on its way',
        Array.isArray(replay.body.acquiring) && replay.body.acquiring.includes('table'),
        JSON.stringify(replay.body.acquiring));
    check('served from the cache, so no gloss call was spent',
        replay.body.gloss && replay.body.gloss.source === 'plan-cache',
        JSON.stringify(replay.body.gloss));
    check('and the daemon was not re-asked inside the window',
        acquireCount('table') === countBefore + 1, `${acquireCount('table') - countBefore}`);

    // Once the re-ask window has passed, the same cached replay asks again. That
    // is the behaviour the whole point relies on: the worker may have failed on
    // the first attempt, and the next time the user types the sentence is the next
    // chance to try — not a cached refusal.
    await new Promise(r => setTimeout(r, 650));
    const replayAfter = await post('i want a table', { mode: 'landmarks' });
    check('after the window the replay asks the daemon again',
        acquireCount('table') === countBefore + 2,
        `${acquireCount('table') - countBefore} command(s) total`);
    check('and still tells the user the word is being fetched',
        Array.isArray(replayAfter.body.acquiring) && replayAfter.body.acquiring.includes('table'),
        JSON.stringify(replayAfter.body.acquiring));

    // Two identical requests at once: one does the work, the other is handed the
    // very same payload. The waiter never runs the enqueue step at all, and the
    // request that did was throttled anyway because this word was asked for a
    // moment ago — yet both still owe the user the same answer about the clip being
    // on its way. That is why the claim is read out of the ask record instead of
    // being taken from whatever this particular request managed to submit.
    answer = { gloss: ['want', 'table'], alt: {} };
    const sharedBefore = acquireCount('table');
    const [sharedA, sharedB] = await Promise.all([
        post('want a table', { mode: 'landmarks' }),
        post('want a table', { mode: 'landmarks' }),
    ]);
    check('both concurrent requests for the same wording answered',
        sharedA.status === 200 && sharedB.status === 200,
        `${sharedA.status} / ${sharedB.status}`);
    check('and both name the word as on its way, the shared one included',
        (sharedA.body.acquiring || []).includes('table') &&
        (sharedB.body.acquiring || []).includes('table'),
        JSON.stringify([sharedA.body.acquiring, sharedB.body.acquiring]));
    check('while only the request that did the work could have asked the daemon',
        acquireCount('table') - sharedBefore <= 1,
        `${acquireCount('table') - sharedBefore} new command(s)`);

    // ── 13. The grammar switch, through the real endpoint ────────────────────
    // Two things are being pinned. The cheap one: `grammar` reaches the prompt
    // selection, and a body that does not carry it behaves exactly as it did before
    // the option existed — that is what keeps DictionaryPage and LessonPlayPage
    // unchanged. The expensive one: only the selected representation is ever
    // generated. A request that asked for both word orders and let the caller pick
    // would be invisible from the response and would cost a second gloss list of
    // output tokens on every translation, so the assertion is on what the model was
    // sent.
    group('13. one grammar per request, and only the selected one');
    glossDelayMs = 0;
    paraphrase = {};

    /** Run one sentence and report what the model was actually asked. */
    const glossed = async (sentence, opts = {}) => {
        glossRequests = [];
        const res = await post(sentence, { mode: 'landmarks', ...opts });
        return { res, asked: glossRequests };
    };

    answer = { gloss: ['you', 'go', 'store', 'tomorrow'], alt: {} };
    const modeCases = [
        ['english', { grammar: 'english' }, 'you are going to the store tomorrow morning'],
        ['asl', { grammar: 'asl' }, 'will you be going to the store tomorrow morning'],
        // No `grammar` at all: the body every caller without a switch still sends.
        ['asl', {}, 'you might be going to the store tomorrow morning'],
        // Resolved leniently at the endpoint, the way `mode` and `literal` are, so a
        // hand-edited localStorage value cannot turn a translation into a 400.
        ['asl', { grammar: 'klingon' }, 'perhaps you are going to the store tomorrow'],
    ];
    for (const [expected, opts, sentence] of modeCases) {
        const label = 'grammar' in opts ? String(opts.grammar) : 'absent';
        const { res, asked } = await glossed(sentence, opts);
        check(`${label}: the request succeeded`, res.status === 200,
            `${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
        check(`${label}: the model was asked exactly once`, asked.length === 1,
            `${asked.length} calls`);
        check(`${label}: carrying exactly one system message`,
            asked.length === 1 && asked[0].systems.length === 1,
            JSON.stringify(asked.map(a => a.systems.length)));
        check(`${label}: and it is the ${expected} prompt`,
            asked.length === 1 && asked[0].systems.length === 1
                && promptModeOf(asked[0].systems[0]) === expected,
            asked.length ? promptModeOf(asked[0].systems[0] || '') : 'no call');
        check(`${label}: the receipt names the mode that produced the answer`,
            res.body.gloss && res.body.gloss.grammar === expected,
            JSON.stringify(res.body.gloss));
    }

    // ── the same sentence, both modes ──
    // The pointer cache is keyed on the raw sentence, before anything has been
    // glossed, so it is the one key where the two modes are indistinguishable
    // unless it says so. Without the grammar segment the second mode would replay
    // the first mode's frames and never reach a model at all.
    const BOTH = 'you are going to the water store tomorrow evening';
    const pointersBefore13 = pointerFiles().length;
    const dirsBefore13 = animDirs();

    // The word lists here are deliberately unique to this block. The four mode
    // cases above all glossed to `you go store tomorrow`, so an animation named for
    // that body is already on disk — and English mode reusing it is *correct*
    // behaviour, since the animation identity is the words and nothing else. It
    // would just make the count below prove nothing. Adding `water` gives each mode
    // a body no earlier case produced, so both directories are genuinely new and
    // the count is an assertion about this feature rather than about test order.
    answer = {
        gloss: ['you', 'go', 'water', 'store', 'tomorrow'],
        meaning: 'Are you going to the water store tomorrow evening?',
        alt: {},
    };
    const eng13 = await glossed(BOTH, { grammar: 'english' });
    answer = {
        gloss: ['tomorrow', 'water', 'store', 'you', 'go'],
        meaning: 'Are you going to the water store tomorrow evening?',
        alt: {},
    };
    const asl13 = await glossed(BOTH, { grammar: 'asl' });

    check('English mode signs in the order English mode was given',
        eng13.res.body.words.join(' ') === 'you go water store tomorrow',
        JSON.stringify(eng13.res.body.words));
    check('and ASL mode is not served those frames',
        asl13.res.body.words.join(' ') === 'tomorrow water store you go',
        JSON.stringify(asl13.res.body.words));
    check('the second mode had to ask a model, so the pointer did not answer for it',
        asl13.asked.length === 1, `${asl13.asked.length} calls`);
    check('one wording in two modes leaves two pointers, not one',
        pointerFiles().length === pointersBefore13 + 2,
        `${pointerFiles().length - pointersBefore13} new pointers`);
    check('and two animations, because the word orders differ',
        animDirs().filter(d => !dirsBefore13.includes(d)).length === 2,
        JSON.stringify(animDirs().filter(d => !dirsBefore13.includes(d))));

    // Switching back. This is the whole reason the mode is a cache segment rather
    // than part of PROMPT_VERSION: both answers sit side by side, so a switch back
    // is free and — more importantly — stable.
    const back = await glossed(BOTH, { grammar: 'english' });
    check('switching back costs no model call at all',
        back.asked.length === 0, `${back.asked.length} calls`);
    check('and returns the first English answer, not the ASL one',
        back.res.body.words.join(' ') === 'you go water store tomorrow',
        JSON.stringify(back.res.body.words));
    check('reported as the pointer hit it is',
        back.res.body.gloss && back.res.body.gloss.source === 'plan-cache',
        JSON.stringify(back.res.body.gloss));
    check('while still naming the mode the frames belong to',
        back.res.body.gloss && back.res.body.gloss.grammar === 'english',
        JSON.stringify(back.res.body.gloss));
    // The page prints this line under the stage as the evidence that English mode
    // produced English and ASL mode produced ASL structure. Switching back is the
    // one interaction guaranteed to hit the pointer, so a receipt that dropped the
    // meaning would blank the caption on exactly the move the switch exists for —
    // signs still playing, explanation gone. The pointer carries it.
    check('and still says what the sentence was understood to mean',
        back.res.body.gloss
            && back.res.body.gloss.meaning
                === 'Are you going to the water store tomorrow evening?',
        JSON.stringify(back.res.body.gloss && back.res.body.gloss.meaning));
    check('and no third animation was built',
        animDirs().filter(d => !dirsBefore13.includes(d)).length === 2,
        JSON.stringify(animDirs().filter(d => !dirsBefore13.includes(d))));

    // Both modes at once. In-flight requests are deduplicated by pointer key, so a
    // grammar missing from that key would hand one caller the other's word order —
    // the same defect as the pointer cache, but non-deterministic and therefore
    // worse.
    const CONCUR = 'you are going to the water store tomorrow afternoon';
    glossRequests = [];
    answer = { gloss: ['you', 'go', 'store'], alt: {} };
    const [cEng, cAsl] = await Promise.all([
        post(CONCUR, { mode: 'landmarks', grammar: 'english' }),
        post(CONCUR, { mode: 'landmarks', grammar: 'asl' }),
    ]);
    check('two modes of one sentence in flight together both answer',
        cEng.status === 200 && cAsl.status === 200, `${cEng.status} / ${cAsl.status}`);
    check('and are not deduplicated into a single translation',
        glossRequests.length === 2, `${glossRequests.length} calls`);
    check('each getting its own prompt',
        glossRequests.length === 2 &&
        new Set(glossRequests.map(r => promptModeOf(r.systems[0] || ''))).size === 2,
        JSON.stringify(glossRequests.map(r => promptModeOf(r.systems[0] || ''))));
    check('and each response naming its own mode',
        cEng.body.gloss && cEng.body.gloss.grammar === 'english' &&
        cAsl.body.gloss && cAsl.body.gloss.grammar === 'asl',
        JSON.stringify([cEng.body.gloss && cEng.body.gloss.grammar,
                        cAsl.body.gloss && cAsl.body.gloss.grammar]));

    // ── 13b. Imperfect input, in both modes ──────────────────────────────────
    // "The user should NOT be expected to type perfect English." The mode chooses
    // the shape of the answer, never how forgiving the reading is — so every one of
    // these has to reach a model in both modes, with the prompt for that mode and
    // nothing done to the sentence that the model cannot undo. A stub cannot judge
    // meaning, so what is asserted here is the plumbing; glossLive.test.mjs is the
    // suite that checks the answers.
    group('13b. misspelled, chat-speak, fragmentary, Arabic and mixed input');
    answer = { gloss: ['you', 'go', 'store', 'water'], alt: {} };
    const inputs = [
        // Misspellings are passed through untouched on purpose: correcting them here
        // would be guessing, and the prompt asks the model to read them.
        ['misspelled', 'are u going too the stoer for wataer tomorow',
            line => /stoer/.test(line) && /wataer/.test(line)],
        // Chat spellings *are* expanded before the call, once, so the fast paths, the
        // prompt and the offline engine all see one sentence. The expansion is the
        // correct behaviour to assert, not passthrough.
        ['chat-speak', 'r u going 2 the store 4 water tmrw',
            line => /are you/.test(line) && /tomorrow/.test(line) && !/\btmrw\b/.test(line)],
        ['a fragment', 'to the store for water tomorrow maybe',
            line => /store/.test(line) && /water/.test(line)],
        ['Arabic only', 'انا اريد ان اذهب الى متجر ماء غدا',
            line => /اريد/.test(line) && /ماء/.test(line)],
        ['mixed Arabic and English', 'i want to go to the متجر for ماء tomorrow',
            line => /متجر/.test(line) && /ماء/.test(line) && /tomorrow/.test(line)],
    ];
    for (const [label, sentence, reached] of inputs) {
        for (const grammar of ['english', 'asl']) {
            const { res, asked } = await glossed(sentence, { grammar });
            check(`${label} in ${grammar} mode is translated`, res.status === 200,
                `${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
            check(`${label} in ${grammar} mode reached a model once, with that mode's prompt`,
                asked.length === 1 && asked[0].systems.length === 1
                    && promptModeOf(asked[0].systems[0]) === grammar,
                `${asked.length} calls, ${asked.length ? promptModeOf(asked[0].systems[0]) : '-'}`);
            const line = (asked[0] ? asked[0].user : '').split('\n')
                .find(l => l.startsWith('Sentence: ')) || '';
            check(`${label} in ${grammar} mode arrived at the model readable`,
                reached(line), JSON.stringify(line));
        }
    }
    // The one property that has to hold across the pair: the two modes are shown the
    // same sentence. If a mode ever pre-processed the input differently, "the mode
    // controls the output, not the tolerance of the input" would stop being true.
    const arabicPair = [];
    for (const grammar of ['english', 'asl']) {
        const { asked } = await glossed('هل انت ذاهب الى متجر ماء غدا صباحا', { grammar });
        arabicPair.push(asked.length === 1 ? asked[0].user : `no call (${asked.length})`);
    }
    check('both modes are shown byte-identical user messages',
        arabicPair[0] === arabicPair[1], JSON.stringify(arabicPair));

    // ── 14. A stored skip is re-checked against today's clips, not replayed ───
    // The bug this pins cost the user a verb. "If it rains tomorrow, we should stay
    // home." rendered once while `stay` was momentarily unextractable, the miss was
    // written into the animation, and every later request replayed it — the word had
    // been renderable the whole time and the sentence silently lost its action. What
    // decides whether a stored verdict is still believed is the tier, not the reason:
    // a word the vocabulary now calls `ready` gets one re-render to prove it, whatever
    // it was skipped for, and a word still at `fetch` is replayed untouched.
    group('14. cached skip verdicts are re-checked before being replayed');
    glossDelayMs = 0;
    paraphrase = {};

    // (a) A word that was missing, then arrived. The heal file is the stub's way of
    // being a different machine on the second render without being restarted — a
    // restart would also drop the animation this is a claim about.
    answer = { gloss: ['i', 'like', 'cabbage'], alt: {} };
    const missedFirst = await post('i like cabbage', { mode: 'landmarks' });
    check('a word with no clip is dropped on the first render',
        missedFirst.body.words.join(' ') === 'i like' &&
        (missedFirst.body.skipped || []).some(s => s.word === 'cabbage' && s.reason === 'no_data'),
        JSON.stringify([missedFirst.body.words, missedFirst.body.skipped]));

    fs.writeFileSync(HEAL_FILE, 'cabbage\n', 'utf8');
    const glossBeforeHeal = glossCalls;
    const healedRender = await post('i like cabbage', { mode: 'landmarks' });
    check('once the clip lands the stored miss is not replayed',
        (healedRender.body.words || []).includes('cabbage'),
        JSON.stringify(healedRender.body.words));
    check('and the word has nothing left in the skip list',
        (healedRender.body.skipped || []).every(s => s.word !== 'cabbage'),
        JSON.stringify(healedRender.body.skipped));
    check('re-rendering it cost the animator, not the model',
        glossCalls === glossBeforeHeal, `${glossCalls - glossBeforeHeal} gloss call(s)`);

    // The re-check is spent once per animation and word, on purpose. A tier can
    // disagree with the renderer durably — reconcile only corrects words the daemon
    // names — so without the ledger a sentence like this would re-render on every
    // single request forever, which is a permanent cache miss for the sentences most
    // likely to be typed twice.
    const settled = await post('i like cabbage', { mode: 'landmarks' });
    check('the repaired animation is then served from the cache again',
        settled.body.gloss && settled.body.gloss.source === 'plan-cache',
        JSON.stringify(settled.body.gloss));

    // (b) A dead clip is never described as arriving. This is the `if` case: four
    // download attempts had already failed, the file on disk extracts to nothing, and
    // the server was still listing it under `acquiring` — which the page uses to
    // *suppress* the "no sign for this" notice. The conditional vanished from the
    // sentence with nothing on screen to say so.
    answer = { gloss: ['i', 'like', 'camel'], alt: {} };
    const deadBefore = acquireCount('camel');
    const deadClip = await post('i like a camel', { mode: 'landmarks' });
    check('a clip that extracts to nothing keeps its own reason',
        (deadClip.body.skipped || []).some(s => s.word === 'camel' && s.reason === 'dead_clip'),
        JSON.stringify(deadClip.body.skipped));
    check('and is never promised to the user as being fetched',
        !(deadClip.body.acquiring || []).includes('camel'),
        JSON.stringify(deadClip.body.acquiring));
    check('so the UI notice can name it',
        (deadClip.body.word_mappings || []).some(
            m => m.input === 'camel' && m.status === 'no_animation'),
        JSON.stringify(deadClip.body.word_mappings));
    // Not promised is not the same as not pursued: a file already exists, so the
    // queue has to be told to look for another source anyway.
    check('a better source is still looked for in the background',
        acquireCount('camel') > deadBefore,
        `${acquireCount('camel') - deadBefore} new command(s)`);
    const deadReplay = await post('i like a camel', { mode: 'landmarks' });
    check('the stored verdict is re-checked once, in case a better source landed',
        deadReplay.body.gloss && deadReplay.body.gloss.source !== 'plan-cache',
        JSON.stringify(deadReplay.body.gloss));
    check('and it is still not promised as a download on the way',
        !(deadReplay.body.acquiring || []).includes('camel'),
        JSON.stringify(deadReplay.body.acquiring));
    const deadSettled = await post('i like a camel', { mode: 'landmarks' });
    check('after that the answer stands and the replay is a cache hit',
        deadSettled.body.gloss && deadSettled.body.gloss.source === 'plan-cache',
        JSON.stringify(deadSettled.body.gloss));

    // (c) The budget stop, which used to be recorded as `no_data` — "not in the
    // dataset" — about a word whose clip was sitting on disk. One slow request could
    // retire a good word permanently. Nothing to download and nothing wrong with it,
    // so it must be neither asked for nor believed later.
    answer = { gloss: ['i', 'like', 'candle'], alt: {} };
    const budgetBefore = acquireCount('candle');
    const budget = await post('i like a candle', { mode: 'landmarks' });
    check('a word the render ran out of time for says so',
        (budget.body.skipped || []).some(s => s.word === 'candle' && s.reason === 'render_budget'),
        JSON.stringify(budget.body.skipped));
    check('it is not handed to the clip hunter — there is nothing to fetch',
        acquireCount('candle') === budgetBefore,
        `${acquireCount('candle') - budgetBefore} new command(s)`);
    check('nor promised to the user as being fetched',
        !(budget.body.acquiring || []).includes('candle'),
        JSON.stringify(budget.body.acquiring));
    const budgetSaved = animDirs()
        .map(d => path.join(ANIM_DIR, d, 'landmarks.json'))
        .filter(p => fs.existsSync(p))
        .map(p => JSON.parse(fs.readFileSync(p, 'utf8')))
        .find(j => (j.skipped || []).some(s => s.word === 'candle'));
    check('the stored animation records the reason, not a missing clip',
        budgetSaved && (budgetSaved.skipped.find(s => s.word === 'candle') || {}).reason
            === 'render_budget',
        JSON.stringify(budgetSaved && budgetSaved.skipped));
    const budgetRetry = await post('i like a candle', { mode: 'landmarks' });
    check('and the next request re-renders rather than trusting it',
        budgetRetry.body.gloss && budgetRetry.body.gloss.source !== 'plan-cache',
        JSON.stringify(budgetRetry.body.gloss));

    // (d) The other half of the same rule: a word that really has no clip anywhere is
    // still at tier `fetch`, and re-rendering it would only reproduce the miss at the
    // cost of the animator on every request. `stay` is the word from the sentence that
    // started this, held here at the tier it has in the export.
    answer = { gloss: ['i', 'want', 'stay'], alt: {} };
    const stayFirst = await post('i want to stay', { mode: 'landmarks' });
    check('a word still awaiting a download is dropped',
        (stayFirst.body.skipped || []).some(s => s.word === 'stay'),
        JSON.stringify(stayFirst.body.skipped));
    const stayReplay = await post('i want to stay', { mode: 'landmarks' });
    check('and its cached verdict is replayed, not re-checked',
        stayReplay.body.gloss && stayReplay.body.gloss.source === 'plan-cache',
        JSON.stringify(stayReplay.body.gloss));
    check('while the user is still told it is on its way',
        (stayReplay.body.acquiring || []).includes('stay'),
        JSON.stringify(stayReplay.body.acquiring));

    // And the same for a dead clip the vocabulary has not moved on from: `curtain` is
    // at tier `fetch`, so its verdict is still true and nothing is gained by paying
    // the animator to reach it again. This is the check that keeps the re-check from
    // becoming a permanent cache miss for every sentence with an unrenderable word.
    answer = { gloss: ['i', 'like', 'curtain'], alt: {} };
    const fetchDead = await post('i like a curtain', { mode: 'landmarks' });
    check('a dead clip for a word still awaiting a source is reported',
        (fetchDead.body.skipped || []).some(
            s => s.word === 'curtain' && s.reason === 'dead_clip'),
        JSON.stringify(fetchDead.body.skipped));
    const fetchDeadReplay = await post('i like a curtain', { mode: 'landmarks' });
    check('and its verdict is replayed rather than re-rendered',
        fetchDeadReplay.body.gloss && fetchDeadReplay.body.gloss.source === 'plan-cache',
        JSON.stringify(fetchDeadReplay.body.gloss));
} catch (err) {
    failures.push(`threw: ${err.message}`);
    console.log(`\n  THREW  ${err.stack}`);
    if (serverLog.length) console.log(`\n--- server log ---\n${serverLog.join('').slice(-3000)}`);
} finally {
    shutdown();
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length > 0) {
    console.log(failures.map(f => `  - ${f}`).join('\n'));
    process.exit(1);
}
console.log('ALL SERVER GLOSS CHECKS PASSED');
