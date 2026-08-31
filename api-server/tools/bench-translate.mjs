/**
 * Before/after latency and coverage for /api/text-to-sign.
 *
 *   node tools/bench-translate.mjs                 # both phases, spawns its own servers
 *   node tools/bench-translate.mjs --url http://127.0.0.1:3001 --phase after
 *   node tools/bench-translate.mjs --json bench.json --repeats 5
 *
 * The requirement this answers is "the after must be less or same". Taking that
 * literally needs two runs of the same sentences against the same machine, and
 * the "before" here is this code with the NLP layer switched off — no key, so
 * every sentence goes word-by-word exactly as it did before the layer existed —
 * rather than an old checkout. Same animator, same clips, same disk: the only
 * difference between the two columns is the thing being judged.
 *
 * Each phase gets its own animations directory and its own gloss cache, for two
 * reasons. A cold measurement has to be genuinely cold, and the second phase
 * would otherwise inherit the first one's rendered frames and look instant for
 * the wrong reason. And the user's real cache under public/animations is left
 * exactly as it was — this tool never clears it. The phases also run strictly one
 * at a time: leaving the first server up meant a second MediaPipe daemon, and a
 * background clip download, competing for the machine with the phase being judged.
 *
 * What is asserted, and what is only reported:
 *
 *   warm            asserted.  The repeat of a sentence the server has already
 *                              animated. This is the path a user is on most of
 *                              the time and the one the caches exist for.
 *   cold, less the  asserted.  A Groq round trip is real time the word-by-word
 *   gloss time                 path never spent; charging it to "the animation
 *                              got slower" would make this a referendum on the
 *                              network. Read from /api/status either side of each
 *                              sentence's own request, and subtracted from that
 *                              sentence, so what is compared is a median of
 *                              differences rather than a median minus a mean.
 *                              Both the raw and the adjusted numbers are printed.
 *   raw cold        reported.  Shown so nothing is hidden by the line above.
 *   coverage        asserted.  Words actually signed. A run that is faster
 *                              because it signed less is not faster, and the
 *                              paraphrase layer is supposed to sign strictly
 *                              more, so a drop here fails the run.
 *
 * Cold is one sample per sentence by definition, so its group figure is the
 * median across the sentences. Warm is measured --repeats times per sentence and
 * the group figure is the median of all of them. Medians, not means, because one
 * daemon hiccup should not decide the verdict. A regression has to clear both the
 * percentage allowance and an absolute floor, because a warm cache hit is a few
 * milliseconds and two runs of identical code differ by half of that.
 *
 * The word groups are read from /api/available-words rather than hardcoded, so
 * the "already downloaded" and "not downloaded yet" sets stay true as data is
 * added — including the words the exported file still mislabels, which get their
 * own group precisely because that was the reported bug.
 *
 * The one way this comparison can lie is the after phase never reaching Groq:
 * no key, every model cooling, a dead link. Then both columns measure the
 * offline rule engine and the run passes having proved nothing. /api/status
 * reports which path answered each sentence, and the verdict block refuses to
 * call the comparison meaningful when nothing came from the network.
 *
 * Needs the real animator daemon, so it runs where the animator runs.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = path.resolve(HERE, '..');

// ── Options ───────────────────────────────────────────────────────────────────

function parseArgs(argv) {
    const opt = {
        url: null, phases: ['before', 'after'], repeats: 3, tolerance: 0.15,
        groups: null, json: null, keep: false, timeout: 90000, boot: 120000,
        words: 6, quiet: false, floor: 25,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = () => argv[++i];
        if (a === '--url') opt.url = next();
        else if (a === '--phase') opt.phases = [next()];
        else if (a === '--phases') opt.phases = next().split(',').map(s => s.trim());
        else if (a === '--repeats') opt.repeats = Math.max(1, Number(next()) || 3);
        else if (a === '--tolerance') opt.tolerance = Math.max(0, Number(next()) || 0);
        else if (a === '--floor') opt.floor = Math.max(0, Number(next()) || 0);
        else if (a === '--group') opt.groups = next().split(',').map(s => s.trim());
        else if (a === '--json') opt.json = next();
        else if (a === '--words') opt.words = Math.max(1, Number(next()) || 6);
        else if (a === '--timeout') opt.timeout = Number(next()) || 90000;
        else if (a === '--boot') opt.boot = Number(next()) || 120000;
        else if (a === '--keep') opt.keep = true;
        else if (a === '--quiet') opt.quiet = true;
        else if (a === '--help' || a === '-h') { usage(); process.exit(0); }
        else { console.error(`unknown option: ${a}`); usage(); process.exit(2); }
    }
    // A typo'd phase name is worth refusing rather than running. "befor" would
    // spawn a server with the key still loaded and label its column "before", so
    // both columns would measure the NLP path, agree closely, and pass — the
    // failure mode this tool exists to rule out.
    const bad = opt.phases.filter(p => p !== 'before' && p !== 'after');
    if (bad.length) {
        console.error(`unknown phase(s): ${bad.join(', ')} — expected before and/or after`);
        process.exit(2);
    }
    return opt;
}

function usage() {
    console.log(`
  --url URL        measure an already-running server instead of spawning one
                   (implies a single phase; pass --phase to name it)
  --phase NAME     one of before | after
  --phases a,b     which phases to run                     [before,after]
  --repeats N      warm measurements per sentence           [3]
  --tolerance F    allowed regression, e.g. 0.15 = 15%      [0.15]
  --floor MS       ignore regressions smaller than this     [25]
  --group a,b      only these groups
  --words N        sentence length for the generated groups [6]
  --json FILE      write the full record, for diffing later
  --timeout MS     per-request timeout                      [90000]
  --boot MS        how long to wait for a spawned server     [120000]
  --keep           leave the temporary cache directories behind
  --quiet          table and verdict only
`);
}

// ── HTTP ──────────────────────────────────────────────────────────────────────

async function getJson(url, timeout = 10000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
        const r = await fetch(url, { signal: ctrl.signal });
        return r.ok ? await r.json() : null;
    } catch { return null; } finally { clearTimeout(t); }
}

/**
 * One measured request. Returns {ms, bytes, ok, body} — never throws.
 *
 * The clock stops when the last byte of the response has arrived, before the
 * body is parsed. A landmarks payload is a few megabytes of coordinates, and
 * JSON.parse of it is this tool's cost, not the server's; leaving it inside the
 * timer would make every group partly a measurement of the harness.
 */
