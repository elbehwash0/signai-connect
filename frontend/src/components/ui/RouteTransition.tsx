import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { routeContainerFor, type RouteFeel } from '../../lib/motion';
import { playEnter, playExit, type RevealHandle, type RevealOpts } from '../../lib/routeReveal';
import { useReducedMotionSafe } from '../../lib/useReducedMotionSafe';

/**
 * The route container: the outer half of a page transition, and the thing that
 * drives the inner half.
 *
 * It fades and scales, and it does exactly that — no filter. The content's
 * blur-to-clear reveal is run imperatively by `lib/routeReveal`, against the DOM
 * this container just mounted, for three reasons that all showed up as bugs
 * first:
 *
 *  - it reaches every block on the page rather than the ones someone remembered
 *    to wrap, which is what "only the text animated" was;
 *  - the Web Animations API hands `filter` to the compositor, where Motion writes
 *    `style.filter` from JS once per frame and re-rasterises a blurred layer every
 *    frame — measured as the sitewide lag on card-heavy pages;
 *  - it costs no React state, so nothing re-renders mid-transition. A re-render
 *    that hands Motion a fresh `animate`/`exit` object mid-exit is read as a
 *    changed prop, restarts the exiting element's `animate`, and its exit promise
 *    never resolves — `mode="wait"` then waits for ever and the next page never
 *    mounts.
 *
 * `mode="wait"` is what makes the beat between pages possible: the outgoing page
 * finishes leaving before the incoming one is mounted, and the incoming one then
 * holds at zero opacity for 70ms before it starts. Navigation is never gated on
 * that — the router has already changed, and a second click part-way through
 * simply replaces the pending child, so a double-click lands on the second link
 * rather than queueing two transitions.
 *
 * `initial={false}` keeps the first paint of the app still: a page that blurs in
 * on a cold load reads as a slow site, not a considered one. The scroll reveal is
 * still armed on that first page, so what is below the fold behaves the same
 * whether the page was navigated to or opened cold.
 */

const NOOP: RevealHandle = { cancel() {} };

/** Long enough to cover the longest reveal (158ms lead + 781ms headline + stagger). */
const SETTLE = 1600;

