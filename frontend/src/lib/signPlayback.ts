import {
    createLandmarkSampler,
    createTrails,
    drawSkeleton,
    drawStage,
    fitBox,
    loadImage,
    resetTrails,
} from './skeleton';
import { absoluteSignUrl, type SignResponse } from './signApi';

/**
 * Draws frame `i` of a loaded clip into a canvas of `cw`×`ch`.
 *
 * `i` may be fractional. The landmark path reads it as a position on the clip's
 * timeline and blends the two frames either side, which is what raises playback
 * from the recorded 30fps to the display's refresh rate. The image paths can
 * only show a frame they have, so they floor it.
 */
export type FrameDrawer = (
    ctx: CanvasRenderingContext2D,
    cw: number,
    ch: number,
    i: number,
) => void;

/**
 * Build a per-frame draw function for whichever payload the service returned.
 *
 * The service answers in three shapes and this is the only place that knows the
 * difference. It used to live inside the translator page, so the lesson player
 * grew its own loop that understood loose per-frame JPEGs alone — a shape the
 * service no longer produces, which is why every lesson sign 404'd while the
 * translator played fine.
 */
export async function buildDrawer(
    data: SignResponse,
    bottomInset = 0,
    zoom = 1,
): Promise<FrameDrawer | null> {
    // Landmarks — the fast path. Raw joint positions, drawn client-side.
    if (data.frames && data.frames.length > 0) {
        const frames = data.frames;
        const sample = createLandmarkSampler(frames);
        // Wrist trails need history, so they live with the drawer rather than
        // being rebuilt per frame. A non-sequential index means the playhead
        // jumped (loop restart or scrub), where a trail from the old position
        // would draw a streak across the canvas.
        const trails = createTrails();
        let prev = -1;
        return (ctx, cw, ch, i) => {
            const lm = sample(i);
            if (!lm) return;
            const whole = Math.floor(i);
            if (whole !== prev && whole !== prev + 1) resetTrails(trails);
            // Several draws share one source frame at any refresh rate above the
            // clip's own; only the first of them extends the trail.
            const advanceTrail = whole !== prev;
            prev = whole;
            drawStage(ctx, cw, ch);
            drawSkeleton(ctx, cw, ch, lm, { trails, bottomInset, zoom, advanceTrail });
        };
    }

    // Sprite sheet — every frame packed into one JPEG grid by Python/OpenCV.
    if (data.spriteUrl) {
        const sprite = await loadImage(absoluteSignUrl(data.spriteUrl)!);
        const fw = data.frameWidth || 800;
        const fh = data.frameHeight || 600;
        const cols = data.spriteCols || 6;
        return (ctx, cw, ch, pos) => {
            const i = Math.floor(pos);
            const box = fitBox(cw, Math.max(ch - bottomInset, 1), fw, fh);
            ctx.clearRect(0, 0, cw, ch);
            ctx.drawImage(
                sprite,
                (i % cols) * fw, Math.floor(i / cols) * fh, fw, fh,
                box.x, box.y, box.w, box.h,
            );
        };
    }

    // Loose per-frame JPEGs — no longer produced, but old cached sessions have them.
    if (data.totalFrames > 0 && data.frameBaseUrl) {
        const base = absoluteSignUrl(data.frameBaseUrl)!;
        const images = await Promise.all(
            Array.from({ length: data.totalFrames }, (_, i) =>
                loadImage(`${base}${String(i).padStart(4, '0')}.jpg`)),
        );
        return (ctx, cw, ch, pos) => {
            const img = images[Math.floor(pos)];
            if (!img || !img.complete || !img.naturalWidth) return;
            const box = fitBox(cw, Math.max(ch - bottomInset, 1), img.naturalWidth, img.naturalHeight);
            ctx.clearRect(0, 0, cw, ch);
            ctx.drawImage(img, box.x, box.y, box.w, box.h);
        };
    }

    return null;
}
