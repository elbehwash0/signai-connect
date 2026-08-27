import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { routeContainerFor, routeTimings, type RouteFeel } from '../../lib/motion';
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
 *  - it costs no React state, so nothing re-renders mid-transition.
 *
 * ── Why the two pages overlap ──
 *
 * This used to be `AnimatePresence mode="wait"`: the outgoing page finished
 * leaving, *then* the incoming one was mounted. That is the tidy reading of a
 * cut-and-arrive, and it produced the defect this file was rewritten for — "an
 * empty page appears for milliseconds, and those ms differ from page to page,
 * some take less (team, contact) some take more (the dashboard)".
 *
 * Both halves of that sentence are one mechanism. With `wait`, React does not
 * even begin building the next page until the exit resolves, so the first frame
 * after it is the browser mounting a whole new tree — render, layout effects,
 * WebGL init, first layout, first paint. Until that finishes the last painted
 * frame is still on screen, and the last painted frame is the outgoing page at
 * zero opacity: an empty page. Its length is the incoming page's mount cost,
 * which is why `/team` was quick and `/dashboard` was not.
 *
 * So the mount is moved to the front. Both containers are in the tree at once:
 * the new page mounts on the *first* frame of the transition, while the old one
 * is still fully visible, and its cost is paid behind something the reader can
 * see. Nothing about the picture changes — the container's entrance carries the
 * exit and the beat as a `delay` (see `routeContainerFor`), and the content lead
 * carries the same offset — but the gap is now a fixed 400ms of the old page
 * fading rather than 400ms plus however heavy the next page happens to be.
 */

const NOOP: RevealHandle = { cancel() {} };

/**
 * Ceiling on how long the ambient CSS animations may stay paused, whatever the
 * arithmetic says. They are normally released on the frame the container's
 * entrance ends; this is the value that guarantees a bug in that sum can never
 * leave the orbs and the aurora frozen for the rest of the session.
 */
const SETTLE = 1600;

/** Grace after a ghost's exit should have ended before it is force-hidden. */
const GHOST_SLACK = 240;

/**
 * Hoisted, and load-bearing rather than tidy.
 *
 * Every prop on the container below has to keep the same identity across
 * renders. `AnimatePresence` re-renders an exiting child from the element it
 * stored, and Motion reads a new `animate`/`style`/callback object as a changed
 * target: it restarts the animation the child is in the middle of, and the exit
 * that was already running never resolves. An inline `style={{…}}` or an
 * `onAnimationComplete={() => …}` is a fresh object on every render of `App`,
 * and `App` re-renders on every navigation. So the style is a module constant
 * and the end-of-transition work is a timer instead of a callback.
 */
const CONTAINER_STYLE = {
    // Anchor the scale near the headline rather than the middle of a long page,
    // so the movement reads at the top where the eye is.
    transformOrigin: '50% 18%',
    // The floor is what makes a short page still fill the viewport, so the
    // footer sits at the bottom of the screen rather than half-way up it.
    minHeight: 'calc(100svh - var(--header-h))',
};

/**
 * Take the outgoing page out of the layout, without moving it on screen.
 *
 * Two containers in normal flow would stack: the incoming page would be pushed
 * below the outgoing one, the document would be the height of both, and the
 * scrollbar would jump twice per navigation. Fixing it at its measured rect
 * costs one forced layout per navigation and buys three things at once — the
 * incoming page is the only thing in flow, so it lays out exactly where it will
 * live; the document's height and scrollbar are the new page's from the first
 * frame; and the scroll reset that follows cannot move the outgoing page,
 * because a fixed element does not scroll. That last one is why this is `fixed`
 * and not `absolute`.
 *
 * `inert` rather than a `pointer-events` rule alone: this is a picture of a page
 * that no longer exists, so it must not be clickable, must not be reachable by
 * Tab, and must not be read out. `inert` also blurs whatever inside it had
 * focus, which is correct — focus is about to move to the new page's heading.
 */
function pin(el: HTMLElement): void {
    const r = el.getBoundingClientRect();
    el.style.position = 'fixed';
    el.style.top = `${Math.round(r.top)}px`;
    el.style.left = `${Math.round(r.left)}px`;
    el.style.width = `${Math.round(r.width)}px`;
    el.style.height = `${Math.round(r.height)}px`;
    // Above the incoming container's z-10 and below the header's z-40: the page
    // that is leaving covers the one arriving, and the header covers both.
    el.style.zIndex = '20';
    el.style.pointerEvents = 'none';
    el.setAttribute('inert', '');
    el.setAttribute('aria-hidden', 'true');
}

