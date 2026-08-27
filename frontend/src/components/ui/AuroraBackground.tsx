import { useMemo } from 'react';
import Aurora from './Aurora';
import { useTheme } from '../../lib/theme';

/**
 * AuroraBackground — the site's ambient background layer.
 *
 * Mounted exactly once, by `App`, into `#page-backdrop`. It used to be passed to
 * `PageShell`'s `background` prop by each of the fifteen pages that wanted it,
 * which meant the WebGL context was destroyed and the fragment shader recompiled
 * on every navigation between any two of them — inside the frame the reader was
 * already waiting on. One context per session is the whole reason this moved.
 *
 * Because it never unmounts, the routes that do *not* show it (the landing hero
 * and the auth screens, which cover the viewport) hide it with opacity and pass
 * `paused`, rather than taking it out of the tree.
 *
 * There is deliberately only one intensity. A dimmer "quiet" tone for the
 * working views was tried and pulled: at 0.2/0.3 behind a mask that ended at 62%
 * it was near-invisible, so those pages read as having no background at all
 * rather than as having a restrained one. One setting everywhere is what makes
 * the site look like one place.
 *
 * ── The ramp ──
 * Sampled per theme: cool indigo/lavender/teal over the near-white page, deeper
 * blue/violet/cyan over the near-black one. Green stays out of the dark ramp on
 * purpose — it dominates against #07111F.
 *
 * `amplitude` is deliberately identical in both themes. Aurora keys its setup
 * effect on it, so changing it with the theme would tear down the WebGL context
 * and build a new one on every toggle. Stops, blend and speed are read live each
 * frame, so those are free to differ.
 */
export default function AuroraBackground({ paused = false }: { paused?: boolean }) {
    const [theme] = useTheme();

    const aurora = useMemo(
        () =>
            theme === 'dark'
                ? { stops: ['#2563EB', '#7C3AED', '#06B6D4'], blend: 0.5, amplitude: 1.0, speed: 0.45 }
                : { stops: ['#6D7CFF', '#9B8AFB', '#7DD3C7'], blend: 0.5, amplitude: 1.0, speed: 0.5 },
        [theme],
    );

    return (
        <Aurora
            className="aurora-layer"
            colorStops={aurora.stops}
            blend={aurora.blend}
            amplitude={aurora.amplitude}
            speed={aurora.speed}
            /* Read live in the frame loop, so this is not part of Aurora's setup
               key and toggling it never rebuilds the context. */
            paused={paused}
            mouseInteraction
            /* Upstream's lean is 1.0. A little past it, so following the pointer
               is legible as a response rather than something you have to look
               for. Aurora still caps this at 0.35 under `prefers-reduced-motion`. */
            mouseStrength={1.4}
        />
    );
}
