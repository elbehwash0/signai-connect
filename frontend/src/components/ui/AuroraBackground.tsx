import { useMemo } from 'react';
import Aurora from './Aurora';
import { useTheme } from '../../lib/theme';

/**
 * AuroraBackground — the site's ambient background layer.
 *
 * Every page that wants the aurora passes this to `PageShell`'s `background`
 * prop. It exists so the theme ramp and the pointer lean live in one place
 * instead of being retyped per page; the dashboard grew both inline first, and a
 * second copy would already have drifted.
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
export default function AuroraBackground() {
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
            mouseInteraction
            /* Upstream's lean is 1.0. A little past it, so following the pointer
               is legible as a response rather than something you have to look
               for. Aurora still caps this at 0.35 under `prefers-reduced-motion`. */
            mouseStrength={1.4}
        />
    );
}
