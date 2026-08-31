/**
 * Skeleton rendering shared by the Text-to-Sign and Dictionary pages.
 *
 * Both pages used to carry their own copy of this code, and only one of them got
 * fixes. Keeping it here means the two views cannot drift apart again.
 *
 * ─── Fidelity note ────────────────────────────────────────────────────────────
 * This is a port of the OpenCV renderer in sign_animator_v2.py, not a
 * reinterpretation of it. The avatar there is a faceless silver mannequin: a
 * filled torso, tapered limbs, sized joints, an oval head on a neck, a ground
 * shadow, and glowing hands that leave a short wrist trail. An earlier version
 * of this file drew indigo sticks and dots instead, which is why the browser
 * looked nothing like the Python output.
 *
 * Two things make an exact port possible:
 *
 *   1. The daemon runs frames_to_structured(), which applies the *same*
 *      _normalize_landmarks() the sprite renderer uses. So the coordinates
 *      arriving here are already in the space Python draws from.
 *   2. Python draws into a fixed 800x600 frame with a 60px margin, and every
 *      radius, thickness and proportion in it is a constant in that space. So
 *      we draw into a virtual 800x600 stage and letterbox it into whatever
 *      canvas we were handed. Constants then carry over verbatim instead of
 *      being re-guessed against the canvas size, and the figure keeps its
 *      aspect ratio on a non-4:3 canvas.
 */

export interface Landmark { x: number; y: number; z: number; }
export interface LandmarkSet {
    pose: Landmark[];
    left_hand: Landmark[];
    right_hand: Landmark[];
}

/**
 * Where one word sits inside the frame timeline.
 *
 *   start     — first frame of the lead-in transition into this word
 *   holdStart — first frame of the sign proper (start === holdStart for word 0)
 *   end       — exclusive
 *
 * Boundaries always tile [0, totalFrames) with no gaps, so the caption can be
 * derived from the frame index instead of guessed by dividing elapsed time.
 */
export interface WordBoundary {
    word: string;
    arabic: string;
    start: number;
    holdStart: number;
    end: number;
}

export type WordStatus =
    | 'exact' | 'synonym' | 'lemma' | 'fuzzy'
    | 'stop' | 'unknown' | 'no_animation';

export interface WordMapping {
    input: string;
    english: string | null;
    arabic: string;
    status: WordStatus;
    via: string | null;
}

// ─── Skeleton topology (sign_animator_v2.py) ───────────────────────────────────
export const HAND_CONNECTIONS: [number, number][] = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [0, 9], [9, 10], [10, 11], [11, 12],
    [0, 13], [13, 14], [14, 15], [15, 16],
    [0, 17], [17, 18], [18, 19], [19, 20],
    [5, 9], [9, 13], [13, 17],
];

export const POSE_CONNECTIONS: [number, number][] = [
    [11, 12],
    [11, 13], [13, 15],
    [12, 14], [14, 16],
    [11, 23], [12, 24],
    [23, 24],
    [23, 25], [25, 27],
    [24, 26], [26, 28],
];

const POSE_TORSO_FILL = [11, 12, 24, 23];
const UPPER_JOINTS = [11, 12, 13, 14, 15, 16];
const LOWER_JOINTS = [23, 24, 25, 26, 27, 28];
const MAJOR_JOINTS = new Set([11, 12, 23, 24]);
const TORSO_CORNERS = new Set([11, 12, 23, 24]);
const HAND_FINGER_TIPS = new Set([4, 8, 12, 16, 20]);
const HAND_PALM_INDICES = [0, 1, 5, 9, 13, 17];
const HAND_KNUCKLES = new Set([1, 5, 9, 13, 17]);

// ─── Palette ───────────────────────────────────────────────────────────────────
// Straight from self.C in sign_animator_v2.py, converted BGR -> RGB. The Python
// side stores BGR because OpenCV does; getting that backwards is what turned the
// blue left hand cyan and the silver limbs violet.
type RGB = readonly [number, number, number];

const C = {
    bg:           [12, 14, 21] as RGB,   // #0c0e15 — flat. bg_top, bg_bottom and
                                         // grid are all this value in Python, so
                                         // there is no gradient and no visible grid.
    torso:        [55, 70, 80] as RGB,
    torsoEdge:    [75, 90, 100] as RGB,
    limb:         [155, 170, 180] as RGB,
    limbLower:    [130, 145, 155] as RGB,
    joint:        [185, 195, 200] as RGB,
    headFill:     [170, 180, 185] as RGB,
    headOutline:  [125, 135, 140] as RGB,
    handLeft:     [77, 166, 255] as RGB,   // #4DA6FF
    handRight:    [255, 179, 102] as RGB,  // #FFB366
    shadow1:      [35, 45, 50] as RGB,
    shadow2:      [45, 55, 65] as RGB,
    shadow3:      [55, 70, 80] as RGB,
} as const;

