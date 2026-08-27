/**
 * Shared motion façade — the site's floor of entry/exit motion, re-derived from
 * the measured token families in `transitions.ts` (ported from ../motion-lab).
 *
 * Two rules hold everywhere these are used: motion carries meaning (entry,
 * ordering, direction) rather than decoration, and nothing animates
 * `width`/`height`/`top`/`left` — only `opacity` and `transform` (`x`/`y`/
 * `scale`), which the compositor handles without re-laying-out the page.
 *
 * SignAI runs the `motion` token family by default: the site's long-standing
 * EASE `[0.22, 1, 0.36, 1]` IS that family's shared bezier, so adopting the
 * family is continuous with what shipped. Marketing pages may pass `'eased'`
 * where a softer curve reads better.
 *
 * Every variant has a reduced-motion form reachable through `useMotion()`:
 * movement is dropped but a gentle opacity fade remains, so the state change is
 * still communicated (less movement, not no feedback).
 */
import { useRef } from 'react'
import { useInView, type Transition, type Variants } from 'motion/react'
import { useReducedMotionSafe } from './useReducedMotionSafe'
import {
    FAMILIES,
    spring as springToken,
    tween,
    type FamilyName,
    type SpringToken,
    type TierName,
} from './transitions'

/** The token family the app animates on by default. Pass `'eased'` per page. */
export const APP_FAMILY: FamilyName = 'motion'

/**
 * A tier's spring in the app family (or an override), ready to hand to a
 * `transition`. Re-exported through the façade — and re-defaulted to
 * `APP_FAMILY` — so a component asks for `spring('snap')` and gets the *motion*
 * family, not `transitions.ts`'s own `eased` default.
 */
export const spring = (name: TierName, family: FamilyName = APP_FAMILY): SpringToken =>
    springToken(name, family)

/** Canonical travel distances (px) and stagger rates (s) for the app family. */
const TRAVEL = FAMILIES[APP_FAMILY].travel
const STAGGER = FAMILIES[APP_FAMILY].stagger

/** A readonly bezier token as a fresh mutable 4-tuple for a framer `Transition`. */
const bezier = (
    e: readonly [number, number, number, number],
): [number, number, number, number] => [e[0], e[1], e[2], e[3]]

/** A tier's tween as a fresh, mutable `Transition` (the token `ease` is readonly). */
const t = (name: TierName, family: FamilyName = APP_FAMILY): Transition => {
    const { duration, ease } = tween(name, family)
    return { duration, ease: bezier(ease) }
}

/** Half-duration form of a tier's tween — exits should not hold the user up. */
const tExit = (name: TierName, family: FamilyName = APP_FAMILY): Transition => {
    const base = t(name, family)
    return { ...base, duration: (base.duration ?? 0.3) / 2 }
}

/** 300ms with a gentle deceleration — the app family's shared curve. */
export const EASE: Transition['ease'] = bezier(tween('ui', APP_FAMILY).ease)

export const fadeUp: Variants = {
    hidden: { opacity: 0, y: TRAVEL.enter },
    show: { opacity: 1, y: 0, transition: t('ui') },
}

export const fadeIn: Variants = {
    hidden: { opacity: 0 },
    show: { opacity: 1, transition: t('ui') },
}

export const scaleIn: Variants = {
    hidden: { opacity: 0, scale: 0.97 },
    show: { opacity: 1, scale: 1, transition: t('ui') },
}

/** Parent of a list: children enter one base-stagger apart, in order. */
export const stagger: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: STAGGER.base, delayChildren: STAGGER.tight } },
}

/** Exit is faster than entry — a popover/sheet leaving should not linger. */
export const sheet: Variants = {
    hidden: { opacity: 0, y: -8 },
    show: { opacity: 1, y: 0, transition: t('ui') },
    exit: { opacity: 0, y: -8, transition: tExit('ui') },
}

/** A movement-free opacity fade — the reduced-motion substitute for a slide. */
const REDUCED_FADE: Transition = { duration: 0.2, ease: 'linear' }

