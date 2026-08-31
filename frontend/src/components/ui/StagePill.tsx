import { AnimatePresence, motion } from 'framer-motion';
import { useReducedMotionSafe } from '../../lib/useReducedMotionSafe';

/**
 * The stage indicator that sits over the animation canvas while a translation is
 * being built.
 *
 * It replaces a pill that said "Building the animation…" from the first
 * millisecond to the last. That was accurate for the final few seconds and a lie
 * for everything before them, and — worse for the person watching — it never
 * changed, which is indistinguishable from a page that has stopped responding.
 * This one is handed a stage by `watchProgress` and reads out what the server is
 * actually doing.
 *
 * Three deliberate constraints:
 *
 * It never contains any part of what the user typed. The input box is a few pixels
 * below it with the sentence still in it, so quoting words back would be noise;
 * the server side enforces this by refusing to send text at all.
 *
 * The label crossfades on *stage* change, not on every value change. Within a
 * stage the numbers tick in place ("sign 3 of 7" → "4 of 7"), because a full
 * blur-through every 400ms for one digit is fidgeting rather than motion. Stage
 * changes are the real events, so those get the transition.
 *
 * The width is animated by `layout` rather than by anything measured here. Label
 * lengths vary a lot between stages and nothing in this file can know the font
 * metrics; framer measures for us, and `popLayout` takes the outgoing label out of
 * flow so the incoming one is what the container sizes to while they overlap.
 */

/** Blur-through at component scale: the page's route reveal, one element wide. */
const LABEL_IN = { opacity: 1, y: 0, filter: 'blur(0px)' };
const LABEL_OUT = { opacity: 0, y: -6, filter: 'blur(4px)' };
const LABEL_FROM = { opacity: 0, y: 6, filter: 'blur(4px)' };

const LABEL_TWEEN = { duration: 0.3, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] };
const PILL_TWEEN = { duration: 0.26, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] };

export interface StagePillProps {
    /** Mount/unmount with a transition rather than a blink. */
    show: boolean;
    /** Already-formatted, already-safe text. See labelFor in translateProgress. */
    label: string;
    /** Drives the dot and the rail; any string is tolerated. */
    stage: string;
    /** 0-1 when the stage can measure itself, else null for the indeterminate rail. */
    fraction?: number | null;
    className?: string;
}

export default function StagePill({
    show,
    label,
    stage,
    fraction = null,
    className = '',
}: StagePillProps) {
    const reduced = useReducedMotionSafe();

    // Stages where the answer is effectively in hand. The accent dot is the only
    // colour in the pill, so it is spent on the one distinction worth making:
    // still working versus finished.
    const settled = stage === 'done' || stage === 'cached';
    const determinate = typeof fraction === 'number' && fraction >= 0;

    return (
        <AnimatePresence>
            {show && (
                <motion.div
                    /* Held out of the route reveal for the reason SegmentedNav is: this
                       sits inside a stage whose contents change every frame during
                       playback, and a reveal watcher on a mutating subtree re-arms
                       itself forever. */
                    data-reveal="none"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -4 }}
                    animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                    transition={reduced ? { duration: 0 } : PILL_TWEEN}
                    className={`absolute top-3 right-3 z-20 pointer-events-none ${className}`}
                >
                    <motion.div
                        layout={!reduced}
                        transition={reduced ? { duration: 0 } : PILL_TWEEN}
                        className="relative flex items-center gap-2.5 overflow-hidden rounded-full bg-black/55 backdrop-blur-sm px-4 py-2"
                    >
                        <span
                            aria-hidden="true"
                            className={
                                'shrink-0 w-1.5 h-1.5 rounded-full ' +
                                (settled ? 'bg-accent' : 'bg-white/80 stage-dot-pulse')
                            }
                        />

                        {/* mode="popLayout" is what lets the two labels overlap while the
                            container still sizes to the incoming one. With the default
                            mode they would stack and the pill would double in height for
                            the length of the transition. */}
                        <AnimatePresence mode="popLayout" initial={false}>
                            <motion.p
                                key={stage}
                                initial={reduced ? LABEL_IN : LABEL_FROM}
                                animate={LABEL_IN}
                                exit={reduced ? { opacity: 0 } : LABEL_OUT}
                                transition={reduced ? { duration: 0 } : LABEL_TWEEN}
                                className="text-micro font-semibold uppercase tracking-wider text-white/85 whitespace-nowrap"
                            >
                                {label}
                            </motion.p>
                        </AnimatePresence>

                        {/* The rail. Determinate where the stage can count its own work,
                            a travelling sweep where it cannot — never a bar that sits
                            still, which is the thing that reads as frozen. */}
                        <span
                            aria-hidden="true"
                            className="absolute inset-x-0 bottom-0 h-px bg-white/15"
                        >
                            {determinate ? (
                                <motion.span
                                    className="block h-px w-full origin-left bg-white/75"
                                    initial={{ scaleX: 0 }}
                                    animate={{ scaleX: Math.min(1, Math.max(0, fraction as number)) }}
                                    transition={reduced ? { duration: 0 } : { duration: 0.45, ease: 'easeOut' }}
                                />
                            ) : (
                                <span className="block h-px w-1/3 bg-white/75 stage-rail-sweep" />
                            )}
                        </span>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
