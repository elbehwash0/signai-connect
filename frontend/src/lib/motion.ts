/**
 * Shared framer-motion variants.
 *
 * Two rules hold everywhere they are used: motion carries meaning (entry,
 * ordering) rather than decoration, and nothing animates `width`/`height` —
 * only `opacity` and `transform`, which the compositor can handle without
 * re-laying-out the page mid-animation.
 *
 * Every variant is also reachable in a reduced-motion form. `useMotion()`
 * returns the damped set when the OS asks for less motion, so a component opts
 * in once instead of branching at each call site.
 */
import { useReducedMotion, type Transition, type Variants } from 'framer-motion';

/** 300–400ms with a gentle deceleration: quick, but not snappy enough to jar. */
export const EASE: Transition['ease'] = [0.22, 1, 0.36, 1];

export const fadeUp: Variants = {
    hidden: { opacity: 0, y: 12 },
    show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } },
};

export const fadeIn: Variants = {
    hidden: { opacity: 0 },
    show: { opacity: 1, transition: { duration: 0.3, ease: EASE } },
};

export const scaleIn: Variants = {
    hidden: { opacity: 0, scale: 0.97 },
    show: { opacity: 1, scale: 1, transition: { duration: 0.3, ease: EASE } },
};

/** Parent of a list: children enter 60ms apart, in order. */
export const stagger: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: 0.06, delayChildren: 0.04 } },
};

/** Exit is faster than entry — leaving should not hold the user up. */
export const sheet: Variants = {
    hidden: { opacity: 0, y: -8 },
    show: { opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE } },
    exit: { opacity: 0, y: -8, transition: { duration: 0.14, ease: EASE } },
};

/** The same variants with all movement removed, keeping only opacity. */
const still: Record<string, Variants> = {
    fadeUp: { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.01 } } },
    fadeIn: { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.01 } } },
    scaleIn: { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.01 } } },
    stagger: { hidden: {}, show: {} },
    sheet: {
        hidden: { opacity: 0 },
        show: { opacity: 1, transition: { duration: 0.01 } },
        exit: { opacity: 0, transition: { duration: 0.01 } },
    },
};

export interface MotionSet {
    fadeUp: Variants;
    fadeIn: Variants;
    scaleIn: Variants;
    stagger: Variants;
    sheet: Variants;
    /** True when the user asked for reduced motion; skip decorative effects. */
    reduced: boolean;
}

export function useMotion(): MotionSet {
    const reduced = useReducedMotion() === true;
    if (reduced) {
        return { ...(still as unknown as Omit<MotionSet, 'reduced'>), reduced };
    }
    return { fadeUp, fadeIn, scaleIn, stagger, sheet, reduced };
}
