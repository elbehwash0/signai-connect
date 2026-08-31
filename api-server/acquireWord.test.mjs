/**
 * The dictionary's download button, end to end through the real server.
 *
 * Run:  node acquireWord.test.mjs
 *
 * What this is for. A word the machine did not have could not be downloaded from
 * the dictionary at all, and the reason was structural: the page plays a word
 * through /api/text-to-sign, and that endpoint deliberately never touches the
 * network. So the click asked for a clip that was not there, got nothing, and the
 * page reported that the word's listed source host "did not answer" — a host
 * nothing had contacted. /api/acquire-word is the missing half, and the assertions
 * below are mostly about the two things that made it worth adding rather than
 * loosening the translation path:
 *
 *   * `urgent` and `force` have to cross the pipe. Without urgent, a click waits
 *     behind a three-hundred-word background walk and is silently swallowed by
 *     the twelve-hour failure cooldown; without force, a word whose only clip is
 *     a shared lesson video is "already have it" and nothing happens.
 *   * The reply has to carry which hosts were asked. That list is the only thing
 *     standing between the page and another fabricated failure message.
 *
 * The server is real. The animator is fakeAnimatorDaemon.mjs, which keeps job
 * records in the same shape the Python queue does. Nothing here touches the
 * network.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'signai-acquire-'));
const DAEMON_LOG = path.join(TMP, 'daemon-requests.jsonl');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function group(name) { console.log(`\n${name}`); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── The words this suite drives ──────────────────────────────────────────────
// Deliberately not in renderable-words.json: a made-up word is the honest version
// of the case that matters, a word the exported 2001-word vocabulary does not
// list. FOUND is "found on the first host", LOST is "every host asked, none had
// it", which are the two outcomes the page words differently.
const FOUND = 'zorbulate';
const LOST = 'flumdiddle';

// ── Boot the real server with the stub animator ──────────────────────────────
const PORT = 3000 + Math.floor(Math.random() * 1500);
const server = spawn(process.execPath, [path.join(HERE, 'server.js')], {
    cwd: HERE,
    env: {
        ...process.env,
        PORT: String(PORT),
        SIGNAI_PYTHON: process.execPath,
        SIGNAI_ANIMATOR_SCRIPT: path.join(HERE, 'fakeAnimatorDaemon.mjs'),
        SIGNAI_ANIMATIONS_DIR: path.join(TMP, 'animations'),
        // No key: the gloss layer stays off. Nothing here translates anything, and
        // a live model discovery at startup would be the only outbound request in
        // the suite.
        GROQ_API_KEY: '',
        FAKE_DAEMON_LOG: DAEMON_LOG,
        FAKE_DAEMON_ACQUIRES: FOUND,
        FAKE_DAEMON_ACQUIRE_FAILS: LOST,
        // Long enough that `queued` is observable before the worker settles, short
        // enough that the suite does not wait on it.
        FAKE_DAEMON_ACQUIRE_MS: '250',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
});
const serverLog = [];
server.stdout.on('data', d => serverLog.push(String(d)));
server.stderr.on('data', d => serverLog.push(String(d)));

const BASE = `http://127.0.0.1:${PORT}`;
function shutdown() { try { server.kill('SIGKILL'); } catch { /* gone */ } }

async function waitForServer(base = BASE, tries = 100) {
    for (let i = 0; i < tries; i++) {
        try {
            const r = await fetch(`${base}/api/health`);
            if (r.ok) return true;
        } catch { /* not up yet */ }
        await sleep(100);
    }
    return false;
}

async function submit(word) {
    const r = await fetch(`${BASE}/api/acquire-word`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(word === undefined ? {} : { word }),
    });
    return { status: r.status, body: await r.json() };
}
async function poll(word) {
    const r = await fetch(`${BASE}/api/acquire-word?word=${encodeURIComponent(String(word))}`);
    return { status: r.status, body: await r.json() };
}
function daemonRequests() {
    if (!fs.existsSync(DAEMON_LOG)) return [];
    return fs.readFileSync(DAEMON_LOG, 'utf8').trim().split('\n')
        .filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } })
        .filter(Boolean);
}
/** Poll until the job settles, or give up. Returns the last body seen. */
async function pollUntil(word, done, tries = 40) {
    let last = null;
    for (let i = 0; i < tries; i++) {
        last = (await poll(word)).body;
        if (done(last)) return last;
        await sleep(120);
    }
    return last;
}

