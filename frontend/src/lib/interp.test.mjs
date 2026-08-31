/**
 * Sub-frame sampling checks for createLandmarkSampler, plus the pacer phase it
 * is driven by.
 *
 * The point of the pair is smoothness without payload growth: the clips stay 30
 * frames, and the renderer reads between them. The two things that can go wrong
 * are (a) losing bit-exactness on the frames that are recorded, so playback is
 * no longer the animation Python produced, and (b) blending a tracked hand with
 * an absent one, which is all zeros — that sends the fingers to the corner of
 * the stage and back, the "hand flying out" bug. Both are asserted below.
 *
 * Run:  node src/lib/interp.test.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, 'skeleton.ts'), 'utf8');

/** Lift one top-level function out of skeleton.ts and strip its annotations. */
function lift(name) {
    const start = src.indexOf(`export function ${name}`);
    if (start < 0) throw new Error(`${name} not found in skeleton.ts`);
    // Functions are separated by a blank line then a comment or another export;
    // the brace at column 0 is the reliable terminator.
    const end = src.indexOf('\n}\n', start);
    if (end < 0) throw new Error(`${name} has no closing brace`);
    return src.slice(start, end + 3);
}

const js = (lift('handPresent') + lift('createLandmarkSampler') + lift('createPacer'))
    .replace(/export function /g, 'function ')
    .replace(/: Landmark\[\] \| undefined/g, '')
    .replace(/: LandmarkSet \| null/g, '')
    .replace(/: LandmarkSet =/g, ' =')
    .replace(/\(pos: number\)/g, '(pos)')
    .replace(/\(fps: number, maxCatchUp = 3\): Pacer/g, '(fps, maxCatchUp = 3)')
    .replace(/reset\(nowMs: number\)/g, 'reset(nowMs)')
    .replace(/tick\(nowMs: number, speed = 1\)/g, 'tick(nowMs, speed = 1)')
    .replace(/hand: \s*,/g, 'hand,')
    .replace(/\): boolean \{/g, ') {')
    .replace(/out: Landmark\[\],/g, 'out,')
    .replace(/a: \s*,/g, 'a,')
    .replace(/b: \s*,/g, 'b,')
    .replace(/t: number,/g, 't,')
    .replace(/n: number,/g, 'n,')
    .replace(/frames: LandmarkSet\[\]/g, 'frames')
    .replace(/ as const/g, '');

const { handPresent, createLandmarkSampler, createPacer } =
    new Function(`${js}; return { handPresent, createLandmarkSampler, createPacer };`)();