export const STAGE_BG = `rgb(${C.bg[0]}, ${C.bg[1]}, ${C.bg[2]})`;

// ─── Virtual stage ─────────────────────────────────────────────────────────────
const STAGE_W = 800;
const STAGE_H = 600;
const MARGIN_X = 60;
const MARGIN_Y = 60;

// ─── Colour helpers (mirror of the Python ones) ────────────────────────────────
const rgb = (c: RGB) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
const darken = (c: RGB, a = 40): RGB => [Math.max(c[0] - a, 0), Math.max(c[1] - a, 0), Math.max(c[2] - a, 0)];
const brighten = (c: RGB, a = 40): RGB => [Math.min(c[0] + a, 255), Math.min(c[1] + a, 255), Math.min(c[2] + a, 255)];

/** Rotate hue by `deg` degrees, keeping saturation and value. Matches hue_shift(). */
function hueShift(c: RGB, deg: number): RGB {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d === 0) return c;                       // grey has no hue to rotate
    let h: number;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + deg + 360) % 360;
    const s = d / max, v = max;
    const i = Math.floor(h / 60), f = h / 60 - i;
    const p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
    const pick: [number, number, number][] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]];
    const [rr, gg, bb] = pick[i % 6];
    return [Math.round(rr * 255), Math.round(gg * 255), Math.round(bb * 255)];
}

/** Slow hue shimmer, as pulse_color(): sin(t * speed) * amount degrees. */
const pulse = (c: RGB, t: number, speed = 1.0, amount = 15): RGB =>
    hueShift(c, Math.sin(t * speed) * amount);

// ─── Geometry ──────────────────────────────────────────────────────────────────
type Pt = readonly [number, number];

/** Normalised coords to virtual-stage pixels, clamped, as _to_px(). */
function toPx(x: number, y: number): Pt {
    const px = Math.trunc(x * (STAGE_W - 2 * MARGIN_X) + MARGIN_X);
    const py = Math.trunc(y * (STAGE_H - 2 * MARGIN_Y) + MARGIN_Y);
    return [
        Math.max(0, Math.min(STAGE_W - 1, px)),
        Math.max(0, Math.min(STAGE_H - 1, py)),
    ];
}

/** As _valid(): slightly off-stage points are still drawn, wildly off ones are not. */
function valid(p: Pt | undefined): p is Pt {
    if (!p) return false;
    const m = 50;
    return p[0] >= -m && p[0] < STAGE_W + m && p[1] >= -m && p[1] < STAGE_H + m;
}

const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const midpoint = (a: Pt, b: Pt): Pt =>
    [Math.trunc((a[0] + b[0]) / 2), Math.trunc((a[1] + b[1]) / 2)];

/** A hand whose joints are all at the origin was never detected. */
export function handPresent(hand: Landmark[] | undefined): boolean {
    if (!hand || hand.length === 0) return false;
    // Python's test is mean(|values|) < 0.001 over all 63 floats, not "any
    // non-zero", so a single stray joint does not resurrect an absent hand.
    let sum = 0, n = 0;
    for (const p of hand) {
        if (!p) continue;
        sum += Math.abs(p.x) + Math.abs(p.y) + Math.abs(p.z ?? 0);
        n += 3;
    }
    return n > 0 && sum / n > 0.001;
}

// ─── Scratch layer ─────────────────────────────────────────────────────────────
/**
 * The ground shadow and the hand glow are additive composites in Python: shapes
 * are painted opaquely onto a black canvas, then that whole canvas is added at a
 * fixed weight. Overlapping shapes therefore do NOT brighten each other. Drawing
 * them straight onto the frame with 'lighter' would, so they get a scratch layer.
 */
let scratch: HTMLCanvasElement | null = null;
function scratchCtx(w: number, h: number): CanvasRenderingContext2D | null {
    if (!scratch) {
        if (typeof document === 'undefined') return null;
        scratch = document.createElement('canvas');
    }
    if (scratch.width !== w || scratch.height !== h) {
        scratch.width = w;
        scratch.height = h;
    }
    const sctx = scratch.getContext('2d');
    if (!sctx) return null;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, w, h);
    return sctx;
}

