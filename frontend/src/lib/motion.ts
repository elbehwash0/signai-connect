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
import { type TargetAndTransition, type Transition, type Variants } from 'motion/react'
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

/**
 * The selection indicator's spring — the one hand-written spring in the app.
 *
 * Everything else comes from `transitions.ts`, which is generated, and whose
 * tiers were fitted against curves measured on ~150–300ms opacity and scale
 * changes. The indicator is a different problem: it is a *projected* layout
 * animation, so its distance is whatever the gap between two nav items happens
 * to be, and the same spring has to read as deliberate across 40px and as quick
 * across 300px. `snap` (stiffness 1204, damping 69) is visibly abrupt at the
 * long end, and `ui` overshoots at the short one.
 *
 * `mass: 0.75` is also why this cannot be a token: `SpringToken` fixes mass at 1
 * by construction. Three call sites share it — `Pill`'s `Thumb`, the nav
 * indicator and `FluidTabs` — so a selection moving anywhere in the app moves at
 * one speed. Reach it through `useIndicatorTransition()` rather than directly,
 * so the reduced-motion form cannot be forgotten at a call site.
 */
export const INDICATOR_SPRING: Transition = {
    type: 'spring',
    stiffness: 380,
    damping: 34,
    mass: 0.75,
}

/**
 * The label's colour flip, timed to land with the indicator rather than ahead of
 * it. A selected label that turns before the fill reaches it reads as two
 * separate events.
 *
 * Kept as an object because it is the canonical form of the number, and mirrored
 * literally in `LABEL_COLOR_CLASS` for the CSS side. Every label flip in the app
 * is currently a CSS transition rather than a Motion `color` animation — Motion
 * cannot interpolate a `var()`-based colour token, and every label colour here is
 * one — so this object has no Motion call site today. It is the reference the
 * class string is derived from, and the thing to hand a Motion `transition` if a
 * label ever flips between two literal colours.
 *
 * The duplication is deliberate and unavoidable: Tailwind reads class names out of
 * the source text, so an arbitrary value cannot be built from this at runtime.
 * They are adjacent so that changing one without the other is hard to miss.
 */
export const LABEL_TRANSITION: Transition = { duration: 0.28, ease: [0.32, 0.72, 0, 1] }

/** `LABEL_TRANSITION` as classes. `motion-reduce` drops it to an instant flip. */
export const LABEL_COLOR_CLASS =
    'transition-colors duration-[280ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'

/**
 * The indicator's transition for the current reduced-motion preference.
 *
 * Reduced motion gets `duration: 0`, not "no indicator": the fill still ends up
 * under the selected item, it simply does not travel there. The state change is
 * still communicated, which is the rule everything here has to satisfy.
 */
export function useIndicatorTransition(): Transition {
    return useReducedMotionSafe() ? { duration: 0 } : INDICATOR_SPRING
}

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
 *
 * For a *list whose items change* — an item added, a filter applied. Not for a
 * page's arrival: `lib/routeReveal` owns that, on the route and on scroll, and a
 * second driver on the same elements is what this file's `useReveal` used to be.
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

/* `useReveal` was here: a `useInView` hook that returned `initial="hidden"` +
   `animate` for a scroll reveal. It is gone rather than kept-and-unused, because
   what it returns is precisely the thing that breaks the route transition. Motion
   writes an inline `opacity` onto every element it drives, and `routeReveal`'s
   `flatten()` skips any element that already carries one — that means another
   animation owns it. So every block with a `useReveal` wrapper was a block the
   route walk stepped over: it faded itself in on mount and then never blurred,
   which is exactly the "only the text animates" the redesign was reported for.
   Twelve files carried one. Scroll reveals now come from the engine's own
   observer, which reveals below-the-fold blocks with the same weighting and the
   same blur as the ones that arrive with the route. */

/* ────────────────────────── route transitions ────────────────────────────────
 *
 * Two layers, deliberately kept apart:
 *
 *   1. the *route container* fades and scales — one element, no filter, so the
 *      header, the fixed background layers and the sticky bars underneath it
 *      keep their containing block;
 *   2. the *content inside it* resolves from blurred to sharp, staggered and
 *      weighted by role, so the page reads as typography arriving in order
 *      rather than as a filter being lifted off a screenshot.
 *
 * The variant state names here are `hidden`/`shown`/`leaving`, distinct from the
 * `hidden`/`show` pair used by `fadeUp` and friends above. That is on purpose:
 * the two schemes must never cross-wire, because a page's existing scroll
 * reveals stay on `show` and would otherwise be driven twice — once by scroll
 * and once by the route.
 */