let failures = 0;
function check(label, ok, detail = '') {
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  — ${detail}` : ''}`);
}
function near(label, actual, expected, tol) {
    const ok = Math.abs(actual - expected) <= tol;
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${actual}, want ${expected}±${tol})`);
}

// ── Fixtures ───────────────────────────────────────────────────────────────────
const pts = (n, v) => Array.from({ length: n }, (_, i) => ({ x: v + i * 0.001, y: v, z: 0 }));
const zeros = n => Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0 }));

/** Two frames, both hands tracked, everything moved by +0.2. */
const tracked = [
    { pose: pts(33, 0.2), left_hand: pts(21, 0.3), right_hand: pts(21, 0.4) },
    { pose: pts(33, 0.4), left_hand: pts(21, 0.5), right_hand: pts(21, 0.6) },
];

/** Right hand present in the first frame, gone in the second. */
const dropping = [
    { pose: pts(33, 0.2), left_hand: zeros(21), right_hand: pts(21, 0.4) },
    { pose: pts(33, 0.4), left_hand: zeros(21), right_hand: zeros(21) },
];

// ── Presence test still agrees with Python ─────────────────────────────────────
check('a zeroed hand is absent', handPresent(zeros(21)) === false);
check('a tracked hand is present', handPresent(pts(21, 0.4)) === true);

// ── Recorded frames come back untouched ────────────────────────────────────────
{
    const s = createLandmarkSampler(tracked);
    check('an integer position returns the recorded frame by identity',
        s(0) === tracked[0] && s(1) === tracked[1]);
    check('a position a thousandth past a frame still returns it',
        s(0.0005) === tracked[0]);
    check('past the end clamps to the last frame', s(9) === tracked[1]);
    check('before the start clamps to the first', s(-3) === tracked[0]);
    check('an empty clip samples to null', createLandmarkSampler([])(0) === null);
}

// ── Midpoints are the midpoint ─────────────────────────────────────────────────
{
    const s = createLandmarkSampler(tracked);
    const mid = s(0.5);
    near('pose x is halfway between the two frames', mid.pose[0].x, 0.3, 1e-9);
    near('pose y is halfway', mid.pose[0].y, 0.3, 1e-9);
    near('left hand is halfway', mid.left_hand[0].x, 0.4, 1e-9);
    near('right hand is halfway', mid.right_hand[0].x, 0.5, 1e-9);
    near('a quarter position is a quarter of the way', s(0.25).pose[0].x, 0.25, 1e-9);
    check('the sampler reuses one buffer instead of allocating per call',
        s(0.25) === s(0.75));
}

// ── The hand-flying-out guard ──────────────────────────────────────────────────
{
    const s = createLandmarkSampler(dropping);
    const early = s(0.25);
    check('a hand about to disappear stays where it was, not part-way to origin',
        handPresent(early.right_hand) && Math.abs(early.right_hand[0].x - 0.4) < 1e-9,
        `got x=${early.right_hand[0].x}`);
    const late = s(0.75);
    check('past halfway the hand is gone outright, never a blend',
        handPresent(late.right_hand) === false,
        `got x=${late.right_hand[0].x}`);
    // The whole point: no sampled position may put the hand between the tracked
    // spot and the origin, because that is the streak across the stage.
    let strayed = null;
    for (let t = 0.01; t < 1; t += 0.01) {
        const x = s(t).right_hand[0].x;
        if (x > 1e-6 && Math.abs(x - 0.4) > 1e-6) { strayed = { t, x }; break; }
    }
    check('no position anywhere between the two frames invents a hand position',
        strayed === null, strayed && `t=${strayed.t.toFixed(2)} x=${strayed.x}`);
    check('a hand absent in both frames stays absent',
        handPresent(s(0.5).left_hand) === false);
    // Pose must still interpolate across a hand dropout — only the hand is held.
    near('the body keeps moving while the hand drops', s(0.5).pose[0].y, 0.3, 1e-9);
}

// ── Effective render rate ──────────────────────────────────────────────────────
{
    // One second of 60Hz ticks against a 30fps clip. Before this change the
    // renderer drew only when a whole frame was due: 30 draws. Now every tick
    // draws, and the positions it draws at must rise smoothly to ~30.
    const p = createPacer(30);
    const positions = [];
    let frame = 0, shown = 0;
    for (let i = 0; i <= 60; i++) {
        const t = (i * 1000) / 60;
        const steps = p.tick(t, 1);
        if (steps > 0) shown = frame;
        positions.push(shown + p.phase());
        frame += steps;
    }
    near('a 60Hz display draws ~60 positions per second of a 30fps clip',
        positions.length, 61, 1);
    near('the last position is the end of one second of clip time',
        positions[positions.length - 1], 30, 0.6);
    let monotonic = true, subFrame = 0;
    for (let i = 1; i < positions.length; i++) {
        if (positions[i] < positions[i - 1] - 1e-9) monotonic = false;
        if (!Number.isInteger(positions[i])) subFrame++;
    }
    check('the playhead never runs backwards', monotonic);
    near('about half the draws land between recorded frames', subFrame, 30, 3);

    // Speed 0.5 on the dictionary control must halve clip time, not the draw rate.
    const q = createPacer(30);
    let f2 = 0, s2 = 0, draws2 = 0;
    for (let i = 0; i <= 60; i++) {
        const steps = q.tick((i * 1000) / 60, 0.5);
        if (steps > 0) s2 = f2;
        draws2++;
        f2 += steps;
    }
    near('half speed still draws every tick', draws2, 61, 0);
    near('half speed reaches half as far into the clip', s2 + q.phase(), 15, 0.6);
}

// ── Phase bounds ───────────────────────────────────────────────────────────────
{
    const p = createPacer(30);
    check('phase is 0 before the first tick', p.phase() === 0);
    p.tick(0);
    check('phase is 0 on the first tick', p.phase() === 0);
    p.tick(1000 / 30);
    check('phase is 0 on an exact frame boundary', p.phase() < 1e-9);
    const r = createPacer(30);
    r.tick(0);
    r.tick(100000);
    check('phase stays inside [0,1) after a capped catch-up',
        r.phase() >= 0 && r.phase() < 1, `got ${r.phase()}`);
}

console.log('');
console.log(failures === 0 ? 'ALL SUB-FRAME CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