function compositeScratch(ctx: CanvasRenderingContext2D, alpha: number) {
    if (!scratch) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.drawImage(scratch, 0, 0);
    ctx.restore();
}

// ─── Motion trails ─────────────────────────────────────────────────────────────
/**
 * Wrist history for the fading trail behind each hand. Python keeps this on the
 * animator (a deque of 6) and clears it between words; the browser has to hold
 * it across requestAnimationFrame calls, so the caller owns it and passes it in.
 */
export interface AvatarTrails { left: Pt[]; right: Pt[]; }
export const createTrails = (): AvatarTrails => ({ left: [], right: [] });
export function resetTrails(t: AvatarTrails | undefined) {
    if (!t) return;
    t.left.length = 0;
    t.right.length = 0;
}
const TRAIL_MAX = 6;

// ─── Stage ─────────────────────────────────────────────────────────────────────
/**
 * Flat backdrop, matching the OpenCV renderer. It really is one colour: the
 * palette sets bg_top, bg_bottom and grid to the same #0c0e15 so the frame
 * blends seamlessly into the page. The gradient and 40px grid this used to draw
 * were invented here and appear nowhere in the Python output.
 */
export function drawStage(ctx: CanvasRenderingContext2D, w: number, h: number) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = STAGE_BG;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
}

// ─── Body ──────────────────────────────────────────────────────────────────────
function line(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, color: string, width: number) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
}

/** thick_limb(): a round-capped stroke. Python fakes the caps with end circles. */
function thickLimb(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, color: string, width: number) {
    ctx.lineCap = 'round';
    line(ctx, a, b, color, width);
}

