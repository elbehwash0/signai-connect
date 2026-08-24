/**
 * End-to-end daemon check.
 *
 * Spawns the real animator daemon, sends the same requests the server sends, and
 * asserts the invariants that the ten reported bugs violated:
 *
 *   - the daemon answers "ready" only after it can serve requests
 *   - {"command":"vocab"} answers with tiered words and does NOT consume the
 *     animation queue slot
 *   - landmarks mode and sprite mode report the same frame count and the same
 *     word boundaries for the same sentence
 *   - word_boundaries tile the timeline exactly (no frame past the end — that
 *     overshoot is the blank tail frame)
 *   - sprite cell count equals totalFrames
 *   - a repeated request still answers (the dedup leak hung the second one)
 *
 * Run:  node tools/check-daemon.js
 */

import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = path.dirname(HERE);
const PROJECT_ROOT = path.dirname(API_DIR);
const SIGN_DIR = path.join(PROJECT_ROOT, 'sign_translator');
const SCRIPT = path.join(SIGN_DIR, 'arabic_to_sign', 'sign_animator_v2.py');
const VENV = path.join(SIGN_DIR, 'venv', 'Scripts', 'python.exe');
const PY = fs.existsSync(VENV) ? VENV : 'python';
const OUT_DIR = path.join(HERE, '_check_out');

let failures = 0;
function check(name, ok, detail) {
    if (!ok) failures++;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

const daemon = spawn(PY, [SCRIPT, '--daemon'], {
    cwd: SIGN_DIR,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
});

const pending = [];
let buffer = '';

daemon.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('{') || !t.endsWith('}')) continue;
        let msg;
        try { msg = JSON.parse(t); } catch { continue; }
        const waiter = pending.shift();
        if (waiter) waiter(msg);
    }
});

daemon.stderr.on('data', () => { /* python logs; ignore */ });

function next(timeoutMs = 180000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('daemon timed out')), timeoutMs);
        pending.push((msg) => { clearTimeout(timer); resolve(msg); });
    });
}

function send(obj) {
    daemon.stdin.write(JSON.stringify(obj) + '\n');
    return next();
}

function checkBoundaries(label, payload) {
    const b = payload.word_boundaries;
    if (!Array.isArray(b) || b.length === 0) {
        check(`${label}: has word_boundaries`, false, 'missing or empty');
        return;
    }
    check(`${label}: has word_boundaries`, true, `${b.length} words`);

    let ok = b[0].start === 0 && b[b.length - 1].end === payload.totalFrames;
    let why = ok ? '' : `starts ${b[0].start}, ends ${b[b.length - 1].end}, totalFrames ${payload.totalFrames}`;
    for (let i = 0; i + 1 < b.length; i++) {
        if (b[i].end !== b[i + 1].start) {
            ok = false;
            why = `gap between ${b[i].word} and ${b[i + 1].word}`;
        }
    }
    for (const w of b) {
        if (!(w.start <= w.holdStart && w.holdStart < w.end)) {
            ok = false;
            why = `bad ordering in ${w.word}`;
        }
    }
    check(`${label}: boundaries tile [0, totalFrames) exactly`, ok, why);
}

