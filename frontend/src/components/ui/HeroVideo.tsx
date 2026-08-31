import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

/** The design's clip. */
const DEFAULT_SRC =
    'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260508_215831_c6a8989c-d716-4d8d-8745-e972a2eec711.mp4';

interface HeroVideoProps {
    src?: string;
    /** Visibility and stacking only — position and size belong to the component. */
    className?: string;
    /**
     * Darken the bottom-left corner in the dark theme, for a caller that puts
     * copy there. Off by default: the sign-in page floats an opaque card over
     * the clip instead, and a scrim under an opaque card is wasted paint.
     */
    scrim?: boolean;
}

/**
 * The design's fullscreen backdrop: the clip behind everything, navbar included,
 * with no frame, no border, no radius and nothing drawn on top of it.
 *
 * Two problems had to be solved to let it be exactly that.
 *
 * The hand used to fade out along its lower half. That was a bottom-up gradient
 * of the page colour, put there to keep the bottom-left copy legible — and the
 * hand is in the bottom half of the frame, so the scrim ate the subject it was
 * supposed to sit beside. What replaced it is a corner gradient small enough that
 * it cannot reach the hand (`.hero-scrim`), and only in the dark theme, where the
 * arithmetic actually requires one. Where copy and hand genuinely cannot share a
 * frame — a viewport too narrow or too tall to crop 16:9 wide — the clip becomes
 * a band at the top and the copy sits below it, which is what `band:` is for.
 *
 * The clip also only ever blended into a light page: a dark hand on a near-white
 * ground, so on a near-black page it was a lit rectangle. Inverting it made the
 * ground dark and the hand white, which is the one thing the dark theme must not
 * do — it is the same hand in both themes. It is dimmed instead. See
 * `.hero-clip` in index.css for the rest of that reasoning.
 *
 * The clip stays decorative — `aria-hidden`, no controls, no audio, the page is
 * complete without it — which is why it must not insist on playing: under
 * `prefers-reduced-motion` it holds a single frame, and it pauses whenever the
 * tab is hidden rather than looping a few megabytes at someone who is not
 * looking.
 */
export default function HeroVideo({ src = DEFAULT_SRC, className = '', scrim = false }: HeroVideoProps) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const reduced = useReducedMotion() === true;
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const el = videoRef.current;
        if (!el || reduced) return;

        const sync = () => {
            if (document.hidden) {
                el.pause();
            } else {
                // play() rejects when autoplay is blocked; there is nothing to do
                // about that and nothing depends on it, so swallow it.
                void el.play().catch(() => {});
            }
        };
        document.addEventListener('visibilitychange', sync);
        return () => document.removeEventListener('visibilitychange', sync);
    }, [reduced]);

    return (
        <div
            aria-hidden="true"
            /* Never animated by the route reveal. It is a full-viewport video: a
               blur would re-rasterise the whole frame every frame, and even a bare
               translate on it reads as the backdrop sliding rather than the page
               arriving. */
            data-reveal="none"
            /* Click-through, so a backdrop spanning the viewport cannot swallow a
               press meant for the nav or the CTA sitting over it. */
            className={`absolute inset-x-0 top-0 bottom-0 band:bottom-auto band:h-[62svh] overflow-hidden pointer-events-none ${className}`}
        >
            {/* Under the video, so a blocked or failed download degrades to the
                page colour rather than a black rectangle. */}
            <div className="absolute inset-0 bg-page" />

            {!failed && (
                <video
                    ref={videoRef}
                    // The #t=0.1 fragment makes the browser seek to a real frame while
                    // still only preloading metadata, so the reduced-motion path shows
                    // a picture instead of an empty box.
                    src={reduced ? `${src}#t=0.1` : src}
                    autoPlay={!reduced}
                    muted
                    loop={!reduced}
                    playsInline
                    preload="metadata"
                    tabIndex={-1}
                    onError={() => setFailed(true)}
                    className="hero-clip absolute inset-0 w-full h-full object-cover"
                />
            )}

            {/* Banded, the copy is below the clip rather than on it, so there is
                nothing here to keep legible. */}
            {scrim && <div className="hero-scrim absolute inset-0 band:hidden" />}
        </div>
    );
}