function circle(ctx: CanvasRenderingContext2D, p: Pt, r: number, fill?: string, stroke?: string) {
    ctx.beginPath();
    ctx.arc(p[0], p[1], Math.max(r, 0.1), 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function polygon(ctx: CanvasRenderingContext2D, pts: Pt[]) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
}

function drawGroundShadow(ctx: CanvasRenderingContext2D, pts: Pt[], scale: number, dev: { w: number; h: number }) {
    if (pts.length < 29) return;
    const al = pts[27], ar = pts[28];
    if (!valid(al) || !valid(ar)) return;

    const cx = Math.trunc((al[0] + ar[0]) / 2);
    const cy = Math.min(Math.max(al[1], ar[1]) + Math.trunc(14 * scale), STAGE_H - 10);
    const rx = Math.max(Math.trunc(Math.abs(ar[0] - al[0]) * 1.3), 55);
    const ry = Math.max(Math.trunc(10 * scale), 6);

    const sctx = scratchCtx(dev.w, dev.h);
    if (!sctx) return;
    sctx.setTransform(ctx.getTransform());
    for (const [k, col] of [[1, C.shadow1], [0.8, C.shadow2], [0.5, C.shadow3]] as [number, RGB][]) {
        sctx.beginPath();
        sctx.ellipse(cx, cy, Math.max(Math.trunc(rx * k), 1), Math.max(Math.trunc(ry * k), 1), 0, 0, Math.PI * 2);
        sctx.fillStyle = rgb(col);
        sctx.fill();
    }
    compositeScratch(ctx, 0.6);
}

function drawTorso(ctx: CanvasRenderingContext2D, pts: Pt[]) {
    const torso = POSE_TORSO_FILL.map(i => pts[i]).filter(valid);
    if (torso.length !== 4) return;

    ctx.save();
    ctx.globalAlpha = 0.65;
    polygon(ctx, torso);
    ctx.fillStyle = rgb(C.torso);
    ctx.fill();
    ctx.restore();

    const edge = rgb(C.torsoEdge);
    for (let i = 0; i < 4; i++) line(ctx, torso[i], torso[(i + 1) % 4], edge, 2);

    const mt = midpoint(pts[11], pts[12]);
    const mb = midpoint(pts[23], pts[24]);
    if (valid(mt) && valid(mb)) line(ctx, mt, mb, rgb(darken(C.torsoEdge, 15)), 1);
}

function drawLimbs(ctx: CanvasRenderingContext2D, pts: Pt[], scale: number, t: number) {
    const lc = rgb(pulse(C.limb, t, 0.5, 8));
    const llc = rgb(pulse(C.limbLower, t, 0.5, 6));
    const lower = new Set(LOWER_JOINTS);

    for (const [s, e] of POSE_CONNECTIONS) {
        const p1 = pts[s], p2 = pts[e];
        if (!valid(p1) || !valid(p2)) continue;
        // The torso edges are already drawn by the filled quad.
        if (TORSO_CORNERS.has(s) && TORSO_CORNERS.has(e)) continue;
        const isLower = lower.has(s) || lower.has(e);
        const th = Math.max(Math.trunc((isLower ? 3 : 4) * scale), 2);
        thickLimb(ctx, p1, p2, isLower ? llc : lc, th);
    }
}

function drawJoints(ctx: CanvasRenderingContext2D, pts: Pt[], scale: number) {
    const jc = rgb(C.joint);
    const oc = rgb(darken(C.joint, 50));
    for (const i of [...UPPER_JOINTS, ...LOWER_JOINTS]) {
        const p = pts[i];
        if (!valid(p)) continue;
        let r: number;
        if (MAJOR_JOINTS.has(i)) r = Math.max(Math.trunc(5 * scale), 3);
        else if (i === 15 || i === 16) r = Math.max(Math.trunc(4 * scale), 3);
        else r = Math.max(Math.trunc(3 * scale), 2);
        circle(ctx, p, r, jc, oc);
    }
}

/** Faceless mannequin head on a tapered neck. */
function drawHead(ctx: CanvasRenderingContext2D, pts: Pt[], scale: number) {
    if (pts.length < 17) return;
    const shL = pts[11], shR = pts[12];
    if (!valid(shL) || !valid(shR)) return;
    const shMid = midpoint(shL, shR);
    const shW = dist(shL, shR);
    if (shW < 10) return;

    const hw = Math.max(Math.trunc(shW * 0.18), 11);
    const hh = Math.max(Math.trunc(shW * 0.24), 14);
    const hcx = Math.max(hw + 5, Math.min(STAGE_W - hw - 5, pts[0][0]));
    const hcy = Math.max(hh + 5, Math.min(STAGE_H - hh - 5, shMid[1] - Math.trunc(hh * 2.0)));

    const fill = rgb(C.headFill);
    const nw = Math.max(Math.trunc(5 * scale), 3);
    const nt: Pt = [hcx, hcy + hh - 2];
    const half = Math.trunc(nw / 2);
    const neck: Pt[] = [
        [nt[0] - half, nt[1]],
        [nt[0] + half, nt[1]],
        [shMid[0] + half + 2, shMid[1]],
        [shMid[0] - half - 2, shMid[1]],
    ];
    ctx.save();
    ctx.globalAlpha = 0.85;
    polygon(ctx, neck);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.ellipse(hcx, hcy, hw, hh, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = rgb(C.headOutline);
    ctx.lineWidth = 2;
    ctx.stroke();
}

// ─── Hands ─────────────────────────────────────────────────────────────────────
function drawHand(
    ctx: CanvasRenderingContext2D,
    hand: Landmark[] | undefined,
    color: RGB,
    trail: Pt[] | undefined,
    t: number,
    dev: { w: number; h: number },
    advanceTrail = true,
) {
    // An absent hand is skipped entirely. Drawing one collapsed at the origin is
    // what used to flicker in the corner of the canvas during one-handed signs.
    if (!handPresent(hand) || !hand) return;
    const pts: Pt[] = [];
    for (let i = 0; i < 21; i++) {
        const p = hand[i];
        pts.push(p ? toPx(p.x, p.y) : [-999, -999]);
    }

    const hc = pulse(color, t, 1.0, 15);
    const dc = darken(hc, 40);
    const bc = brighten(hc, 40);

    // ── Glow: opaque circles on the scratch layer, added in one pass ──
    const glow: [Pt, number][] = [];
    if (valid(pts[0])) glow.push([pts[0], 18]);
    for (const tip of HAND_FINGER_TIPS) if (valid(pts[tip])) glow.push([pts[tip], 10]);
    if (glow.length) {
        const sctx = scratchCtx(dev.w, dev.h);
        if (sctx) {
            sctx.setTransform(ctx.getTransform());
            sctx.fillStyle = rgb(color);
            for (const [p, r] of glow) {
                for (const k of [1, 0.7, 0.4]) {
                    sctx.beginPath();
                    sctx.arc(p[0], p[1], Math.max(Math.trunc(r * k), 1), 0, Math.PI * 2);
                    sctx.fill();
                }
            }
            compositeScratch(ctx, 0.25);
        }
    }

    // ── Wrist trail, oldest segment faded into the background ──
    if (trail) {
        // Only a whole source frame extends the history. Interpolated draws
        // between two frames still render the trail, but must not push to it:
        // the deque is 6 long by count, not by time, so pushing on every render
        // tick would shorten the streak in proportion to the display's refresh
        // rate — a 60Hz screen would show half the trail a 30Hz one does.
        if (advanceTrail && valid(pts[0])) {
            trail.push(pts[0]);
            while (trail.length > TRAIL_MAX) trail.shift();
        }
        if (trail.length >= 2) {
            const tc: RGB = [
                Math.trunc(color[0] * 0.5), Math.trunc(color[1] * 0.5), Math.trunc(color[2] * 0.5),
            ];
            ctx.lineCap = 'round';
            for (let i = 1; i < trail.length; i++) {
                const frac = i / trail.length;
                const fc: RGB = [
                    Math.trunc(C.bg[0] * (1 - frac) + tc[0] * frac),
                    Math.trunc(C.bg[1] * (1 - frac) + tc[1] * frac),
                    Math.trunc(C.bg[2] * (1 - frac) + tc[2] * frac),
                ];
                line(ctx, trail[i - 1], trail[i], rgb(fc), Math.max(1, Math.trunc(2 * frac)));
            }
        }
    }

    // ── Palm fill ──
    const palm = HAND_PALM_INDICES.map(i => pts[i]).filter(valid);
    if (palm.length >= 3) {
        ctx.save();
        ctx.globalAlpha = 0.40;
        polygon(ctx, palm);
        ctx.fillStyle = rgb(darken(hc, 60));
        ctx.fill();
        ctx.restore();
    }

    // ── Finger bones ──
    const hcS = rgb(hc), dcS = rgb(dc);
    for (const [s, e] of HAND_CONNECTIONS) {
        const p1 = pts[s], p2 = pts[e];
        if (!valid(p1) || !valid(p2)) continue;
        const isBase = s === 0 || e === 0 || HAND_KNUCKLES.has(s) || HAND_KNUCKLES.has(e);
        const isPalm = HAND_PALM_INDICES.includes(s) && HAND_PALM_INDICES.includes(e);
        thickLimb(ctx, p1, p2, isPalm ? dcS : hcS, isBase ? 3 : 2);
    }

    // ── Joints: bright wrist, bright fingertips, small knuckles ──
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (!valid(p)) continue;
        if (i === 0) circle(ctx, p, 5, rgb(bc), rgb(dc));
        else if (HAND_FINGER_TIPS.has(i)) {
            circle(ctx, p, 5, rgb(brighten(bc, 20)));
            circle(ctx, p, 6, undefined, rgb(darken(bc, 10)));
        } else circle(ctx, p, 2, hcS);
    }
}

// ─── Entry point ───────────────────────────────────────────────────────────────
export interface DrawOptions {
    /** Wrist history for the motion trails. Omit to draw without trails. */
    trails?: AvatarTrails;
    /** Seconds, for the hue shimmer. Defaults to the page clock. */
    time?: number;
    /**
     * Device pixels to reserve at the bottom of the canvas. The figure is
     * letterboxed into the height *above* this band and bottom-aligned to it,
     * so its feet clear a composer / chip overlay instead of hiding behind it.
     */
    bottomInset?: number;
    /**
     * Multiplier on the letterbox scale, for drawing the figure larger than a
     * strict fit. Safe up to about 1.2: `idlePose` puts the crown near y=0.15 and
     * the ankles near y=0.94 of the virtual stage, so roughly 15% of the stage
     * height above the figure is empty and can be scaled off-canvas without
     * touching the body. Bottom-aligned and horizontally centred, so the growth
     * comes out of that dead band rather than out of the feet.
     */
    zoom?: number;
    /**
     * False on a draw that falls between two source frames, so the wrist trail
     * renders without growing. See the trail block in drawHand.
     */
    advanceTrail?: boolean;
}

/**
 * Draw one frame of the avatar, in the same order as render_frame():
 * background is the caller's job (drawStage), then body, then left and right
 * hand on top.
 */
export function drawSkeleton(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    lm: LandmarkSet,
    opts: DrawOptions = {},
) {
    if (!lm) return;
    const t = opts.time ?? (typeof performance !== 'undefined' ? performance.now() / 1000 : 0);

    // Letterbox the 800x600 stage into the canvas so every constant below is in
    // Python's coordinate space and the figure never stretches. bottomInset
    // shrinks the usable height and bottom-aligns the figure to that band's top,
    // so the feet land just above a composer/chip overlay rather than behind it.
    const inset = Math.max(opts.bottomInset ?? 0, 0);
    const availH = Math.max(h - inset, 1);
    const zoom = Math.max(opts.zoom ?? 1, 0.1);
    const s = Math.min(w / STAGE_W, availH / STAGE_H) * zoom;
    const dx = (w - STAGE_W * s) / 2;
    const dy = availH - STAGE_H * s;
    const dev = { w, h };

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(dx, dy);
    ctx.scale(s, s);
    ctx.lineJoin = 'round';

    if (lm.pose && lm.pose.length >= 29) {
        const pts: Pt[] = [];
        for (let i = 0; i < 33; i++) {
            const p = lm.pose[i];
            pts.push(p ? toPx(p.x, p.y) : [-999, -999]);
        }
        const shoulderW = dist(pts[11], pts[12]);
        const scale = Math.max(shoulderW / 120.0, 0.3);

        drawGroundShadow(ctx, pts, scale, dev);
        drawTorso(ctx, pts);
        drawLimbs(ctx, pts, scale, t);
        drawJoints(ctx, pts, scale);
        drawHead(ctx, pts, scale);
    }

    const adv = opts.advanceTrail !== false;
    drawHand(ctx, lm.left_hand, C.handLeft, opts.trails?.left, t, dev, adv);
    drawHand(ctx, lm.right_hand, C.handRight, opts.trails?.right, t, dev, adv);

    ctx.restore();
}

/**
 * A resting pose in the same normalised space the daemon sends.
 *
 * Both pages used to hand-draw their own idle figure from hardcoded fractions of
 * the canvas height — and they disagreed with each other and with the avatar, so
 * the canvas visibly changed style the moment playback began. Building a
 * LandmarkSet instead means the idle figure goes through drawSkeleton like any
 * other frame and cannot drift from it.
 *
 * The numbers are _normalize_landmarks()' own targets and proportions: shoulders
 * centred at (0.50, 0.26) with width 0.16, torso 2.0x shoulder width, hips 0.18x
 * inward, legs 1.3x + 1.3x. Only the arms are invented, because the animator
 * takes those from the clip rather than deriving them.
 *
 * `timeMs` drives a small breath and sway. Pass 0 for a still frame.
 */
export function idlePose(timeMs = 0): LandmarkSet {
    const breathe = Math.sin(timeMs * 0.002) * 0.004;
    const sway = Math.sin(timeMs * 0.0015) * 0.003;

    const cx = 0.50;
    const sw = 0.16;                    // tgt_sw
    const shY = 0.26 + breathe;         // tgt_cy
    const lShX = cx - sw / 2;
    const rShX = cx + sw / 2;

    const torsoH = sw * 2.0;
    const hipY = shY + torsoH;
    const inward = sw * 0.18;
    const lHipX = lShX + inward;
    const rHipX = rShX - inward;

    const legUpper = sw * 1.3;
    const kneeInward = sw * 0.02;
    const kneeY = hipY + legUpper;
    const lKneeX = lHipX + kneeInward;
    const rKneeX = rHipX - kneeInward;
    const ankleY = kneeY + sw * 1.3;

    // Arms hanging with a slight natural bend, swaying gently.
    const elbowY = shY + sw * 1.00 + breathe;
    const wristY = shY + sw * 1.90 + breathe;

    const pose: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }));
    const set = (i: number, x: number, y: number) => { pose[i] = { x, y, z: 0 }; };

    set(0, cx + sway * 0.5, shY - sw * 0.62);   // nose — drives head placement
    set(11, lShX, shY);
    set(12, rShX, shY);
    set(13, lShX - sw * 0.09 + sway, elbowY);
    set(14, rShX + sw * 0.09 - sway, elbowY);
    set(15, lShX - sw * 0.13 + sway * 1.5, wristY);
    set(16, rShX + sw * 0.13 - sway * 1.5, wristY);
    set(23, lHipX, hipY);
    set(24, rHipX, hipY);
    set(25, lKneeX, kneeY);
    set(26, rKneeX, kneeY);
    set(27, lKneeX, ankleY);
    set(28, rKneeX, ankleY);

    // No hands at rest: an untracked hand is drawn as nothing, and inventing 21
    // finger positions would be inventing a sign.
    const empty = () => Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
    return { pose, left_hand: empty(), right_hand: empty() };
}