async function timedPost(url, body, timeout) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    const started = process.hrtime.bigint();
    try {
        const r = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: ctrl.signal,
        });
        const text = await r.text();
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        let json = null;
        try { json = JSON.parse(text); } catch { /* reported as not ok below */ }
        return {
            ms, bytes: Buffer.byteLength(text),
            ok: r.ok && json && json.status !== 'error',
            body: json,
        };
    } catch (e) {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        return { ms, bytes: 0, ok: false, body: { error: e.name === 'AbortError' ? 'timeout' : e.message } };
    } finally { clearTimeout(t); }
}

// ── The server under test ─────────────────────────────────────────────────────

/**
 * A port nothing is using.
 *
 * Picking one at random and hoping was a silent-corruption bug rather than a
 * flake: server.js has no 'error' listener on app.listen and swallows
 * uncaughtException, so on EADDRINUSE the child stays alive and never listens.
 * The readiness probe then succeeds against whatever *was* on that port — in the
 * worst case the previous phase's server, with its key state and its warm cache —
 * and the run reports one server's numbers under the other's name.
 *
 * Binding it ourselves first is the only way to know, so that is what this does;
 * the listener is released immediately, which leaves a window of milliseconds
 * instead of a run-long assumption.
 */
async function freePort(from = 4700, tries = 40) {
    for (let i = 0; i < tries; i++) {
        const port = from + Math.floor(Math.random() * 200);
        const usable = await new Promise(resolve => {
            const probe = net.createServer();
            probe.once('error', () => resolve(false));
            probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
        });
        if (usable) return port;
    }
    throw new Error(`no free port in ${from}-${from + 199}`);
}

/**
 * Boot a server for one phase, with its own caches.
 *
 * `before` means the NLP layer off: GROQ_API_KEY empty, which sends every
 * sentence down the word-by-word path that existed before it. Nothing else
 * differs — same animator, same landmark files, same port range.
 *
 * The animations directory and the gloss cache are per-phase temp dirs. Cold has
 * to be cold, the second phase must not inherit the first one's rendered frames,
 * and the user's real cache under public/animations is none of this tool's
 * business.
 */