/**
 * The route curve.
 *
 * Not the app-wide `EASE` (`[0.22, 1, 0.36, 1]`), which front-loads its movement
 * and lurches when stretched to the 616ms a page entrance runs for. This one
 * keeps a long, even tail at that duration. `EASE` is unchanged; this is
 * additive.
 */
export const ROUTE_EASE = [0.16, 1, 0.3, 1] as const

/**
 * The curve the *outgoing* container's opacity rides.
 *
 * `ROUTE_EASE` is an ease-out — it spends most of its travel in the first fifth of
 * its duration — which is what an arrival wants and what a departure must not have.
 * Run 1 → 0 on it and the leaving page sheds about 80% of its opacity in the first
 * 90ms, while the incoming page is still at the very start of its own entrance. The
 * result was two or three frames with almost nothing on them, seen as a flash of the
 * background behind: measured, the outgoing content sat at ~0.02 at t = 88ms.
 *
 * Linear, and only for `opacity`. Linear because the leaving container is the layer
 * that *occludes* the arriving one — it is pinned on top at `z-20` — so a curve that
 * holds it near-opaque keeps an already-empty page in front of a page that is
 * trying to arrive, which is the same hole in a different place. And only opacity,
 * because the `scale` is the part that should still feel eased; it keeps
 * `ROUTE_EASE`, so the movement is unchanged and only the fade is re-timed.
 */
const ROUTE_EXIT_OPACITY_EASE = 'linear' as const

/**
 * How long a route transition runs, as a multiplier over the unscaled base
 * below. `cinematic` is the shipped default on every route. `relaxed` exists so
 * the high-frequency screens (`/translation`, `/lessons`, `/community`,
 * `/dashboard`) can be dropped to a shorter transition later without anyone
 * re-deriving a second set of timings by hand.
 */
export type RouteFeel = 'cinematic' | 'relaxed'
const FEEL: Record<RouteFeel, number> = { cinematic: 2.2, relaxed: 1.55 }

/**
 * Unscaled *container* timings (s). Every shipped number is one of these × `FEEL`.
 *
 * The content half's numbers — lead, per-block step, word step, card step, the
 * per-weight resolve duration and the exit — are not here; they are `BASE` in
 * `lib/routeReveal.ts`, in milliseconds, next to the code that uses them. Two
 * copies of the same arithmetic in two files is how the two halves drift apart.
 */
const ROUTE = {
    exit: 0.15, // ×2.2 = 330ms
    enter: 0.28, // ×2.2 = 616ms
    hold: 0.0318, // ×2.2 =  70ms — the empty beat between out and in
} as const

/** Reduced motion: a crossfade that is still perceptible, and nothing else. */
const ROUTE_IN_STILL: Transition = { duration: 0.13, ease: 'linear' }
const ROUTE_OUT_STILL: Transition = { duration: 0.09, ease: 'linear' }

/**
 * How much of the outgoing page's departure the incoming one waits for, as a
 * fraction of `exit + hold`.
 *
 * `1` was the original fade-through: the old page completely gone, the beat paid in
 * full, and only then the new one — 400ms at `cinematic` during which the reader is
 * looking at nothing. That is the "recognizable delay", and it was structural rather
 * than a stall: shortening the animations would not have removed it, because the
 * emptiness is the *point* of a fade-through.
 *
 * `0` is what ships. The two pages dissolve into each other with no wait at all:
 * the durations are untouched, the incoming entrance simply begins on the first
 * frame of the outgoing exit, and there is no interval in which neither page is on
 * screen. The reason `0` is safe — and the note here used to say it was not — is the
 * z-order. The outgoing page is pinned on top; the incoming page arrives underneath
 * it. So they do not cross at 50% each and read as a double exposure: the leaving
 * page occludes the arriving one and hands over as it fades, which is a dissolve
 * with a direction. Combined with the two departure curves above, the ink on screen
 * never drops below about half, where before it went to nearly nothing.
 *
 * Kept as a fraction rather than deleted because it is the one number that trades
 * perceived latency against overlap, and the arithmetic that derives `lead` from it
 * is what both halves of the transition schedule against.
 */
const ROUTE_WAIT = 0

export interface RouteOpts {
    feel?: RouteFeel
    reduced?: boolean
}