/**
 * Fit a source rectangle into the canvas, preserving aspect ratio.
 * Returns the destination box for drawImage.
 */
export function fitBox(cw: number, ch: number, sw: number, sh: number) {
    const imgAspect = sw / sh;
    const canvasAspect = cw / ch;
    if (canvasAspect > imgAspect) {
        const drawH = ch;
        const drawW = ch * imgAspect;
        return { x: (cw - drawW) / 2, y: 0, w: drawW, h: drawH };
    }
    const drawW = cw;
    const drawH = cw / imgAspect;
    return { x: 0, y: (ch - drawH) / 2, w: drawW, h: drawH };
}

/**
 * Load an image, resolving on error too. The drawer checks `complete` and
 * `naturalWidth` before using it, so one missing frame cannot stall playback.
 */
export function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(img);
        img.src = src;
    });
}

export interface FrameLabel {
    index: number;          // which boundary the frame belongs to
    word: string;
    arabic: string;
    progress: number;       // 0..1 through the sign proper
    inTransition: boolean;  // true during the lead-in, before the sign starts
}

/**
 * Which word is on screen at `frame`.
 *
 * The old caption logic was `floor(frame / totalFrames * words.length)`, which
 * assumes every word occupies an equal slice. They do not: a curated clip is 38
 * frames, a plain WLASL clip is 30, and every gap adds 6 transition frames. That
 * assumption is the whole caption-desync bug.
 *
 * `cursor` is an optional hint (the previous result's index) so sequential
 * playback costs one comparison per frame instead of a scan.
 */
