/**
 * HTTP-level check of the endpoints the two pages call.
 *
 * check-daemon.js verifies the Python side; this verifies what the browser sees:
 *
 *   - /api/available-words answers fast, because it no longer spawns Python
 *   - /api/dictionary-words carries a tier for every row and includes the
 *     WLASL-only words that have no dictionary entry
 *   - /api/text-to-sign with mode:'landmarks' returns frames + word_boundaries
 *   - the same request twice does not hang (the dedup leak)
 *   - both modes report the same timeline for the same sentence
 *
 * Run:  node tools/check-endpoints.js
 */

import { spawn, spawnSync } from 'child_process';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = path.dirname(HERE);

// Bind our own port rather than the default 3001: a dev server is usually
// already running on it, and the harness needs the instance it controls (so it
// can read the daemon-ready line off stdout and tear the tree down after).
function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.on('error', reject);
        srv.listen(0, '127.0.0.1', () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
    });
}
const PORT = process.env.CHECK_PORT || await freePort();
const BASE = `http://localhost:${PORT}`;

let failures = 0;
function check(name, ok, detail) {
    if (!ok) failures++;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// On Windows, child.kill() sends SIGTERM, which node does not implement — the
// server survives and so does the Python daemon it spawned, leaving port 3001
// held by an orphan until the next reboot. taskkill /T walks the whole tree.
// spawnSync, because process.exit() follows immediately.
function killTree(child) {
    if (!child.pid || child.exitCode !== null) return;
    if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
}

const server = spawn(process.execPath, ['server.js'], {
    cwd: API_DIR,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PORT: String(PORT) },
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d.toString(); });
server.stderr.on('data', d => { serverLog += d.toString(); });

async function waitFor(predicate, timeoutMs, label) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            if (await predicate()) return true;
        } catch { /* keep waiting */ }
        await sleep(500);
    }
    console.log(`    (timed out waiting for ${label})`);
    return false;
}

async function get(pathname) {
    const r = await fetch(`${BASE}${pathname}`);
    return { status: r.status, body: await r.json() };
}

