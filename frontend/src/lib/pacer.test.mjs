/**
 * Pacing checks for createPacer, driven by a fake clock.
 *
 * These exist because the bug they cover is invisible in a browser: playback that
 * runs 20% slow under load looks like "stuttering", not like a wrong frame rate,
 * and rAF is paused outright whenever the pane is not composited, so there is no
 * way to observe real cadence by watching. Feeding the pacer a timeline of tick
 * timestamps and counting the frames it hands back measures the thing directly.
 *
 * Run:  node frontend/src/lib/pacer.test.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// The pacer is plain TypeScript with no type annotations inside its body, so the
// source runs as-is once the signatures are stripped. Extracting it avoids
// dragging a bundler and the DOM-typed rest of skeleton.ts into a unit test.
const src = readFileSync(join(here, 'skeleton.ts'), 'utf8');
const start = src.indexOf('export function createPacer');
if (start < 0) throw new Error('createPacer not found in skeleton.ts');
const js = src
    .slice(start)
    .replace('export function createPacer(fps: number, maxCatchUp = 3): Pacer {',
             'function createPacer(fps, maxCatchUp = 3) {')
    .replace('reset(nowMs: number) {', 'reset(nowMs) {')
    .replace('tick(nowMs: number, speed = 1) {', 'tick(nowMs, speed = 1) {');
const createPacer = new Function(`${js}; return createPacer;`)();

let failures = 0;
function check(label, actual, expected) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
    if (!ok) console.log(`        expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function near(label, actual, expected, tol) {
    const ok = Math.abs(actual - expected) <= tol;
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${actual}, want ${expected}±${tol})`);
}

/** Advance a pacer over `ticks` timestamps; return total frames and draw count. */
function run(pacer, times, speed = 1) {
    let frames = 0, draws = 0;
    for (const t of times) {
        const s = pacer.tick(t, speed);
        if (s > 0) { draws++; frames += s; }
    }
    return { frames, draws };
}

// A 60Hz display playing a 30fps clip: every other tick shows a frame, and one
// second of real time advances one second of clip.
{
    const times = Array.from({ length: 61 }, (_, i) => i * (1000 / 60));
    const { frames, draws } = run(createPacer(30), times);
    near('60Hz display, 30fps clip: ~30 frames in 1s', frames, 30, 1);
    near('60Hz display, 30fps clip: ~30 draws in 1s', draws, 30, 1);
}

// A 30fps clip on a 30Hz display advances exactly one frame per tick, with no
// tick skipped and none doubled.
{
    const p = createPacer(30);
    const steps = Array.from({ length: 20 }, (_, i) => p.tick(i * (1000 / 30)));
    check('30Hz display, 30fps clip: one frame per tick',
          steps, Array.from({ length: 20 }, () => 1));
}

// The regression this whole change is about: a tick that arrives late must not
// advance one frame. Three frames' worth of time passed, so three frames are owed.
{
    const p = createPacer(30);
    p.tick(0);                                  // first tick draws frame 0
    check('a 100ms hitch owes 3 frames, not 1', p.tick(100), 3);
}

// Real time must beat clip time even when ticks are irregular. A 5-second clip
// over 5 seconds of jittery ticks still finishes in 5 seconds.
{
    const p = createPacer(30);
    // Deterministic jitter: alternating fast/slow ticks averaging 60Hz.
    const times = [];
    let t = 0;
    for (let i = 0; i < 300; i++) { t += i % 2 ? 8 : 25; times.push(t); }
    const { frames } = run(p, times);
    const seconds = times[times.length - 1] / 1000;
    near('jittery ticks keep clip time == real time', frames, seconds * 30, 2);
}

// Speed multipliers scale the frame rate, not the duration cap. One second of
// ticks at 30fps: 2x spends 60 clip frames, 0.5x spends 15. (Each count includes
// the one free opening frame.)
{
    const times = Array.from({ length: 121 }, (_, i) => i * (1000 / 120));
    near('speed 2.0 doubles the frame rate', run(createPacer(30), times, 2).frames, 61, 1);
    near('speed 0.5 halves the frame rate', run(createPacer(30), times, 0.5).frames, 16, 1);
}

// A backgrounded tab gets no ticks at all. The first tick back must not
// fast-forward, and must not keep owing the banked time afterwards.
{
    const p = createPacer(30);
    p.tick(0);
    check('30s stall is capped, not fast-forwarded', p.tick(30_000), 3);
    check('banked time is discarded, not owed', p.tick(30_000 + 1000 / 30), 1);
}

// Resuming from pause re-arms the immediate first frame instead of opening on a
// blank interval, and does not spend the time spent paused.
{
    const p = createPacer(30);
    p.tick(0);
    p.tick(1000 / 30);
    p.reset(60_000);                            // user pressed play a minute later
    check('resume shows a frame immediately', p.tick(60_000), 1);
    check('resume does not spend paused time', p.tick(60_000 + 1000 / 30), 1);
}

// Guard against a divide-by-zero turning into Infinity frames.
{
    const p = createPacer(0);
    p.tick(0);
    check('fps 0 falls back to 30fps', p.tick(1000 / 30), 1);
    const q = createPacer(30);
    q.tick(0);
    check('speed 0 falls back to 1x', q.tick(1000 / 30, 0), 1);
}

console.log(failures === 0 ? '\nALL PACING CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