export function labelAtFrame(
    boundaries: WordBoundary[] | undefined,
    frame: number,
    cursor = 0,
): FrameLabel | null {
    if (!boundaries || boundaries.length === 0) return null;

    let i = cursor >= 0 && cursor < boundaries.length ? cursor : 0;
    if (frame < boundaries[i].start) i = 0;
    while (i < boundaries.length - 1 && frame >= boundaries[i].end) i++;

    const b = boundaries[i];
    if (frame < b.holdStart) {
        return { index: i, word: b.word, arabic: b.arabic, progress: 0, inTransition: true };
    }
    const span = Math.max(b.end - b.holdStart, 1);
    return {
        index: i,
        word: b.word,
        arabic: b.arabic,
        progress: Math.min((frame - b.holdStart + 1) / span, 1),
        inTransition: false,
    };
}

// ─── Sub-frame sampling ────────────────────────────────────────────────────────
/**
 * Reads a clip at a fractional frame position, blending the two frames either
 * side of it.
 *
 * Why this exists: the recorded clips are 30 frames long because 30 is the
 * recogniser's input length, and the animator plays them back at 30fps. On a
 * 60Hz display that means every recorded frame is shown twice, and the motion
 * reads as a series of steps rather than a movement. Interpolating here lifts
 * playback to the display's own refresh rate — 60fps on a 60Hz screen, 40 on a
 * 40Hz one — without adding a single frame to the payload, so the response stays
 * exactly as large and as quick to transfer as it was.
 *
 * The one thing it must not do is blend a hand that is being tracked with one
 * that is not. An absent hand is all zeros, so a plain lerp sends the fingers
 * flying to the top-left corner of the stage and back over two frames. Where
 * presence disagrees the nearer frame wins outright, which reproduces exactly
 * what a 30fps viewer sees today: the hand vanishes at the frame it vanished on.
 *
 * Returns a sampler holding one scratch LandmarkSet that it rewrites in place.
 * drawSkeleton only ever reads its argument, and allocating 75 points per
 * display refresh would put the garbage collector in the render loop.
 */
