import { motion } from 'framer-motion';
import { useMotion, spring } from '../../lib/motion';

/* The stroke's length, so `strokeDashoffset` can be expressed as a fraction of
   it. r=30 is the geometry every caller shares; changing it means changing this. */
const R = 30;
const RING = 2 * Math.PI * R;

/**
 * A ring that fills to `value / max`, with the count in the middle.
 *
 * Used for lesson progress in two places — the dashboard's current unit and the
 * curriculum list — so the same number is drawn the same way in both.
 *
 * It is a `progressbar` with an `aria-valuetext`, because "3/4" read aloud on
 * its own does not say what is being counted. The digits in the centre are
 * `aria-hidden`: they duplicate the value the role already announces.
 *
 * The fill animates from empty on mount, which is the one place motion carries
 * meaning here — it shows the direction of travel. Under reduced motion it
 * simply appears at its value.
 */
export default function ProgressRing({
    value,
    max,
    label,
    unit = 'signs',
    size = 68,
    delay = 0.25,
}: {
    value: number;
    max: number;
    /** Extra context for the accessible name, e.g. the unit title. */
    label?: string;
    /** What is being counted, for the spoken value. */
    unit?: string;
    size?: number;
    delay?: number;
}) {
    const m = useMotion();
    const fraction = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
    const text = `${value} of ${max} ${unit} done${label ? ` — ${label}` : ''}`;

    return (
        <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={max}
            aria-valuenow={value}
            aria-valuetext={text}
            className="relative shrink-0"
            style={{ width: size, height: size }}
        >
            <svg viewBox="0 0 68 68" className="size-full -rotate-90" aria-hidden="true">
                <circle
                    cx="34"
                    cy="34"
                    r={R}
                    fill="none"
                    strokeWidth="5"
                    className="stroke-surface-hover"
                />
                <motion.circle
                    cx="34"
                    cy="34"
                    r={R}
                    fill="none"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={RING}
                    initial={{ strokeDashoffset: RING }}
                    animate={{ strokeDashoffset: RING * (1 - fraction) }}
                    transition={
                        m.reduced ? { duration: 0 } : { ...spring('ui'), delay }
                    }
                    className="stroke-accent"
                />
            </svg>
            <span
                aria-hidden="true"
                className="absolute inset-0 flex items-center justify-center text-body-sm font-semibold tracking-tight text-ink nums"
            >
                {value}/{max}
            </span>
        </div>
    );
}