if (!(await waitForServer())) {
    console.error('server never came up:\n' + serverLog.join(''));
    shutdown();
    process.exit(1);
}

try {
    // ── 1. Shape ─────────────────────────────────────────────────────────────
    // The same validator the operator endpoints use. A word on its way to the
    // acquisition queue is not going near a shell, but the queue refuses anything
    // that is not gloss-shaped a moment later, and a 400 here is a better answer
    // than a silent no-op there.
    group('1. Only a gloss-shaped word is accepted');
    for (const [label, value] of [
        ['no word at all', undefined],
        ['empty', ''],
        ['a shell line', 'rm -rf /'],
        ['a path', '../../etc/passwd'],
        ['a flag', '--daemon'],
        ['an ampersand', 'water & calc'],
        ['too long', 'z'.repeat(64)],
        ['five words', 'one two three four five'],
    ]) {
        const { status, body } = await submit(value);
        check(`POST refuses ${label}`, status === 400 && body.status === 'error',
            `got ${status} ${JSON.stringify(body).slice(0, 90)}`);
    }
    {
        const { status } = await poll('rm -rf /');
        check('GET refuses a shell line', status === 400);
    }
    {
        // A real two-word entry. The dictionary is full of them ("ice cream",
        // "thank you"), so a validator that only took single tokens would refuse
        // the words most likely to need downloading.
        const { status, body } = await submit('ICE Cream');
        check('POST accepts a two-word entry, lowercased',
            status === 200 && body.word === 'ice cream',
            `got ${status} ${JSON.stringify(body).slice(0, 90)}`);
    }
    {
        const { status, body } = await submit("mother's day");
        check('POST accepts an inner apostrophe',
            status === 200 && body.word === "mother's day", `got ${status} ${body.word}`);
    }
    {
        // Digits pass. The gate is about what can safely reach a command line and
        // what the queue will accept, not about dictionary membership — no gloss
        // has a digit in it, so `sign123` simply finds nothing. Tightening the
        // shared validator to refuse digits would change the operator endpoints
        // too, for no gain here.
        const { status } = await submit('sign123');
        check('POST treats digits as a shape it can pass on', status === 200,
            `got ${status}`);
    }

    // ── 2. What crosses the pipe ─────────────────────────────────────────────
    group('2. The submission reaches the daemon as urgent and forced');
    {
        const before = daemonRequests().length;
        const { status, body } = await submit(FOUND);
        check('POST answers 200', status === 200 && body.status === 'ok',
            `got ${status} ${JSON.stringify(body).slice(0, 120)}`);

        const sent = daemonRequests().slice(before).filter(r => r.command === 'acquire');
        const mine = sent.find(r => (r.words || []).includes(FOUND));
        check('the daemon was sent an acquire for this word', !!mine,
            `saw ${JSON.stringify(sent).slice(0, 120)}`);
        // The four concrete meanings of urgency all live behind this one flag —
        // queue position, the cooldown, the attempt caps and the job record. If it
        // stops crossing the pipe every one of them silently reverts.
        check('urgent: true crossed the pipe', mine && mine.urgent === true);
        // A click is only ever made for a word that did not play, so the queue's
        // own "you already have this" is known to be wrong. This is also the only
        // route by which a word whose one clip is a shared lesson video gets a
        // clip of its own.
        check('force: true crossed the pipe', mine && mine.force === true);
        check('exactly one word was submitted', mine && (mine.words || []).length === 1);

        check('the reply carries this word\'s job', !!body.job && body.job.word === FOUND,
            JSON.stringify(body.job).slice(0, 120));
        check('the job is marked urgent', body.job && body.job.urgent === true);
        check('the reported state is the job\'s, not a guess',
            body.state === (body.job ? body.job.state : null));
    }

    // ── 3. A word that is found ──────────────────────────────────────────────
    group('3. A found word reports done, its host, and a ready tier');
    {
        // Two signals, and they do not land together. The tier flips the instant
        // the daemon volunteers its `acquired` event, because onWordAcquired edits
        // the in-memory vocabulary on the spot; the job record arrives through the
        // 400ms-cached jobs snapshot and so trails it. The page replays on either,
        // which is why it is the tier that is checked first here — a suite that
        // waited only for `done` would be slower than the product.
        const early = await pollUntil(FOUND, b => b.tier === 'ready');
        check('the tier flips to ready, which is the cue to replay',
            early && early.tier === 'ready', `tier=${early && early.tier}`);

        const settled = await pollUntil(FOUND, b => b.state === 'done');
        check('the job record catches up to done', settled && settled.state === 'done',
            JSON.stringify(settled).slice(0, 140));
        check('it names where the clip came from',
            settled && settled.job && settled.job.source === 'stub-source');
        check('the hosts it asked are listed',
            settled && settled.job && settled.job.tried.length > 0 &&
            settled.job.tried[0].source === 'spreadthesign',
            JSON.stringify(settled && settled.job && settled.job.tried).slice(0, 120));
    }

    // ── 4. A word that is not found anywhere ─────────────────────────────────
    // The failure the user actually reported, and the one the page used to word
    // from a static label: "signstock did not answer". What the page can say now
    // is which hosts were opened, because these are the ones that were.
    group('4. A lost word reports every host it asked');
    {
        await submit(LOST);
        const settled = await pollUntil(LOST, b => b.state === 'failed');
        check('the poll reaches failed', settled && settled.state === 'failed',
            JSON.stringify(settled).slice(0, 140));
        check('the reason distinguishes "nobody has it" from "ran out of time"',
            settled && settled.job && settled.job.reason === 'no-source',
            `reason=${settled && settled.job && settled.job.reason}`);
        const hosts = (settled && settled.job ? settled.job.tried : []).map(t => t.source);
        check('every host asked is named, in order',
            hosts.join(',') === 'spreadthesign,aslbricks', hosts.join(','));
        check('no host is marked as having had it',
            (settled.job.tried || []).every(t => t.ok === false));
        check('a failed word keeps its tier out of ready',
            settled.tier !== 'ready', `tier=${settled.tier}`);
    }

    // ── 5. A word nobody has asked about ─────────────────────────────────────
    group('5. An unknown word is not an error');
    {
        const { status, body } = await poll('zzunheardof');
        check('GET answers 200', status === 200 && body.status === 'ok');
        // Not a failure: the word may have landed before this queue existed, or
        // the daemon may have restarted since. The page acts on the tier and just
        // tries playing.
        check('the state is unknown, with no job', body.state === 'unknown' && body.job === null,
            JSON.stringify(body).slice(0, 120));
        check('an unlisted word has no tier', body.tier === null, `tier=${body.tier}`);
    }
    {
        // A word the export does list, so the poller can tell "already playable"
        // from "never heard of it" without a job record either way.
        const { body } = await poll('about');
        check('a listed word reports its exported tier', body.tier === 'ready',
            `tier=${body.tier}`);
    }

    // ── 6. Polling is cheap ──────────────────────────────────────────────────
    // Every poll would otherwise be a round trip down a pipe shared with
    // translation, and the page polls about once a second per open tab. One
    // snapshot covers every word, which is why the daemon sends all of them.
    group('6. Rapid polls collapse into one daemon read');
    {
        // Start from a cold cache. The sections above have been polling, so without
        // this wait the burst could be served entirely from a snapshot taken a
        // moment ago — which proves the cache works but not that it ever expires,
        // and a cache that never expires is a page frozen on a stale state.
        await sleep(600);
        const before = daemonRequests().filter(r => r.command === 'acquire-jobs').length;
        await Promise.all(Array.from({ length: 8 }, () => poll(FOUND)));
        const asked = daemonRequests().filter(r => r.command === 'acquire-jobs').length - before;
        check('8 polls cost fewer than 8 pipe reads', asked < 8, `${asked} reads`);
        check('but at least one, so the snapshot is not stale forever', asked >= 1,
            `${asked} reads`);
    }

    // ── 7. The ceiling ───────────────────────────────────────────────────────
    // The objection this endpoint had to answer: /api/acquire-status carried a
    // comment saying there was deliberately no way to push words in from outside,
    // because it would be a way to make this server do network work on demand.
    // The answer is a bound on how much of it can be asked for at all. Global
    // rather than per-IP: the thing being protected is one machine's bandwidth,
    // and per-IP buckets would not bound the total.
    //
    // Last, because it spends the window for a minute.
    group('7. Submissions are capped, polls are not');
    {
        let limited = null;
        let accepted = 0;
        for (let i = 0; i < 80 && !limited; i++) {
            const { status, body } = await submit(`zzcap${String.fromCharCode(97 + (i % 26))}${Math.floor(i / 26)}`);
            if (status === 429) limited = body;
            else if (status === 200) accepted++;
        }
        check('the cap is reached', !!limited, `accepted ${accepted} with no 429`);
        check('it is reached late enough to be usable', accepted >= 20, `after ${accepted}`);
        check('the refusal says to wait rather than that the word is missing',
            limited && /again in a minute/i.test(limited.message || ''),
            limited && limited.message);
        // The page polls for the whole length of a download; throttling that would
        // turn one slow word into a UI that reports nothing.
        const { status } = await poll(FOUND);
        check('polling still works once submissions are capped', status === 200);
    }
} finally {
    shutdown();
}