export function createLandmarkSampler(frames: LandmarkSet[]) {
    const scratch: LandmarkSet = {
        pose: Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 })),
        left_hand: Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 })),
        right_hand: Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 })),
    };

    function lerpInto(
        out: Landmark[],
        a: Landmark[] | undefined,
        b: Landmark[] | undefined,
        t: number,
        n: number,
    ) {
        for (let i = 0; i < n; i++) {
            const pa = a?.[i], pb = b?.[i];
            const o = out[i];
            if (!pa || !pb) {
                const p = pa || pb;
                o.x = p ? p.x : 0;
                o.y = p ? p.y : 0;
                o.z = p ? (p.z ?? 0) : 0;
                continue;
            }
            o.x = pa.x + (pb.x - pa.x) * t;
            o.y = pa.y + (pb.y - pa.y) * t;
            o.z = (pa.z ?? 0) + ((pb.z ?? 0) - (pa.z ?? 0)) * t;
        }
    }

    return function sample(pos: number): LandmarkSet | null {
        const n = frames.length;
        if (n === 0) return null;
        let i = Math.floor(pos);
        if (i < 0) i = 0;
        if (i >= n - 1) return frames[n - 1] || null;

        const t = pos - i;
        // Landing on (or within a thousandth of) a recorded frame returns it
        // untouched, so exact-cadence playback is bit-identical to before and
        // costs nothing extra.
        if (t < 0.001) return frames[i];

        const a = frames[i], b = frames[i + 1];
        if (!a) return b || null;
        if (!b) return a;

        lerpInto(scratch.pose, a.pose, b.pose, t, 33);

        const nearer = t < 0.5 ? a : b;
        for (const side of ['left_hand', 'right_hand'] as const) {
            const ha = a[side], hb = b[side];
            if (handPresent(ha) === handPresent(hb)) {
                lerpInto(scratch[side], ha, hb, t, 21);
            } else {
                lerpInto(scratch[side], nearer[side], nearer[side], 0, 21);
            }
        }
        return scratch;
    };
}