export default function RouteTransition({
    locationKey,
    feel = 'cinematic',
    className = 'flex flex-1 flex-col',
    children,
}: {
    /** `location.pathname` — one transition per path, not per search or hash. */
    locationKey: string;
    /** The speed dial. Cinematic everywhere today; see `RouteFeel`. */
    feel?: RouteFeel;
    className?: string;
    children: ReactNode;
}) {
    const reduced = useReducedMotionSafe();
    // Memoised, and load-bearing rather than tidy: see the note above about a
    // fresh object mid-exit restarting the exiting element's animation.
    const container = useMemo(() => routeContainerFor({ feel, reduced }), [feel, reduced]);

    // Read by the imperative passes, which are not React renders and so cannot
    // close over props.
    const opts = useRef<RevealOpts>({ feel, reduced });
    opts.current = { feel, reduced };

    const node = useRef<HTMLDivElement | null>(null);
    const leavingNode = useRef<HTMLDivElement | null>(null);
    const live = useRef<RevealHandle>(NOOP);
    /** The layout effect below also fires for the first render, which is not a navigation. */
    const firstPass = useRef(true);
    /** The first page of a session arrives; it does not transition in. */
    const coldMount = useRef(true);
    const settleTimer = useRef(0);

    // The first page of a session is not a navigation, so it does not move focus.
    // Owned here rather than inside `RouteFocus`, which is remounted per page and
    // so cannot tell its own first mount from the session's.
    const coldFocus = useRef(true);
    useEffect(() => {
        coldFocus.current = false;
    }, []);

    /**
     * Ambient CSS keyframes — the drifting orbs, the halo sweep, the dust — are
     * paused for the length of a transition. Six always-on animations competing
     * with a page reveal for the same frame is most of what "laggy" was.
     */
    const markAnimating = useCallback(() => {
        const root = document.documentElement;
        root.setAttribute('data-route-animating', '');
        window.clearTimeout(settleTimer.current);
        settleTimer.current = window.setTimeout(() => root.removeAttribute('data-route-animating'), SETTLE);
    }, []);

    // The exit pass. `mode="wait"` still has the outgoing page in the DOM here —
    // the incoming one is not mounted until the exit resolves — so `node.current`
    // is the page that is leaving.
    useLayoutEffect(() => {
        if (firstPass.current) {
            firstPass.current = false;
            return;
        }
        const leaving = node.current;
        markAnimating();
        // A third click while the first page is still leaving must not restart its
        // exit from full opacity.
        if (leaving && leaving === leavingNode.current) return;
        live.current.cancel();
        leavingNode.current = leaving;
        live.current = leaving ? playExit(leaving, opts.current) : NOOP;
    }, [locationKey, markAnimating]);

    useEffect(
        () => () => {
            live.current.cancel();
            window.clearTimeout(settleTimer.current);
            document.documentElement.removeAttribute('data-route-animating');
        },
        [],
    );

    /**
     * The enter pass, fired from the ref rather than an effect: refs are attached
     * during the commit, before the browser paints, so the incoming content is
     * never on screen unblurred for a frame first.
     */
    const attach = useCallback((el: HTMLDivElement | null) => {
        node.current = el;
        if (!el) return;
        leavingNode.current = null;
        live.current.cancel();
        const cold = coldMount.current;
        coldMount.current = false;
        // Promised to the compositor for the length of the transition, withdrawn in
        // `onAnimationComplete`. A plain style write: Motion owns a `willChange`
        // motion value and ignores writes to it, which is how a route container
        // ends up keeping a composited layer for the life of the page.
        if (!cold) el.style.willChange = opts.current.reduced ? 'opacity' : 'opacity, transform';
        live.current = playEnter(el, { ...opts.current, scrollOnly: cold });
    }, []);

    return (
        <AnimatePresence mode="wait" initial={false}>
            <motion.div
                key={locationKey}
                ref={attach}
                {...container}
                onAnimationComplete={() => {
                    if (node.current) node.current.style.willChange = '';
                }}
                className={className}
                style={{
                    // Anchor the scale near the headline rather than the middle of
                    // a long page, so the movement reads at the top where the eye is.
                    transformOrigin: '50% 18%',
                    // The floor stops the container collapsing in the frame between
                    // one page unmounting and the next mounting, which would drop
                    // the scrollbar and snap the footer up the screen. Measured, so
                    // a pinned page still ends up exactly viewport-high.
                    minHeight: 'calc(100svh - var(--header-h))',
                }}
            >
                <RouteFocus enabled={!coldFocus.current} />
                {children}
            </motion.div>
        </AnimatePresence>
    );
}

/**
 * Moves focus to the incoming page's heading.
 *
 * Mounted inside the keyed container, so it runs when the new page arrives and
 * not while the old one is leaving — and it is not gated on the animation
 * finishing, because a keyboard user should not have to wait 600ms to be
 * somewhere. Without this, focus stays on the link that was clicked, which by
 * then belongs to a page that no longer exists.
 */
function RouteFocus({ enabled }: { enabled: boolean }) {
    useEffect(() => {
        if (!enabled) return;
        const frame = requestAnimationFrame(() => {
            const target =
                document.querySelector<HTMLElement>('#main h1') ??
                document.querySelector<HTMLElement>('main h1') ??
                document.querySelector<HTMLElement>('#main') ??
                document.querySelector<HTMLElement>('main');
            if (!target) return;
            // Programmatic focus only: a heading must not become a tab stop.
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            // The scroll position is the incoming page's business, not focus's.
            target.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [enabled]);

    return null;
}
