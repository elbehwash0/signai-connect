import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

/** The design's background clip. */
const DEFAULT_SRC =
    'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260508_215831_c6a8989c-d716-4d8d-8745-e972a2eec711.mp4';

interface HeroVideoProps {
    src?: string;
    /**
     * Scrim strength behind the foreground text. Text over video cannot be
     * contrast-checked — the frame underneath keeps changing — so a wash of the
     * page colour is what actually guarantees the copy stays readable.
     */
    scrim?: 'none' | 'soft' | 'strong';
    className?: string;
}

/**
 * Fullscreen decorative background video.
 *
 * Decorative is the operative word: it is `aria-hidden`, carries no controls and
 * no audio, and the page is complete without it. Which is also why it must not
 * insist on playing — under `prefers-reduced-motion` it holds a single frame
 * instead, and it pauses whenever the tab is hidden rather than looping a few
 * megabytes at someone who is not looking.
 */
export default function HeroVideo({ src = DEFAULT_SRC, scrim = 'soft', className = '' }: HeroVideoProps) {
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

    const scrimClass = {
        none: '',
        soft: 'bg-gradient-to-t from-page via-page/55 to-page/10',
        strong: 'bg-gradient-to-t from-page via-page/80 to-page/40',
    }[scrim];

    return (
        <div className={`absolute inset-0 overflow-hidden ${className}`} aria-hidden="true">
            {/* Sits under the video, so a blocked or failed download degrades to a
                tinted page rather than a black rectangle. */}
            <div className="absolute inset-0 bg-page bg-mesh" />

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
                    className="absolute inset-0 w-full h-full object-cover"
                />
            )}

            {scrimClass && <div className={`absolute inset-0 ${scrimClass}`} />}
        </div>
    );
}