async function spawnServer(phase, opt) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `bench-${phase}-`));
    const port = await freePort();
    const env = {
        ...process.env,
        PORT: String(port),
        SIGNAI_ANIMATIONS_DIR: path.join(root, 'animations'),
        GLOSS_CACHE_DIR: path.join(root, 'gloss'),
    };
    if (phase === 'before') env.GROQ_API_KEY = '';

    fs.mkdirSync(env.SIGNAI_ANIMATIONS_DIR, { recursive: true });
    fs.mkdirSync(env.GLOSS_CACHE_DIR, { recursive: true });

    const proc = spawn(process.execPath, ['server.js'], {
        cwd: API_DIR, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log = [];
    const keep = chunk => { log.push(String(chunk)); if (log.length > 200) log.shift(); };
    proc.stdout.on('data', keep);
    proc.stderr.on('data', keep);
    // A spawn failure arrives as an event, not a throw. Unhandled it becomes an
    // uncaught exception that escapes main()'s finally, leaking the other phase's
    // server and both temp trees.
    let spawnError = null;
    proc.on('error', e => { spawnError = e; });

    const url = `http://127.0.0.1:${port}`;

    /**
     * Stop the server and take its caches with it.
     *
     * Waits for the process to actually go. SIGTERM on Windows is
     * TerminateProcess, and server.js's shutdown handler never runs there and
     * would not reap the Python animator daemon anyway — so the escalation is not
     * belt-and-braces, it is the path that gets taken. Deleting the tree before
     * the daemon has closed its files is how each run left multi-megabyte
     * landmarks directories behind in the temp folder.
     */
    const dispose = async () => {
        if (proc.exitCode === null && proc.signalCode === null) {
            const gone = new Promise(done => proc.once('exit', done));
            try { proc.kill('SIGTERM'); } catch { /* already gone */ }
            const timedOut = await Promise.race([
                gone.then(() => false),
                new Promise(r2 => setTimeout(() => r2(true), 8000)),
            ]);
            if (timedOut) {
                if (process.platform === 'win32') {
                    // /T because the animator daemon is a child of it.
                    try {
                        spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'],
                            { stdio: 'ignore' });
                    } catch { /* nothing else to try */ }
                } else {
                    try { proc.kill('SIGKILL'); } catch { /* nothing else to try */ }
                }
                await Promise.race([gone, new Promise(r2 => setTimeout(r2, 3000))]);
            }
        }
        if (!opt.keep) {
            try {
                fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
            } catch { /* a leftover temp dir is not worth failing a run over */ }
        }
    };

    // Two stages, because they fail differently. Express answering means the
    // process is alive and on the right port; one real translation means the
    // animator daemon has finished importing MediaPipe, which is the part that
    // would otherwise land inside the first measured request. Polling /api/health
    // first also avoids piling up abandoned animation requests behind a probe that
    // keeps timing out.
    const deadline = Date.now() + opt.boot;
    let listening = false;
    while (Date.now() < deadline) {
        if (spawnError) {
            await dispose();
            throw new Error(`${phase}: could not start server.js — ${spawnError.message}`);
        }
        if (proc.exitCode !== null) {
            await dispose();
            throw new Error(`${phase}: server exited with ${proc.exitCode}\n${log.join('')}`);
        }
        const health = await getJson(`${url}/api/health`, 2000);
        if (health && health.ok) { listening = true; break; }
        await new Promise(r2 => setTimeout(r2, 400));
    }
    if (!listening) {
        await dispose();
        throw new Error(`${phase}: nothing listening on ${port} within ${opt.boot}ms\n${log.join('')}`);
    }

    // The key state is the whole difference between the two columns, so it is
    // checked rather than assumed. A `before` server reporting the layer as
    // enabled means either the empty GROQ_API_KEY did not take or this is not the
    // server we just started — and both of those produce two after phases that
    // agree beautifully and prove nothing.
    const snap = await glossSnapshot(url);
    if (phase === 'before' && snap && snap.enabled) {
        await dispose();
        throw new Error('before: the server still reports the NLP layer as enabled, so ' +
            'this column would not be a baseline. Either GROQ_API_KEY survived being ' +
            `cleared, or something else is answering on ${port}.`);
    }

    const probeDeadline = Math.max(deadline, Date.now() + 60000);
    let ready = false;
    while (Date.now() < probeDeadline) {
        const r = await timedPost(`${url}/api/text-to-sign`,
            { sentence: 'hello', mode: 'landmarks', literal: true },
            Math.min(opt.timeout, 45000));
        if (r.ok) { ready = true; break; }
        if (proc.exitCode !== null) break;
        await new Promise(r2 => setTimeout(r2, 1000));
    }
    if (!ready) {
        await dispose();
        throw new Error(`${phase}: server never animated anything\n${log.join('')}`);
    }
    return { url, dispose, log, port };
}