(async () => {
    try {
        const ready = await next();
        check('daemon announces ready', ready.status === 'ready', JSON.stringify(ready));
        check('ready reports a vocabulary count', typeof ready.vocabCount === 'number',
            `vocabCount=${ready.vocabCount} readyCount=${ready.readyCount}`);

        // ── vocab command ──
        const vocab = await send({ command: 'vocab' });
        const tiers = (vocab.words || []).reduce((a, w) => {
            a[w.tier] = (a[w.tier] || 0) + 1; return a;
        }, {});
        check('vocab command answers', vocab.status === 'ok' && vocab.command === 'vocab');
        check('vocab is tiered', (tiers.ready || 0) > 0 && (tiers.fetch || 0) > 0,
            JSON.stringify(tiers));
        check('vocab count matches ready message', vocab.count === ready.vocabCount,
            `${vocab.count} vs ${ready.vocabCount}`);

        // ── landmarks mode ──
        const words = ['mom', 'i', 'want', 'food'];
        const lm = await send({ words, mode: 'landmarks' });
        check('landmarks mode succeeds', lm.status === 'ok', lm.message || '');
        check('landmarks frame array matches totalFrames',
            Array.isArray(lm.frames) && lm.frames.length === lm.totalFrames,
            `frames=${lm.frames && lm.frames.length} totalFrames=${lm.totalFrames}`);
        checkBoundaries('landmarks', lm);
        const f0 = lm.frames && lm.frames[0];
        check('landmark frames are structured',
            !!f0 && f0.pose && f0.pose.length === 33 &&
            f0.left_hand.length === 21 && f0.right_hand.length === 21,
            f0 ? `pose=${f0.pose.length}` : 'no frames');

        // ── sprite mode ──
        fs.rmSync(OUT_DIR, { recursive: true, force: true });
        const sp = await send({ words, output_frames_dir: OUT_DIR });
        check('sprite mode succeeds', sp.status === 'ok', sp.message || '');
        checkBoundaries('sprite', sp);
        check('both modes agree on totalFrames', sp.totalFrames === lm.totalFrames,
            `sprite=${sp.totalFrames} landmarks=${lm.totalFrames}`);
        check('both modes agree on boundaries',
            JSON.stringify(sp.word_boundaries) === JSON.stringify(lm.word_boundaries));

        const manifest = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'manifest.json'), 'utf8'));
        const cells = manifest.spriteCols * manifest.spriteRows;
        check('sprite grid holds every frame with no extra row',
            cells >= manifest.totalFrames && cells - manifest.totalFrames < manifest.spriteCols,
            `${manifest.spriteCols}x${manifest.spriteRows}=${cells} cells for ${manifest.totalFrames} frames`);

        // The blank tail: the old code counted transition frames that were never
        // placed in the sprite, so totalFrames exceeded the cells that had content.
        const loose = fs.readdirSync(OUT_DIR).filter(f => /^\d+\.jpg$/.test(f));
        check('no loose per-frame JPEGs are written', loose.length === 0,
            `${loose.length} found`);

        // ── repeat request (the dedup-leak scenario, daemon side) ──
        const again = await send({ words, mode: 'landmarks' });
        check('repeated request still answers', again.status === 'ok', again.message || '');
        check('repeat is identical', again.totalFrames === lm.totalFrames,
            `${again.totalFrames} vs ${lm.totalFrames}`);

        // ── unknown / concatenated input ──
        const mixed = await send({ words: ['hihowru', 'zzzqqq', 'thx'] });
        const statuses = (mixed.word_mappings || []).map(m => `${m.input}:${m.status}`);
        check('concatenated token was split',
            (mixed.word_mappings || []).some(m => m.input === 'how') &&
            (mixed.word_mappings || []).some(m => m.input === 'you'),
            statuses.join(' '));
        check('unknown token is reported, not silently dropped',
            (mixed.word_mappings || []).some(m => m.input === 'zzzqqq' && m.english === null),
            statuses.join(' '));

        // ── Arabic sentence ──
        const ar = await send({ sentence: 'انا عايز ميه', mode: 'landmarks' });
        check('Arabic sentence succeeds', ar.status === 'ok', ar.message || '');
        check('Arabic labels align with signs',
            Array.isArray(ar.word_boundaries) &&
            ar.word_boundaries.every(b => b.arabic && b.arabic.length > 0),
            JSON.stringify((ar.word_boundaries || []).map(b => [b.arabic, b.word])));
    } catch (e) {
        console.log(`[FAIL] harness error — ${e.message}`);
        failures++;
    } finally {
        fs.rmSync(OUT_DIR, { recursive: true, force: true });
        daemon.stdin.end();
        // stdin EOF ends the daemon loop cleanly, but if it is mid-render the
        // process outlives us — and on Windows kill() (SIGTERM) is a no-op for
        // Python, so it would linger holding the output dir. taskkill /T is not.
        if (daemon.pid && daemon.exitCode === null) {
            if (process.platform === 'win32') {
                spawnSync('taskkill', ['/PID', String(daemon.pid), '/T', '/F'], { stdio: 'ignore' });
            } else {
                daemon.kill('SIGKILL');
            }
        }
        console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
        process.exit(failures ? 1 : 0);
    }
})();
