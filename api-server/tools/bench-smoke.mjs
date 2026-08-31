/**
 * Exercise the benchmark end to end without mediapipe, without a key, offline.
 *
 *     node tools/bench-smoke.mjs [any bench-translate flag]
 *     npm run bench:smoke
 *
 * bench-translate.mjs is the thing that will be trusted to say "the after column
 * is not slower", and the two dependencies it needs to say anything at all — the
 * MediaPipe animator daemon and the Groq API — are exactly the two that are
 * awkward to have available when you want to check the *tool*. So this substitutes
 * both:
 *
 *   the animator   fakeAnimatorDaemon.mjs, via SIGNAI_PYTHON + SIGNAI_ANIMATOR_SCRIPT.
 *                  It speaks the same NDJSON protocol and returns three zeroed
 *                  frames per word, instantly.
 *   Groq           a local http server that echoes the sentence back as its gloss.
 *                  Echoing rather than inventing matters: the after phase then
 *                  signs no fewer words than the before phase, so a coverage
 *                  failure here means the harness is wrong, not the stub.
 *
 * What this catches that tools/bench-translate.test.mjs cannot: the spawn and
 * readiness sequence, the port bind test, disposal and temp-tree cleanup, the
 * group build against the real renderable-words.json, and the /api/status reads
 * bracketing each cold request. The unit test covers the arithmetic; this covers
 * the plumbing. Neither one measures anything — the numbers a smoke run prints are
 * a zeroed stub's, and mean nothing about real translation speed.
 *
 * Exit code is the bench's own.
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = path.resolve(HERE, '..');

let glossCalls = 0;
let paraCalls = 0;

const groq = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
        if (req.url.endsWith('/models')) {
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ data: [{ id: 'stub-fast' }, { id: 'stub-slow' }] }));
        }
        let content = '{}';
        try {
            const parsed = JSON.parse(body);
            const user = (parsed.messages || []).filter(m => m.role === 'user').pop();
            const prompt = (user && user.content) || '';
            if (prompt.startsWith('Words: ')) {
                // The paraphrase repair call. Offering nothing is the honest stub:
                // a made-up synonym would change coverage between the phases.
                paraCalls++;
            } else {
                glossCalls++;
                const first = prompt.split('\n')[0].replace(/^Sentence:\s*/, '');
                content = JSON.stringify({ gloss: first.split(/\s+/).filter(Boolean), alt: {} });
            }
        } catch { /* fall through with {} — the bench should survive a junk answer */ }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
});
await new Promise(done => groq.listen(0, '127.0.0.1', done));
const GROQ_URL = `http://127.0.0.1:${groq.address().port}/v1`;

const bench = spawn(process.execPath, [path.join(HERE, 'bench-translate.mjs'), ...process.argv.slice(2)], {
    cwd: API_DIR,
    stdio: 'inherit',
    env: {
        ...process.env,
        // The stub animator. No shell and no wrapper script, so this behaves the
        // same on Windows as it does anywhere else.
        SIGNAI_PYTHON: process.execPath,
        SIGNAI_ANIMATOR_SCRIPT: path.join(API_DIR, 'fakeAnimatorDaemon.mjs'),
        // A key the after phase can load and the before phase clears. Never a real
        // one: the point is that this run makes no outbound request.
        GROQ_API_KEY: 'stub-key-not-real',
        GROQ_BASE_URL: GROQ_URL,
        GROQ_MODELS: 'stub-fast,stub-slow',
        GROQ_TIMEOUT_MS: '3000',
        GROQ_BUDGET_MS: '6000',
    },
});
bench.on('error', (e) => {
    console.error(`[smoke] could not start the bench — ${e.message}`);
    groq.close();
    process.exit(1);
});
bench.on('exit', (code, signal) => {
    console.log(`\n[smoke] bench exit=${code === null ? `killed by ${signal}` : code}` +
        `, stub answered ${glossCalls} gloss and ${paraCalls} paraphrase call(s).` +
        '\n[smoke] The timings above are a stub\'s and measure nothing real.');
    groq.close();
    process.exit(code === null ? 1 : code);
});
