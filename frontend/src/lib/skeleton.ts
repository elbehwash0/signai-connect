/**
 * Skeleton rendering shared by the Text-to-Sign and Dictionary pages.
 *
 * Both pages used to carry their own copy of this code, and only one of them got
 * fixes. Keeping it here means the two views cannot drift apart again.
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

// ─── Skeleton topology ─────────────────────────────────────────────────────────
export const HAND_CONNECTIONS = [
    [0,1],[1,2],[2,3],[3,4],
    [0,5],[5,6],[6,7],[7,8],
    [0,9],[9,10],[10,11],[11,12],
    [0,13],[13,14],[14,15],[15,16],
    [0,17],[17,18],[18,19],[19,20],
    [5,9],[9,13],[13,17],
];

export const POSE_CONNECTIONS = [
    [11,12],[11,13],[13,15],[12,14],[14,16],
    [11,23],[12,24],[23,24],[23,25],[24,26],[25,27],[26,28],
];

/** A hand whose joints are all at the origin was never detected. */
export function handPresent(hand: Landmark[] | undefined): boolean {
    if (!hand || hand.length === 0) return false;
    for (const p of hand) {
        if (!p) continue;
        if (Math.abs(p.x) > 0.001 || Math.abs(p.y) > 0.001) return true;
    }
    return false;
}

/** Dark gradient stage + grid, matching the OpenCV renderer's background. */
export function drawStage(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#0B0F14');
    bgGrad.addColorStop(1, '#111827');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(25,35,45,0.5)';
    ctx.lineWidth = 0.5;
    for (let y = 0; y < h; y += 40) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let x = 0; x < w; x += 40) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
}

export function drawSkeleton(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    lm: LandmarkSet,
) {
    if (!lm) return;

    const px = (x: number) => x * w;
    const py = (y: number) => y * h;

    // Background body silhouette hint
    if (lm.pose?.length >= 28) {
        const s = lm.pose;
        ctx.save();
        ctx.globalAlpha = 0.07;
        ctx.fillStyle = '#60a5fa';
        ctx.beginPath();
        if (s[11] && s[12] && s[23] && s[24]) {
            ctx.moveTo(px(s[11].x), py(s[11].y));
            ctx.lineTo(px(s[12].x), py(s[12].y));
            ctx.lineTo(px(s[24].x), py(s[24].y));
            ctx.lineTo(px(s[23].x), py(s[23].y));
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();
    }

    // Pose bones
    if (lm.pose?.length) {
        POSE_CONNECTIONS.forEach(([a, b]) => {
            const la = lm.pose[a]; const lb = lm.pose[b];
            if (!la || !lb) return;
            const grad = ctx.createLinearGradient(px(la.x), py(la.y), px(lb.x), py(lb.y));
            grad.addColorStop(0, 'rgba(99,102,241,0.8)');
            grad.addColorStop(1, 'rgba(139,92,246,0.8)');
            ctx.strokeStyle = grad;
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(px(la.x), py(la.y));
            ctx.lineTo(px(lb.x), py(lb.y));
            ctx.stroke();
        });
        lm.pose.forEach(p => {
            if (!p) return;
            ctx.beginPath();
            ctx.arc(px(p.x), py(p.y), 5, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(167,139,250,0.95)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.3)';
            ctx.lineWidth = 1;
            ctx.stroke();
        });
    }

    // Hands are skipped entirely when absent. Drawing a hand collapsed at the
    // origin is what produced the flicker in the corner of the canvas during
    // one-handed signs.
    const drawHand = (hand: Landmark[], boneColor: string, tipColor: string, jointColor: string) => {
        if (!handPresent(hand)) return;
        HAND_CONNECTIONS.forEach(([a, b]) => {
            const la = hand[a]; const lb = hand[b];
            if (!la || !lb) return;
            ctx.strokeStyle = boneColor;
            ctx.lineWidth = 2.5;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(px(la.x), py(la.y));
            ctx.lineTo(px(lb.x), py(lb.y));
            ctx.stroke();
        });
        hand.forEach((p, i) => {
            if (!p) return;
            const isFingerTip = [4, 8, 12, 16, 20].includes(i);
            ctx.beginPath();
            ctx.arc(px(p.x), py(p.y), isFingerTip ? 5.5 : 3.5, 0, Math.PI * 2);
            ctx.fillStyle = isFingerTip ? tipColor : jointColor;
            ctx.fill();
        });
    };

    drawHand(lm.left_hand, 'rgba(34,211,238,0.85)', 'rgba(103,232,249,1)', 'rgba(34,211,238,0.9)');
    drawHand(lm.right_hand, 'rgba(251,146,60,0.85)', 'rgba(253,186,116,1)', 'rgba(251,146,60,0.9)');
}

/**
 * Fit a source rectangle into the canvas, preserving aspect ratio.
 * Returns the destination box for drawImage.
 */export function fitBox(cw: number, ch: number, sw: number, sh: number) {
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