export interface RouteTransitionProps {
    /** `location.pathname` — one transition per path, not per search or hash. */
    locationKey: string;
    /** The speed dial. `cinematic` on every route today; see `RouteFeel`. */
    feel?: RouteFeel;
    className?: string;
    children: ReactNode;
}

export default function RouteTransition({
    locationKey,
    feel = 'cinematic',
    className = 'flex flex-1 flex-col',
    children,
}: RouteTransitionProps) {
    const reduced = useReducedMotionSafe();
    // Memoised because a fresh object here restarts the exiting page's animation
    // and its exit never resolves — see `CONTAINER_STYLE` above.
    const container = useMemo(() => routeContainerFor({ feel, reduced }), [feel, reduced]);
    const timings = useMemo(() => routeTimings({ feel, reduced }), [feel, reduced]);

    /* Mirrors of the two values above, for the imperative half. `attach` runs
       during a commit rather than in a render, so it cannot close over props
       without being rebuilt every time they change — and rebuilding it is
       exactly what makes React detach and re-attach the ref, which would run a
       whole transition again on an unrelated re-render. */
    const opts = useRef<RevealOpts>({ feel, reduced });
    opts.current = { feel, reduced };
    const ms = useRef(timings);
    ms.current = timings;

    /** The container holding the page that is arriving, or has arrived. */
    const node = useRef<HTMLDivElement | null>(null);
    /** The running content reveal, cancelled when a newer page takes over. */
    const live = useRef<RevealHandle>(NOOP);
    /** The first page of a session arrives; it does not transition in. */
    const coldMount = useRef(true);
    const settleTimer = useRef(0);
    const beatTimer = useRef(0);
    const enterTimer = useRef(0);
    const focusFrame = useRef(0);

    /**
     * Stand the ambient animations down for the length of the transition — the
     * drifting orbs, the halo sweep, the card dust (CSS, via
     * `html[data-route-animating]` in `index.css`) and the aurora's own frame
     * loop (JS, via the attribute check in `Aurora.jsx`). Several always-on
     * animations competing with a page reveal for one frame budget is most of
     * what "laggy" was.
     *
     * Released on the frame the container's entrance ends. That is the change
     * that matters here: the release used to be the `SETTLE` ceiling and nothing
     * else, so every navigation froze the background for 1600ms — nearly six
     * tenths of a second past the end of the transition, which is precisely the
     * "motion background takes so much time to appear" that was reported. It is
     * still the ceiling, so a bad sum can only ever release early, never never.
     */
    const markAnimating = useCallback((total: number) => {
        const root = document.documentElement;
        root.setAttribute('data-route-animating', '');
        window.clearTimeout(settleTimer.current);
        settleTimer.current = window.setTimeout(
            () => root.removeAttribute('data-route-animating'),
            Math.min(total, SETTLE),
        );
    }, []);

    /**
     * Move focus to the incoming page's heading.
     *
     * Scoped to the container that just mounted, which is why this is here and
     * not in a component rendered inside the page: for the length of a
     * transition there are two pages in the DOM and therefore two `#main`s, and
     * a document-wide query would find the one that is leaving.
     *
     * Deliberately not gated on the animation finishing — a keyboard user should
     * not wait 1016ms to be given a position. Without this, focus stays on the
     * link that was clicked, which by then belongs to a page that no longer
     * exists, and the next Tab starts from the top of the document.
     *
     * Tried synchronously first, and only deferred to a frame if there was
     * nothing to focus. React commits a subtree's DOM and then attaches refs
     * bottom-up, so by the time this runs the whole incoming page — `<main>`,
     * heading and all — is already in the document: the frame the old version
     * always waited for was not buying anything, and a page whose `<main>` really
     * does arrive in an effect still gets the retry.
     */
    const moveFocus = useCallback((el: HTMLElement) => {
        const land = () => {
            const target =
                el.querySelector<HTMLElement>('#main h1') ??
                el.querySelector<HTMLElement>('main h1') ??
                el.querySelector<HTMLElement>('#main') ??
                el.querySelector<HTMLElement>('main');
            if (!target) return false;
            // Programmatic focus only — a heading must not become a tab stop.
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            // Where the page is scrolled to is the reveal's business, not focus's.
            target.focus({ preventScroll: true });
            return true;
        };
        cancelAnimationFrame(focusFrame.current);
        if (land()) return;
        focusFrame.current = requestAnimationFrame(() => {
            land();
        });
    }, []);

    /**
     * A navigation, in full, fired from the ref rather than from an effect.
     *
     * Refs are attached during the commit — before the browser paints, and
     * before any layout effect inside the new page runs. Two things depend on
     * that. The incoming content is never on screen unblurred for a frame first
     * (an effect would have to undo a painted frame), and the document is already
     * scrolled to the top when the walk below measures which blocks are above the
     * fold.
     */
    const attach = useCallback(
        (el: HTMLDivElement | null) => {
            // The only `null` here is an outgoing container detaching, which
            // happens when its exit resolves — long after the incoming one
            // attached and took `node` over. Reacting to it would tear down the
            // page that is currently on screen.
            if (!el) return;

            const leaving = node.current;
            node.current = el;
            const cold = coldMount.current;
            coldMount.current = false;
            const { exit, hold, enter } = ms.current;

            if (leaving && leaving !== el) {
                pin(leaving);
                markAnimating(exit + hold + enter);
                // Not cancelled if a third page arrives mid-flight: a page that
                // is already leaving should carry on leaving. Its animations are
                // done in `exit` ms and its node is unmounted after that.
                playExit(leaving, opts.current);
                // Insurance, not the mechanism. `AnimatePresence` unmounts this
                // node when the container's exit resolves; if a re-render ever
                // restarted that animation instead, this keeps a full-viewport
                // ghost from sitting over the new page. Writing to a node that
                // has already been removed is a no-op, so it is never cleared.
                window.setTimeout(() => {
                    leaving.style.visibility = 'hidden';
                }, exit + GHOST_SLACK);
            }

            /* The scroll reset. It has to run before `playEnter` measures the
               fold — a walk taken at the old page's offset classifies most of the
               new page as below it and defers half the page to a scroll that
               never comes — and it has to run after `pin`, which is what stops it
               dragging the outgoing page up the document under the reader. A hash
               is left alone; the target page scrolls to its own anchor. */
            if (!window.location.hash) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

            /* Required, not tidiness: `cancel()` disconnects the outgoing
               reveal's IntersectionObserver and its failsafe timer, and clears
               the inline `opacity: 0` it left on blocks it had deferred. Without
               it, a page navigated away from before it finished revealing keeps an
               observer alive for the session. */
            live.current.cancel();
            window.clearTimeout(beatTimer.current);
            window.clearTimeout(enterTimer.current);

            if (!cold) {
                /* Promised to the compositor for the length of the transition and
                   withdrawn at the end of it, in JS rather than in CSS. A class
                   would leave the layer for the life of the page, and Motion owns
                   a `willChange` motion value of its own — so this is written as
                   a plain style and cleared the same way. */
                el.style.willChange = opts.current.reduced ? 'opacity' : 'opacity, transform';
                /* The new page is mounted, laid out and invisible for the exit
                   and the beat. A click in that window must not land on a control
                   the reader cannot see, and the outgoing page is `inert`, so for
                   those 400ms nothing under the header is clickable — which is
                   the honest state of a page that is mid-change. */
                el.style.pointerEvents = 'none';
                beatTimer.current = window.setTimeout(() => {
                    el.style.pointerEvents = '';
                }, exit + hold);
                enterTimer.current = window.setTimeout(() => {
                    el.style.willChange = '';
                }, exit + hold + enter);
                moveFocus(el);
            }

            /* `offset` holds the content reveal back by exactly the outgoing
               page's exit, which is what keeps the picture identical to the
               version that waited for it: the page mounts 400ms earlier than it
               used to and still arrives on the frame it always did. On a cold
               load there is nothing to wait for and nothing to reveal — only the
               scroll observer is armed. */
            live.current = playEnter(el, {
                ...opts.current,
                scrollOnly: cold,
                offset: cold ? 0 : exit,
            });
        },
        [markAnimating, moveFocus],
    );

    /** Nothing may outlive the unmount: timers, a frame, an observer, the flag. */
    useEffect(
        () => () => {
            live.current.cancel();
            cancelAnimationFrame(focusFrame.current);
            window.clearTimeout(settleTimer.current);
            window.clearTimeout(beatTimer.current);
            window.clearTimeout(enterTimer.current);
            document.documentElement.removeAttribute('data-route-animating');
        },
        [],
    );

    return (
        /* No `mode`: the default keeps an exiting child mounted alongside the one
           that replaced it, which is the entire point of this file — see the note
           at the top. `initial={false}` keeps the app's first paint still; a page
           that blurs in on a cold load reads as a slow site rather than a
           considered one, and the scroll reveal is armed on it either way. */
        <AnimatePresence initial={false}>
            <motion.div
                key={locationKey}
                ref={attach}
                {...container}
                className={className}
                style={CONTAINER_STYLE}
            >
                {children}
            </motion.div>
        </AnimatePresence>
    );
}