/** The same container numbers in milliseconds, for the imperative side. */
export interface RouteTimings {
    /** How long the outgoing container takes to leave. */
    exit: number
    /** The beat between the two pages. Unused at `ROUTE_WAIT: 0`. */
    hold: number
    /** How long the incoming container takes to arrive, once it starts. */
    enter: number
    /**
     * When the incoming container starts — `(exit + hold) × ROUTE_WAIT`, so `0`
     * for the shipped dissolve.
     *
     * The one number the imperative half should actually schedule against.
     * Everything that used to be written as `exit + hold` (the content reveal's
     * offset, the pointer-events release, the `will-change` clear) reads it, so
     * they cannot separate from the container if the fraction ever moves.
     */
    lead: number
}

/**
 * The container timings as milliseconds.
 *
 * `RouteTransition` needs them as numbers rather than as a `Transition`: the two
 * pages overlap, so it has to know how long the outgoing one takes in order to hold
 * the incoming page's content back by exactly that much, and how long the whole
 * thing runs in order to stop pausing the ambient animations at the end of it rather
 * than at a guessed ceiling. Derived from the same constants as
 * `routeContainerFor`, so the two can never disagree.
 */
export function routeTimings({ feel = 'cinematic', reduced = false }: RouteOpts = {}): RouteTimings {
    if (reduced) {
        const exit = (ROUTE_OUT_STILL.duration ?? 0) * 1000
        return { exit, hold: 0, enter: (ROUTE_IN_STILL.duration ?? 0) * 1000, lead: exit * ROUTE_WAIT }
    }
    const k = FEEL[feel]
    const exit = ROUTE.exit * k * 1000
    const hold = ROUTE.hold * k * 1000
    return { exit, hold, enter: ROUTE.enter * k * 1000, lead: (exit + hold) * ROUTE_WAIT }
}

export interface RouteContainerProps {
    initial: TargetAndTransition
    animate: TargetAndTransition
    exit: TargetAndTransition
}

/**
 * The props for the element `AnimatePresence` keys on `pathname`.
 *
 * The incoming container is mounted at the *start* of the transition rather than
 * after it — the two pages overlap in the DOM so that React can pay the new page's
 * mount cost while the old one is still on screen. See `RouteTransition` for why.
 * At `ROUTE_WAIT: 0` there is no delay in front of its entrance either, so the
 * frame the reader sees after pressing a link already has the new page moving in it.
 */
export function routeContainerFor({ feel = 'cinematic', reduced = false }: RouteOpts = {}): RouteContainerProps {
    // The one arithmetic path, so the declarative half and the imperative half
    // cannot be given two different answers for when the entrance starts.
    const { lead } = routeTimings({ feel, reduced })
    if (reduced) {
        return {
            initial: { opacity: 0 },
            animate: {
                opacity: 1,
                transition: { ...ROUTE_IN_STILL, delay: lead / 1000 },
            },
            exit: { opacity: 0, transition: ROUTE_OUT_STILL },
        }
    }
    const k = FEEL[feel]
    const ease = bezier(ROUTE_EASE)
    return {
        initial: { opacity: 0, scale: 1.018 },
        animate: {
            opacity: 1,
            scale: 1,
            transition: { duration: ROUTE.enter * k, ease, delay: lead / 1000 },
        },
        exit: {
            opacity: 0,
            scale: 0.9775,
            transition: {
                duration: ROUTE.exit * k,
                ease,
                // Per-property override: the scale keeps the route curve, the fade
                // gets a departure curve. See `ROUTE_EXIT_OPACITY_EASE`.
                opacity: { duration: ROUTE.exit * k, ease: ROUTE_EXIT_OPACITY_EASE },
            },
        },
    }
}

/** The shipped cinematic container: 330ms out dissolving straight into 616ms in. */
export const routeContainer = routeContainerFor()

/**
 * What a revealed element *is* — the weights, the blur radii and the stagger
 * rates — is not here. The content half of a route transition is run against the
 * DOM by `lib/routeReveal.ts` rather than by Motion, because Motion animates
 * `filter` from JS: one `style.filter` write per frame on the main thread, which
 * re-rasterises the blurred layer every frame. On a page with a grid of cards
 * that is the whole frame budget. The Web Animations API hands the same three
 * properties to the compositor.
 *
 * What stays here is the outer half — one element, `opacity` and `scale`, no
 * filter — because that one *is* declarative and is driven by `AnimatePresence`.
 */