// ── 8. Nothing to answer with ────────────────────────────────────────────────
// A second server, whose animator never speaks. The realistic case is a daemon
// that is still starting up, and the answer has to be a 503 with something the
// page can show — not a hang, and not a 500.
group('8. A silent animator neither hangs nor invents a failure');
{
    const SILENT = path.join(TMP, 'silentDaemon.mjs');
    fs.writeFileSync(SILENT,
        "import readline from 'node:readline';\n" +
        "readline.createInterface({ input: process.stdin }).on('line', () => {});\n" +
        'setInterval(() => {}, 1000);\n', 'utf8');
    const PORT2 = PORT + 1;
    const silent = spawn(process.execPath, [path.join(HERE, 'server.js')], {
        cwd: HERE,
        env: {
            ...process.env,
            PORT: String(PORT2),
            SIGNAI_PYTHON: process.execPath,
            SIGNAI_ANIMATOR_SCRIPT: SILENT,
            SIGNAI_ANIMATIONS_DIR: path.join(TMP, 'animations2'),
            GROQ_API_KEY: '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log2 = [];
    silent.stdout.on('data', d => log2.push(String(d)));
    silent.stderr.on('data', d => log2.push(String(d)));
    const BASE2 = `http://127.0.0.1:${PORT2}`;
    try {
        if (!(await waitForServer(BASE2))) {
            check('the silent-daemon server came up', false, log2.join('').slice(-300));
        } else {
            const t0 = Date.now();
            const [postRes, getRes] = await Promise.all([
                fetch(`${BASE2}/api/acquire-word`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ word: 'anything' }),
                }).then(async r => ({ status: r.status, body: await r.json() })),
                fetch(`${BASE2}/api/acquire-word?word=anything`)
                    .then(async r => ({ status: r.status, body: await r.json() })),
            ]);
            const took = Date.now() - t0;
            // The POST is not an error. A daemon that has read the command and not
            // yet replied is the ordinary case — the stdin loop is single-threaded,
            // so any render in flight delays the reply — and the submission is
            // idempotent, so the honest answer is "queued, unconfirmed" and let the
            // poll below be the one that reports a daemon that is really gone.
            check('POST answers 200 rather than reporting a failed submission',
                postRes.status === 200,
                `${postRes.status} ${JSON.stringify(postRes.body).slice(0, 100)}`);
            check('saying the word is queued', postRes.body.state === 'queued',
                String(postRes.body.state));
            check('but not claiming the daemon confirmed it',
                postRes.body.confirmed === false, String(postRes.body.confirmed));
            check('GET answers 503, so a daemon that is really gone is still reported',
                getRes.status === 503, String(getRes.status));
            check('both carry a message the page can show',
                !!postRes.body.message && !!getRes.body.message);
            check('and they give up rather than hanging', took < 20000, `${took}ms`);
        }
    } finally {
        try { silent.kill('SIGKILL'); } catch { /* gone */ }
    }
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* leave it */ }

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) {
    console.log('failed: ' + failures.join(' · '));
    process.exit(1);
}