/** Use a server somebody else started. Its caches are whatever they already are. */
async function attachServer(url, opt) {
    const health = await getJson(`${url}/api/health`);
    if (!health || !health.ok) throw new Error(`no server answering at ${url}`);
    const probe = await timedPost(`${url}/api/text-to-sign`,
        { sentence: 'hello', mode: 'landmarks', literal: true }, opt.timeout);
    if (!probe.ok) throw new Error(`server at ${url} cannot animate: ${JSON.stringify(probe.body)}`);
    return { url, dispose: async () => {}, log: [], attached: true };
}

// ── What gets measured ────────────────────────────────────────────────────────

/**
 * Build the sentence groups from the server's own vocabulary.
 *
 * Hardcoding words would rot: every clip added moves a word from one tier to the
 * other, and the group that matters most — the ones the exported file mislabels —
 * is by definition whatever the daemon corrected on the way up, which changes
 * every time somebody runs export_renderable.py.
 *
 * Sentences are built from a shuffle with a fixed seed, so two runs compare the
 * same text while the choice is not quietly biased toward the alphabet's start.
 */
function buildGroups(entries, corrected, opt) {
    let seed = 20260828;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const shuffled = arr => {
        const a = [...arr];
        for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(rand() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    };

    const ready = entries.filter(e => e.tier === 'ready' && !e.english.includes(' '));
    const fetchy = entries.filter(e => e.tier === 'fetch' && !e.english.includes(' '));
    const phrases = entries.filter(e => e.english.includes(' ') && e.tier === 'ready');
    const withArabic = ready.filter(e => Array.isArray(e.arabic) && e.arabic.length);
    const readyNames = new Set(ready.map(e => e.english));

    const chunk = (list, size, count, pick = e => e.english) => {
        const out = [];
        const pool = shuffled(list);
        for (let i = 0; i + size <= pool.length && out.length < count; i += size) {
            out.push(pool.slice(i, i + size).map(pick).join(' '));
        }
        return out;
    };

    const groups = [];
    const add = (name, why, sentences, body = {}) => {
        if (sentences.length) groups.push({ name, why, sentences, body });
    };

    add('single-ready', 'one downloaded word — the path a dictionary click takes',
        shuffled(ready).slice(0, 5).map(e => e.english));
    add('literal-lookup', 'the same words as literal lookups, which must never call out',
        shuffled(ready).slice(0, 5).map(e => e.english), { literal: true });
    add('phrase', 'a multi-word vocabulary entry, which stays one sign',
        shuffled(phrases).slice(0, 3).map(e => e.english));
    add('sentence-english', `${opt.words} downloaded words — where the gloss layer reorders`,
        chunk(ready, opt.words, 4));
    add('sentence-arabic', 'the same length in Arabic, which also asks for labels back',
        chunk(withArabic, opt.words, 4, e => e.arabic[0]));

    // The reported bug, as a group: words whose clips were already on disk while
    // the exported file went on calling them a download. If reconcile is working
    // these animate like any other ready word; if it regresses they will not.
    const mislabeled = (corrected || []).filter(w => readyNames.has(w));
    add('was-mislabeled', 'downloaded, but the exported file called them a fetch',
        mislabeled.length >= 2
            ? chunk(mislabeled.map(w => ({ english: w })), Math.min(opt.words, mislabeled.length), 2)
            : mislabeled);

    // Not a latency group so much as a guard: acquisition is supposed to happen on
    // a background queue. If it ever starts blocking a request, this is where it
    // shows, because these are the words that trigger it.
    add('not-downloaded', 'words with no clip yet — the acquire queue must not block',
        chunk(fetchy, Math.min(3, opt.words), 3));

    add('long', 'three times the length, the worst case for both layers',
        chunk(ready, opt.words * 3, 1));

    return opt.groups ? groups.filter(g => opt.groups.includes(g.name)) : groups;
}

const median = xs => {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Signed words in a response, whichever mode answered. */
function coverageOf(body) {
    if (!body) return { signed: 0, skipped: 0, frames: 0 };
    const words = Array.isArray(body.words) ? body.words.length : 0;
    const skipped = Array.isArray(body.skipped) ? body.skipped.length : 0;
    return { signed: words, skipped, frames: Number(body.totalFrames) || 0 };
}

// ── Running one phase ─────────────────────────────────────────────────────────

/**
 * Cumulative gloss counters, or null if the server did not answer.
 *
 * Null rather than zeros, because zeros are indistinguishable from "the layer did
 * nothing", and a dropped read would then be silently reported as a real
 * measurement — one missed call at the wrong moment made the subtraction the
 * server's entire lifetime total, which clamps the whole cold column to zero.
 */
async function glossSnapshot(url) {
    const s = await getJson(`${url}/api/status`);
    const c = s && s.gloss && s.gloss.calls;
    if (!c) return null;
    return {
        enabled: !!(s.gloss && s.gloss.enabled),
        totalMs: c.totalMs || 0,
        calls: c.calls || 0,
        bySource: c.bySource || {},
    };
}

/**
 * Subtract each sentence's own gloss cost from its own cold time.
 *
 * Both halves of this matter. A group total divided by the sentence count is a
 * mean, and `median(cold) - mean(gloss)` is not `median(cold - gloss)` once gloss
 * time ranges from 0ms on a fast path to the whole budget on a fallback — the
 * error runs toward "after looks faster", which is the direction that turns a
 * regression into a pass. And an unmeasurable cost is charged in full to the
 * animation rather than guessed at, because that can only make the after column
 * look slower, which is the safe way for a regression detector to be wrong.
 */
function netCold(coldMs, glossMs) {
    return coldMs.map((c, i) => {
        const g = glossMs[i];
        return Math.max(0, c - (typeof g === 'number' ? g : 0));
    });
}

/**
 * Every sentence in every group, cold once then warm --repeats times.
 *
 * The gloss counters are read either side of the cold request, not either side of
 * the group. Bracketing the group charged the warm repeats' gloss time to the
 * cold sentences: warm is normally a cache hit costing nothing, but a sentence
 * whose gloss falls back is re-derived on every repeat, so a single flaky sentence
 * could make the subtraction bigger than cold itself — clamping the column to
 * zero and switching off the cold assertion in precisely the run that needed it.
 */
async function runPhase(phase, server, groups, opt) {
    const out = { phase, groups: {}, gloss: null };
    const before = await glossSnapshot(server.url);

    for (const group of groups) {
        const g = {
            name: group.name, why: group.why, sentences: group.sentences.length,
            cold: [], warm: [], bytes: [], glossEach: [], signed: 0, skipped: 0, frames: 0,
            failures: [], glossMs: 0, unmeasured: 0,
        };

        for (const sentence of group.sentences) {
            const body = { sentence, mode: 'landmarks', ...group.body };
            const s0 = await glossSnapshot(server.url);
            const cold = await timedPost(`${server.url}/api/text-to-sign`, body, opt.timeout);
            const s1 = await glossSnapshot(server.url);
            if (!cold.ok) {
                g.failures.push({ sentence, why: (cold.body && (cold.body.error || cold.body.message)) || 'failed' });
                continue;
            }
            g.cold.push(cold.ms);
            g.bytes.push(cold.bytes);
            const glossMs = (s0 && s1) ? Math.max(0, s1.totalMs - s0.totalMs) : null;
            if (glossMs === null) g.unmeasured += 1;
            g.glossEach.push(glossMs);
            const cov = coverageOf(cold.body);
            g.signed += cov.signed; g.skipped += cov.skipped; g.frames += cov.frames;

            for (let i = 0; i < opt.repeats; i++) {
                const warm = await timedPost(`${server.url}/api/text-to-sign`, body, opt.timeout);
                if (warm.ok) g.warm.push(warm.ms);
                else g.failures.push({ sentence, why: 'warm request failed' });
            }
            if (!opt.quiet) {
                process.stdout.write(
                    `  ${phase}/${group.name}: ${String(sentence).slice(0, 34).padEnd(34)} ` +
                    `cold ${cold.ms.toFixed(0).padStart(6)}ms  ` +
                    `warm ${median(g.warm.slice(-opt.repeats)).toFixed(0).padStart(5)}ms\n`);
            }
        }

        const measured = g.glossEach.filter(n => typeof n === 'number');
        g.glossMs = measured.reduce((a2, b2) => a2 + b2, 0);
        g.coldMedian = median(g.cold);
        g.warmMedian = median(g.warm);
        g.bytesMedian = median(g.bytes);
        // Payload per frame, not per response: the gloss layer changes how many
        // words get signed, so responses legitimately differ in length. This is
        // the number that should not move — the interpolation work was deliberately
        // put in the browser so the wire format stayed exactly as it was.
        g.bytesPerFrame = g.frames ? Math.round(g.bytes.reduce((a2, b2) => a2 + b2, 0) / g.frames) : 0;
        g.glossPerSentence = median(measured);
        g.coldAdjusted = median(netCold(g.cold, g.glossEach));
        out.groups[group.name] = g;
    }

    const after = await glossSnapshot(server.url);
    const unmeasured = Object.values(out.groups).reduce((n, g) => n + g.unmeasured, 0);
    out.gloss = (before && after) ? {
        enabled: after.enabled,
        calls: after.calls - before.calls,
        totalMs: after.totalMs - before.totalMs,
        bySource: Object.fromEntries(
            Object.keys(after.bySource).map(k =>
                [k, (after.bySource[k] || 0) - (before.bySource[k] || 0)])
                .filter(([, n]) => n > 0)),
        unmeasured,
    } : { enabled: false, calls: 0, totalMs: 0, bySource: {}, unmeasured, unknown: true };
    return out;
}

// ── Reporting ─────────────────────────────────────────────────────────────────

const ms = n => (n >= 1000 ? `${(n / 1000).toFixed(2)}s` : `${n.toFixed(0)}ms`);
const kb = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.round(n / 1024)}KB`);

function delta(before, after) {
    if (!before) return '   —  ';
    const pct = ((after - before) / before) * 100;
    const sign = pct > 0 ? '+' : '';
    return `${sign}${pct.toFixed(0)}%`.padStart(6);
}

function printTable(runs, opt) {
    const [a, b] = runs;
    console.log('');
    if (!b) {
        console.log(`${'group'.padEnd(18)} ${'cold'.padStart(8)} ${'gloss'.padStart(8)} ` +
                    `${'warm'.padStart(8)} ${'signed'.padStart(7)} ${'skipped'.padStart(8)} ` +
                    `${'payload'.padStart(9)} ${'B/frame'.padStart(8)}`);
        console.log('─'.repeat(83));
        for (const g of Object.values(a.groups)) {
            console.log(`${g.name.padEnd(18)} ${ms(g.coldMedian).padStart(8)} ` +
                `${ms(g.glossPerSentence).padStart(8)} ${ms(g.warmMedian).padStart(8)} ` +
                `${String(g.signed).padStart(7)} ${String(g.skipped).padStart(8)} ` +
                `${kb(g.bytesMedian).padStart(9)} ${String(g.bytesPerFrame).padStart(8)}`);
        }
        return;
    }
    console.log(`${''.padEnd(18)} ${'cold'.padStart(19)}   ${'cold less gloss'.padStart(19)}   ` +
                `${'warm'.padStart(19)}   ${'signed'.padStart(11)}`);
    console.log(`${'group'.padEnd(18)} ${'before'.padStart(8)} ${'after'.padStart(8)} ${'Δ'.padStart(6)}  ` +
                `${'before'.padStart(8)} ${'after'.padStart(8)} ${'Δ'.padStart(6)}  ` +
                `${'before'.padStart(8)} ${'after'.padStart(8)} ${'Δ'.padStart(6)}  ` +
                `${'bef'.padStart(4)} ${'aft'.padStart(4)}`);
    console.log('─'.repeat(112));
    for (const name of Object.keys(a.groups)) {
        const x = a.groups[name], y = b.groups[name];
        if (!y) continue;
        console.log(
            `${name.padEnd(18)} ${ms(x.coldMedian).padStart(8)} ${ms(y.coldMedian).padStart(8)} ` +
            `${delta(x.coldMedian, y.coldMedian)}  ` +
            `${ms(x.coldAdjusted).padStart(8)} ${ms(y.coldAdjusted).padStart(8)} ` +
            `${delta(x.coldAdjusted, y.coldAdjusted)}  ` +
            `${ms(x.warmMedian).padStart(8)} ${ms(y.warmMedian).padStart(8)} ` +
            `${delta(x.warmMedian, y.warmMedian)}  ` +
            `${String(x.signed).padStart(4)} ${String(y.signed).padStart(4)}`);
    }
}

/**
 * Pass or fail, and whether the comparison was worth making.
 *
 * Two runs of the offline rule engine agree with each other perfectly and prove
 * nothing, so "did anything reach Groq" is checked first and reported as
 * inconclusive rather than as a pass.
 */
function verdict(runs, opt) {
    const [a, b] = runs;
    const problems = [];
    const notes = [];

    for (const run of runs) {
        for (const g of Object.values(run.groups)) {
            if (g.failures.length) {
                problems.push(`${run.phase}/${g.name}: ${g.failures.length} request(s) failed` +
                    ` — ${g.failures[0].why}`);
            }
        }
    }

    if (b) {
        // The baseline's whole job is to be this code with the layer off. If it
        // reports the layer as on, the two columns measured the same path: they will
        // agree closely, nothing will look like a regression, and the run will pass
        // having compared nothing. Spawned servers are checked at boot, but an
        // attached --url server or a reversed --phases cannot be.
        if (a.gloss.enabled) {
            problems.push('the before phase reports the NLP layer as enabled, so it is not a ' +
                'baseline — both columns measured the same code path');
        }
        // A percentage on a 4ms cache hit is noise wearing a suit: two runs of
        // identical code differ by 2ms and that reads as +50%. A regression has to
        // clear both the percentage and an absolute floor to count.
        const worse = (x2, y2, mult = 1) =>
            x2 > 0 && y2 > x2 * (1 + opt.tolerance * mult) && y2 - x2 >= opt.floor;

        for (const name of Object.keys(a.groups)) {
            const x = a.groups[name], y = b.groups[name];
            if (!y) continue;
            if (worse(x.warmMedian, y.warmMedian)) {
                problems.push(`${name}: warm ${ms(x.warmMedian)} → ${ms(y.warmMedian)} ` +
                    `(${delta(x.warmMedian, y.warmMedian).trim()}, over the ${(opt.tolerance * 100).toFixed(0)}% allowance)`);
            }
            // Cold gets twice the allowance: it is one sample per sentence and it
            // includes a real render, so it is the noisy column by construction.
            if (worse(x.coldAdjusted, y.coldAdjusted, 2)) {
                problems.push(`${name}: cold less gloss ${ms(x.coldAdjusted)} → ${ms(y.coldAdjusted)} ` +
                    `(${delta(x.coldAdjusted, y.coldAdjusted).trim()})`);
            }
            if (y.signed < x.signed) {
                problems.push(`${name}: signs fewer words than before, ${x.signed} → ${y.signed}` +
                    ' — a faster run that signs less is not faster');
            }
            if (y.signed > x.signed) {
                notes.push(`${name}: signs ${y.signed - x.signed} more word(s) than the word-by-word path`);
            }
            if (x.bytesPerFrame && y.bytesPerFrame &&
                Math.abs(y.bytesPerFrame - x.bytesPerFrame) > x.bytesPerFrame * 0.05) {
                notes.push(`${name}: wire format moved, ${x.bytesPerFrame} → ${y.bytesPerFrame} ` +
                    'bytes per frame — the payload was supposed to stay as it was');
            }
        }
    }

    const reached = b && Object.keys(b.gloss.bySource).some(k => k === 'groq');
    console.log('');
    if (b) {
        console.log(`gloss calls  before ${a.gloss.calls} ${JSON.stringify(a.gloss.bySource)}`);
        console.log(`             after  ${b.gloss.calls} ${JSON.stringify(b.gloss.bySource)}`);
        const blind = (a.gloss.unmeasured || 0) + (b.gloss.unmeasured || 0);
        if (blind) {
            notes.push(`${blind} sentence(s) had no readable gloss cost, so their whole ` +
                'cold time is charged to the animation — the after column reads slower ' +
                'than it was, not faster');
        }
        if (!reached) {
            console.log('');
            console.log('INCONCLUSIVE — nothing in the after phase reached Groq, so both');
            console.log('columns measured the offline rule engine.');
            if (b.gloss.unknown) {
                console.log('  /api/status did not answer, so which path was taken is unknown.');
            } else if (b.gloss.enabled) {
                // "rules" covers both no-key and key-but-the-call-failed, so the
                // count alone cannot say which happened. glossStatus knows.
                console.log('  The key is loaded, so the calls themselves failed: no network from this'
                    + '\n  host, every model cooling off, or the models list unreachable.'
                    + '\n  /api/status reports the last error.');
            } else {
                console.log('  No key is loaded. Put GROQ_API_KEY in api-server/.env.');
            }
            if (b.gloss.bySource['rules-cache']) {
                console.log('  Some sentences were served a cached fallback, which is a replay of');
                console.log('  the rule engine and not a model answer either.');
            }
        }
    }
    for (const n of notes) console.log(`  note: ${n}`);
    if (problems.length) {
        console.log('');
        for (const p of problems) console.log(`  ${p}`);
        console.log(`\n${problems.length} PROBLEM(S)`);
        return 1;
    }
    console.log(b
        ? `\nAFTER IS AT LEAST AS FAST AS BEFORE, and signs no fewer words${reached ? '' : ' (inconclusive)'}`
        : '\nMEASURED');
    return reached === false ? 1 : 0;
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main() {
    const opt = parseArgs(process.argv.slice(2));
    if (opt.url && opt.phases.length > 1) opt.phases = ['after'];

    const runs = [];
    // Built once, from the first server, and reused. Rebuilding per phase read the
    // vocabulary again — and the not-downloaded group exists to kick the background
    // acquire queue, so if it lands even one clip the tier counts change, the
    // seeded shuffle runs over a different-length array, and every group's
    // sentences come out different. The two columns would then be comparing
    // unrelated text.
    let groups = null;
    let server = null;
    try {
        for (const phase of opt.phases) {
            server = opt.url ? await attachServer(opt.url, opt)
                             : await spawnServer(phase, opt);

            if (!groups) {
                const vocab = await getJson(`${server.url}/api/available-words`);
                if (!vocab || !Array.isArray(vocab.entries) || !vocab.entries.length) {
                    throw new Error('no renderable vocabulary — run: python tools/export_renderable.py');
                }
                const status = await getJson(`${server.url}/api/vocab-status`);
                const corrected = (status && status.corrected && status.corrected.examples) || [];
                groups = buildGroups(vocab.entries, corrected, opt);
                if (!groups.length) throw new Error('no groups to measure');
                if (!opt.quiet) {
                    console.log(`\n   ${vocab.counts.ready} ready, ${vocab.counts.fetch} to fetch` +
                        `, ${corrected.length} corrected at boot`);
                    for (const g of groups) console.log(`   ${g.name.padEnd(18)} ${g.why}`);
                }
            }

            if (!opt.quiet) console.log(`\n── ${phase} ${'─'.repeat(60)}\n`);
            runs.push(await runPhase(phase, server, groups, opt));

            // Stopped before the next phase starts rather than at the end of the
            // run. Two servers alive at once is two MediaPipe daemons, plus — for
            // the not-downloaded group — a background download still going, all of
            // it competing for CPU with the phase being measured.
            await server.dispose();
            server = null;
        }

        printTable(runs, opt);
        const code = verdict(runs, opt);
        if (opt.json) {
            fs.writeFileSync(opt.json, JSON.stringify({
                at: new Date().toISOString(), tolerance: opt.tolerance,
                repeats: opt.repeats, runs,
            }, null, 1));
            console.log(`\nwrote ${opt.json}`);
        }
        return code;
    } finally {
        if (server) await server.dispose();
    }
}

// Only when run directly. tools/bench-translate.test.mjs imports the decisions
// above — the groups, the medians, the verdict — and checks them without a
// server, because those are the parts that can be wrong in a way the numbers
// would not reveal.
const invokedDirectly = process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
    main().then(code => process.exit(code), err => {
        console.error(`\n${err.message}`);
        process.exit(1);
    });
}

export { parseArgs, buildGroups, median, coverageOf, netCold, verdict, printTable, ms, kb, delta };