export interface Pacer {
    /**
     * Frames to advance for the real time since the last tick. The caller draws
     * every tick and advances by this many; 0 means no whole frame is due yet,
     * and the draw for that tick is an interpolated one (see phase()).
     */
    tick(nowMs: number, speed?: number): number;
    /**
     * How far the playhead sits past the current frame, in frames, as a value in
     * [0, 1). Add it to the integer frame index to get the exact position on the
     * clip's timeline at this instant, which is what lets the renderer draw
     * between two recorded frames instead of holding one until the next is due.
     */
    phase(): number;
    /** Forget banked time. Call when playback (re)starts, not on every frame. */
    reset(nowMs: number): void;
}

/**
 * Clip-time bookkeeping for a requestAnimationFrame playback loop.
 *
 * Both players used to advance exactly one frame per rAF tick. That silently
 * stretches the clip: a tick that arrives late still advances one frame, so real
 * time runs ahead of clip time and never catches up. Under load a 30fps clip
 * plays at whatever rate rAF happens to deliver, and because the caption is
 * derived from the frame index while audio/duration are not, the two drift apart
 * — the "frame dropping" complaint is mostly this drift plus the re-render storm
 * it was competing with.
 *
 * Here, elapsed real time accumulates and is spent in whole frames. A late tick
 * advances 2 or 3 frames, so the clip keeps its recorded duration and genuinely
 * drops frames instead of pretending it didn't have to.
 *
 * `maxCatchUp` bounds that. A backgrounded tab gets no rAF ticks at all and can
 * bank minutes; without the cap, the first tick after returning would fast-forward
 * to the end. Excess banked time is discarded rather than owed.
 */
export function createPacer(fps: number, maxCatchUp = 3): Pacer {
    const safeFps = fps > 0 ? fps : 30;
    let owed = 0;
    let last = 0;
    let started = false;
    let interval = 1000 / safeFps;

    return {
        reset(nowMs: number) {
            owed = 0;
            last = nowMs;
            started = false;
        },
        phase() {
            // `owed` is the unspent remainder after the last whole frame, so the
            // ratio is the sub-frame position. Clamped because a tick that was
            // capped by maxCatchUp can leave a remainder larger than one frame.
            if (!started || interval <= 0) return 0;
            const p = owed / interval;
            return p > 0 ? (p < 1 ? p : 0.999) : 0;
        },
        tick(nowMs: number, speed = 1) {
            if (!started) {
                // Show the first frame on the very first tick rather than waiting
                // out an interval first — otherwise every start and every resume
                // opens with a blank frame time.
                last = nowMs;
                started = true;
                return 1;
            }
            // Assigned to the closed-over binding, not a local, because phase()
            // has to divide by the same speed-adjusted interval this tick used.
            interval = 1000 / (safeFps * (speed > 0 ? speed : 1));
            owed += nowMs - last;
            last = nowMs;
            // Within a hair of a whole frame counts as a whole frame. Neither a
            // vsync interval nor a frame interval is exactly 1000/fps, so an
            // exact-cadence display (30fps clip on a 30Hz screen) otherwise lands
            // a few ulps short every other tick and alternates 0, 2, 0, 2 — steady
            // in aggregate but visibly uneven.
            const EPSILON_MS = 1;
            if (owed + EPSILON_MS < interval) return 0;

            let steps = Math.floor((owed + EPSILON_MS) / interval);
            owed -= steps * interval;
            if (steps > maxCatchUp) {
                steps = maxCatchUp;
                owed = 0;
            }
            return steps;
        },
    };
}