async function post(pathname, payload) {
    const r = await fetch(`${BASE}${pathname}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json() };
}

function checkBoundaries(label, body) {
    const b = body.word_boundaries;
    if (!Array.isArray(b) || b.length === 0) {
        check(`${label}: word_boundaries present`, false, 'missing or empty');
        return;
    }
    let ok = b[0].start === 0 && b[b.length - 1].end === body.totalFrames;
    let why = ok ? '' : `0..${b[b.length - 1].end} vs totalFrames ${body.totalFrames}`;
    for (let i = 0; i + 1 < b.length; i++) {
        if (b[i].end !== b[i + 1].start) { ok = false; why = `gap at ${b[i].word}`; }
    }
    check(`${label}: boundaries tile [0, totalFrames)`, ok, why);
}

(async () => {
    try {
        const up = await waitFor(async () => (await fetch(`${BASE}/api/health`)).ok, 30000, 'server');
        check('server starts and answers /api/health', up);
        if (!up) throw new Error('server never came up');

        // The daemon needs a moment to import MediaPipe and scan the data dirs.
        await waitFor(() => serverLog.includes('SignAnimator Daemon Ready'), 180000, 'daemon ready');
        check('animator daemon reports ready',
            serverLog.includes('SignAnimator Daemon Ready'),
            (serverLog.match(/SignAnimator Daemon Ready[^\n]*/) || [''])[0]);

        // ── /api/available-words ──
        const t0 = Date.now();
        const avail = await get('/api/available-words');
        const availMs = Date.now() - t0;
        check('available-words answers ok', avail.body.status === 'ok', `HTTP ${avail.status}`);
        // The old handler spawned python + MediaPipe per request: 5-10 s. Serving a
        // static export has to be an order of magnitude faster than that.
        check('available-words is not spawning Python', availMs < 1000, `${availMs}ms`);
        check('available-words is tiered and non-trivial',
            (avail.body.counts?.total || 0) > 300 && (avail.body.counts?.ready || 0) > 100,
            JSON.stringify(avail.body.counts));
        check('available-words entries carry tier + source',
            Array.isArray(avail.body.entries) &&
            avail.body.entries.every(e => e.english && e.tier && e.source),
            `${avail.body.entries?.length} entries`);

        const ready = await get('/api/available-words?tier=ready');
        check('tier=ready filters out the download tier',
            ready.body.words.length === avail.body.counts.ready,
            `${ready.body.words.length} vs ${avail.body.counts.ready}`);

        // ── /api/dictionary-words ──
        const dict = await get('/api/dictionary-words');
        check('dictionary-words answers ok', dict.body.status === 'ok', `HTTP ${dict.status}`);
        check('every dictionary row has a tier',
            dict.body.words.every(w => ['ready', 'fetch', 'unavailable'].includes(w.tier)),
            JSON.stringify(dict.body.counts));
        check('dictionary is the full list, not a 7-word sample',
            dict.body.total > 1500, `${dict.body.total} rows`);
        check('some rows are playable',
            (dict.body.counts.ready || 0) > 100, JSON.stringify(dict.body.counts));

        const renderable = await get('/api/dictionary-words?renderable=1');
        const unavailable = dict.body.counts.unavailable || 0;
        // The invariant is that the filter excludes the unavailable tier — not that
        // it shrinks the list. Once every gloss became fetchable the unavailable
        // tier emptied, so an assertion on a smaller count fails for the right
        // reason and would push someone to "fix" a filter that works.
        check('renderable=1 drops the unavailable rows',
            renderable.body.words.every(w => w.tier !== 'unavailable') &&
            renderable.body.total === dict.body.total - unavailable,
            `${renderable.body.total} of ${dict.body.total}, ${unavailable} unavailable`);

        // WLASL-only vocabulary has no dictionary row; without the extras join the
        // dictionary hides signs that do work.
        const dictEnglish = new Set(dict.body.words.map(w => (w.english || '').toLowerCase()));
        const missing = (avail.body.entries || [])
            .filter(e => !dictEnglish.has((e.english || '').toLowerCase()) &&
                         !dictEnglish.has((e.gloss || '').toLowerCase()));
        check('every renderable word appears in the dictionary list',
            missing.length === 0,
            missing.length ? missing.slice(0, 8).map(m => m.english).join(' ') : '');

        // ── /api/text-to-sign, landmarks mode ──
        const sentence = 'انا عايز ميه';
        const lm = await post('/api/text-to-sign', { sentence, mode: 'landmarks' });
        check('landmarks request succeeds', lm.body.status === 'ok',
            lm.body.message || `HTTP ${lm.status}`);
        check('landmarks response carries frames',
            Array.isArray(lm.body.frames) && lm.body.frames.length === lm.body.totalFrames,
            `${lm.body.frames?.length} frames / totalFrames ${lm.body.totalFrames}`);
        check('landmark frames are structured joints',
            lm.body.frames?.[0]?.pose?.length === 33 &&
            lm.body.frames?.[0]?.left_hand?.length === 21,
            JSON.stringify(Object.keys(lm.body.frames?.[0] || {})));
        checkBoundaries('landmarks', lm.body);
        check('landmarks response carries word_mappings',
            Array.isArray(lm.body.word_mappings) && lm.body.word_mappings.length > 0,
            JSON.stringify((lm.body.word_mappings || []).map(m => `${m.input}:${m.status}`)));
        check('Arabic labels are attached to each sign',
            (lm.body.word_boundaries || []).every(b => b.arabic),
            JSON.stringify((lm.body.word_boundaries || []).map(b => [b.arabic, b.word])));

        // ── Repeat request: the dedup leak left this pending forever ──
        const t1 = Date.now();
        const again = await post('/api/text-to-sign', { sentence, mode: 'landmarks' });
        check('repeat landmarks request answers', again.body.status === 'ok',
            `${Date.now() - t1}ms`);
        check('repeat is the same timeline', again.body.totalFrames === lm.body.totalFrames,
            `${again.body.totalFrames} vs ${lm.body.totalFrames}`);

        // Two concurrent identical requests: the second one waits on the first.
        const [a, b] = await Promise.all([
            post('/api/text-to-sign', { sentence: 'مدرستنا', mode: 'landmarks' }),
            post('/api/text-to-sign', { sentence: 'مدرستنا', mode: 'landmarks' }),
        ]);
        check('concurrent identical requests both answer',
            a.body.status === 'ok' && b.body.status === 'ok',
            `${a.body.status}/${b.body.status}`);
        check('deduped responses match',
            a.body.totalFrames === b.body.totalFrames,
            `${a.body.totalFrames} vs ${b.body.totalFrames}`);

        // ── Sprite mode still agrees with landmarks ──
        const sp = await post('/api/text-to-sign', { sentence });
        check('sprite request succeeds', sp.body.status === 'ok',
            sp.body.message || `HTTP ${sp.status}`);
        check('sprite mode is not served the landmarks payload',
            !sp.body.frames && !!sp.body.spriteUrl,
            `spriteUrl=${sp.body.spriteUrl} frames=${sp.body.frames?.length}`);
        check('both modes agree on totalFrames',
            sp.body.totalFrames === lm.body.totalFrames,
            `sprite=${sp.body.totalFrames} landmarks=${lm.body.totalFrames}`);
        check('both modes agree on word_boundaries',
            JSON.stringify(sp.body.word_boundaries) === JSON.stringify(lm.body.word_boundaries));
        const cells = (sp.body.spriteCols || 0) * (sp.body.spriteRows || 0);
        check('sprite grid has no wasted row',
            cells >= sp.body.totalFrames && cells - sp.body.totalFrames < sp.body.spriteCols,
            `${sp.body.spriteCols}x${sp.body.spriteRows}=${cells} for ${sp.body.totalFrames}`);

        // ── Unsignable input is reported, not silently dropped ──
        const junk = await post('/api/text-to-sign', { sentence: 'زقزقة بلبل', mode: 'landmarks' });
        check('unsignable sentence reports which words failed',
            Array.isArray(junk.body.word_mappings) && junk.body.word_mappings.length > 0,
            JSON.stringify((junk.body.word_mappings || [])
                .map(m => `${m.input}:${m.status}`)));

        // ── Drift diagnostic ──
        const vs = await get('/api/vocab-status');
        check('vocab-status compares file against daemon',
            vs.body.status === 'ok' && vs.body.daemon === 'ok',
            `daemon=${vs.body.daemon}`);
        check('exported word list is not stale', vs.body.stale === false,
            vs.body.stale ? `${vs.body.hint} (${(vs.body.missingFromFile || []).slice(0, 6)})` : '');
    } catch (e) {
        console.log(`[FAIL] harness error — ${e.message}`);
        failures++;
    } finally {
        killTree(server);
        console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
        if (failures) {
            console.log('\n─── server log tail ───');
            console.log(serverLog.split('\n').slice(-25).join('\n'));
        }
        process.exit(failures ? 1 : 0);
    }
})();
