/**
 * A fixed-duration scroll to a section.
 *
 * `scrollIntoView({ behavior: 'smooth' })` — which is what the landing bar's
 * links used — has one property that made "switching to About / How it works
 * takes so much more time" true: in Chrome the duration is derived from the
 * distance. A link to the section directly below the fold settles in about
 * 300ms; the same link pressed from the bottom of a long landing page animates
 * for well over a second, and there is no argument you can pass to change that.
 * From the reader's side that is not a scroll with a duration, it is a nav item
 * that responds slowly.
 *
 * So the distance is taken out of it. One duration for any distance the page can
 * produce, eased in and out, driven from `requestAnimationFrame`.
 *
 * Two details that are not optional:
 *  - every step writes with `behavior: 'instant'`, because `html` carries
 *    `scroll-behavior: smooth` and a plain `scrollTo` would inherit it — the
 *    browser would then animate towards each of our own frames and the result
 *    creeps;
 *  - the landing offset is read from `--header-h` rather than assumed, so the
 *    heading does not land underneath the sticky header. That is the same sum
 *    `scroll-padding-top` performs in `index.css`, which a manual scroll does
 *    not get for free.
 */

/** One duration for any distance — the whole point. Trimmed for short hops. */
const DURATION = 520;
const MIN_DURATION = 180;
/** Below this distance the fixed duration reads as sluggish rather than smooth. */
const SHORT = 400;

/**
 * The arrival glide, for a section reached across a route change.
 *
 * Shorter than the enter animation it runs inside (616ms), so the page is still
 * resolving when the scroll settles and the two read as one arrival rather than
 * as a transition followed by a scroll. That sequencing is the entire reason this
 * exists: landing dead on the section was correct and fast, and it still looked
 * wrong, because "open the landing page and scroll to the section" describes
 * three things happening and the reader was shown two.
 */
const APPROACH_MS = 420;

/** Mirrors `scroll-padding-top: calc(var(--header-h) + 1.5rem)` in index.css. */
const GUTTER = 24;

/** Ease in-out cubic: no lurch at either end of a long travel. */
const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const headerOffset = (): number => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--header-h');
    return (Number.parseFloat(raw) || 0) + GUTTER;
};

let frame = 0;

/** Interrupt a scroll in flight — a second link pressed mid-travel wins. */
export function cancelScroll(): void {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
}

/* Every step writes with `behavior: 'instant'`, because `html` carries
   `scroll-behavior: smooth` and a plain `scrollTo` would inherit it — the browser
   would then animate towards each of our own frames and the result creeps. */
function glide(from: number, to: number, ms: number): void {
    const delta = to - from;
    const start = performance.now();
    const step = (now: number): void => {
        const t = Math.min(1, (now - start) / ms);
        window.scrollTo({ top: from + delta * ease(t), behavior: 'instant' });
        frame = t < 1 ? requestAnimationFrame(step) : 0;
    };
    frame = requestAnimationFrame(step);
}

export interface ScrollOpts {
    /** Reduced motion: land immediately. Movement is the thing being asked about. */
    reduced?: boolean;
    /**
     * Where to look for the id. The document, unless given.
     *
     * `RouteTransition` passes the container it has just mounted, and needs to:
     * for the length of a transition the page being left is still in the document,
     * pinned above the one arriving, and `getElementById` returns the first match
     * in document order — which is the ghost's. Scoping the lookup is what keeps a
     * hash navigation measuring the section on the page the reader is about to see.
     */
    within?: ParentNode | null;
    /**
     * Open this many pixels short of the target and close the gap, instead of
     * scrolling the whole way from wherever the reader was.
     *
     * For a section reached across a route change. The full travel is not
     * available to animate — the page being scrolled has not arrived yet, and the
     * distance from the old page's offset is meaningless — but landing flat on the
     * section drops the last third of what the reader asked for. So the first
     * painted frame of the new page is a short way above the heading and the rest
     * is a real scroll, run inside the enter animation where it costs no time.
     *
     * Ignored under `reduced`, and clamped: a section near the top of the document
     * simply gets whatever room there is.
     */
    approach?: number;
}

/**
 * Scroll a section's top to just under the header. Returns false if there is no
 * such element, so a caller can fall back to letting the browser handle the
 * fragment rather than swallowing the click.
 */
export function scrollToId(id: string, { reduced = false, within, approach = 0 }: ScrollOpts = {}): boolean {
    const el = within
        ? within.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
        : document.getElementById(id);
    if (!el) return false;

    const max = document.documentElement.scrollHeight - window.innerHeight;
    const from = window.scrollY;
    // Clamped, because the target is what we animate towards: an unreachable
    // one (a last section shorter than the viewport) would otherwise leave the
    // easing unfinished and the last frames doing nothing.
    const to = Math.max(0, Math.min(max, from + el.getBoundingClientRect().top - headerOffset()));

    cancelScroll();

    if (reduced) {
        window.scrollTo({ top: to, behavior: 'instant' });
        return true;
    }

    /* The approach form. The instant write has to happen here, synchronously,
       because the caller is pre-paint: this is what the first frame of the new
       page shows, and deferring it to the glide's first `requestAnimationFrame`
       would paint one frame at the old page's offset first. */
    if (approach > 0) {
        const open = Math.max(0, Math.min(max, to - approach));
        window.scrollTo({ top: open, behavior: 'instant' });
        if (to - open >= 2) glide(open, to, APPROACH_MS);
        return true;
    }

    const delta = to - from;
    if (Math.abs(delta) < 2) {
        window.scrollTo({ top: to, behavior: 'instant' });
        return true;
    }

    glide(from, to, Math.abs(delta) < SHORT ? Math.max(MIN_DURATION, (Math.abs(delta) / SHORT) * DURATION) : DURATION);
    return true;
}