/** The same variants with all movement removed, keeping a gentle opacity fade. */
const still: Record<string, Variants> = {
    fadeUp: { hidden: { opacity: 0 }, show: { opacity: 1, transition: REDUCED_FADE } },
    fadeIn: { hidden: { opacity: 0 }, show: { opacity: 1, transition: REDUCED_FADE } },
    scaleIn: { hidden: { opacity: 0 }, show: { opacity: 1, transition: REDUCED_FADE } },
    stagger: { hidden: {}, show: { transition: { staggerChildren: STAGGER.tight } } },
    sheet: {
        hidden: { opacity: 0 },
        show: { opacity: 1, transition: REDUCED_FADE },
        exit: { opacity: 0, transition: { duration: 0.12, ease: 'linear' } },
    },
}

export interface MotionSet {
    fadeUp: Variants
    fadeIn: Variants
    scaleIn: Variants
    stagger: Variants
    sheet: Variants
    /** True when the user asked for reduced motion; skip decorative effects. */
    reduced: boolean
}

/**
 * The variant set for the current reduced-motion preference. Live: it
 * re-renders if the preference changes mid-session (see `useReducedMotionSafe`),
 * which the old `framer-motion` `useReducedMotion()` did not. The return shape
 * is unchanged, so its existing call sites need no edit.
 */
export function useMotion(): MotionSet {
    const reduced = useReducedMotionSafe()
    if (reduced) {
        return { ...(still as unknown as Omit<MotionSet, 'reduced'>), reduced }
    }
    return { fadeUp, fadeIn, scaleIn, stagger, sheet, reduced }
}

/** The direction a revealed element travels *into* place. `up` starts below. */
export type RevealAxis = 'up' | 'down' | 'left' | 'right'

const axisOffset = (axis: RevealAxis, d: number): { x?: number; y?: number } => {
    switch (axis) {
        case 'up':
            return { y: d }
        case 'down':
            return { y: -d }
        case 'left':
            return { x: d }
        case 'right':
            return { x: -d }
    }
}

/**
 * A transform+opacity enter from one direction. Horizontal axes are authored
 * left-to-right; mirror `distance` for RTL — the source of truth is the computed
 * direction at the animating element, not the document.
 */
export function directional(
    axis: RevealAxis,
    opts: { distance?: number; tier?: TierName; family?: FamilyName } = {},
): Variants {
    const { distance = TRAVEL.enter, tier: name = 'ui', family = APP_FAMILY } = opts
    return {
        hidden: { opacity: 0, ...axisOffset(axis, distance) },
        show: { opacity: 1, x: 0, y: 0, transition: t(name, family) },
    }
}

/**
 * A list-parent stagger by named rate (`tight` | `base` | `relaxed`), to pair
 * with children that carry `fadeUp` / `directional`.
 */
export function listStagger(
    rate: keyof typeof STAGGER = 'base',
    opts: { delayChildren?: number; family?: FamilyName } = {},
): Variants {
    const family = opts.family ?? APP_FAMILY
    return {
        hidden: {},
        show: {
            transition: {
                staggerChildren: FAMILIES[family].stagger[rate],
                delayChildren: opts.delayChildren ?? 0,
            },
        },
    }
}

/**
 * Drive a variant off scroll position. Spread the result onto a `motion`
 * element that also carries `variants`: `ref` measures it, and `animate` flips
 * `hidden`→`show` once ~20% has entered the viewport. Reduced-motion callers
 * still get the reveal, because the paired variant's reduced form fades.
 */
export function useReveal<T extends Element = HTMLDivElement>(
    opts: { amount?: number; once?: boolean } = {},
) {
    const ref = useRef<T>(null)
    const inView = useInView(ref, {
        once: opts.once ?? true,
        amount: opts.amount ?? 0.2,
    })
    return {
        ref,
        initial: 'hidden' as const,
        animate: (inView ? 'show' : 'hidden') as 'show' | 'hidden',
    }
}
