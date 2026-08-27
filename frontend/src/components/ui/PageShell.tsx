import { type ReactNode } from 'react';
import SiteFooter from './SiteFooter';
import SplitHeadline from './SplitHeadline';

interface PageShellProps {
    children: ReactNode;
    /** Hide the footer on full-height app screens (camera view, player). */
    footer?: boolean;
    /** Constrain and pad the main column. Off for pages that manage their own. */
    contained?: boolean;
    /**
     * Pin the page to the viewport so `<main>` scrolls internally instead of the
     * document. For app views with their own scrolling regions — the translator's
     * history list, the camera transcript — where a document-level scrollbar
     * would drag the whole layout, canvas and all.
     */
    fullHeight?: boolean;
    className?: string;
}

/* A `background` prop was here, taking a decorative full-viewport layer and
   portalling it into `#page-backdrop`. It is gone, and the aurora is mounted
   once by `App`.

   The portal was right about *where* the layer belongs — outside the animated
   route container, which animates `transform` and so becomes a containing block
   that clips a `position: fixed` child to its own box. It was wrong about *when*.
   Fifteen pages passed the identical element, so the prop carried no information,
   and every navigation unmounted the previous page's copy: Aurora's cleanup calls
   `WEBGL_lose_context().loseContext()`, and the next page's copy compiled the
   simplex-noise fragment shader again, synchronously, inside the frame the reader
   was waiting on. That is the "motion background takes so much time to appear".
   One context per session cannot do that. It also removes the `useLayoutEffect` +
   `setHost` pair that used to force a second render of every page on mount. */

/**
 * Main + background + footer, sized to fill the route container.
 *
 * Each page used to declare its own nav and footer — 18 `<nav>` elements and 8
 * `<footer>`s for 17 pages. A page body is now only its own content.
 *
 * The header is deliberately *not* here. `App.tsx` renders one `SiteHeader`
 * above the animated route container, so it survives navigation: a header that
 * unmounts on every route change resets `layoutId`, which is why the nav
 * indicator used to appear in place instead of travelling. The footer stays
 * inside — it belongs to the page and should leave with it.
 *
 * Sizing. A normal page is pure flex and knows nothing about the header: the app
 * shell is `min-h-screen flex flex-col`, the route container is `flex-1
 * flex-col`, and this fills it and grows with its content.
 *
 * A `fullHeight` page needs one measured number, and this is why. `min-h-screen`
 * is a *minimum*, so every `flex-1` below it resolves against an indefinite
 * height — which means a child's `overflow-y-auto` has no height to scroll
 * inside and reports its full content height instead. The chain then inflates
 * from the bottom up: the dictionary's word list is 11,700px tall, so the aside
 * became 11,700px tall, and so did the row, `<main>`, this shell, and the route
 * container — a page pinned to the viewport rendering as a 12,000px document
 * with a stretched canvas in it. `min-h-0` cannot fix that; it only permits
 * shrinking, and there is nothing definite to shrink *to*.
 *
 * So the pinned pages take their height from the one number that is actually
 * known: `100svh` minus the measured `--header-h` (a ResizeObserver in
 * `SiteHeader` publishes it, and it is declared `0px` in `:root`, so this is
 * never NaN before the first measurement). That is one definite height at the
 * top of the chain; everything under it stays plain flex, and the inner lists
 * scroll because they finally have a box to scroll in.
 *
 * `data-reveal-root` is where the route reveal starts walking. Everything below
 * it is discovered from the DOM, so a page gets its entrance without wrapping
 * anything by hand.
 */
export default function PageShell({
    children,
    footer = true,
    contained = true,
    fullHeight = false,
    className = '',
}: PageShellProps) {
    return (
        <div
            data-reveal-root=""
            className={[
                'relative flex flex-col text-ink',
                // A definite height, only on the pinned pages — see the note
                // above. It *replaces* `flex-1` rather than joining it: in a
                // column flex container the main size comes from `flex-basis`,
                // and `flex-1` is `flex: 1 1 0%`, so a `height` on the same
                // element is never consulted. On a normal page `flex-1` is what
                // makes the shell fill the route container and push the footer
                // to the bottom.
                fullHeight
                    ? 'h-[calc(100svh_-_var(--header-h))] min-h-0 overflow-hidden'
                    : 'flex-1',
            ].filter(Boolean).join(' ')}
        >
            <main
                id="main"
                /* The skip link's target. `tabIndex={-1}` is what makes it work:
                   without it, activating `href="#main"` scrolls but leaves focus on
                   the link in browsers that do not set a sequential-focus starting
                   point, so the next Tab goes back into the header. `outline-none`
                   because a `tabindex="-1"` element also takes focus when a
                   pointer presses non-interactive text inside it, which would draw
                   a ring around the whole page on an ordinary click. Nothing is
                   lost: `<main>` is not a UI control, so no focus indicator is
                   owed for it, and the reader's evidence that the skip worked is
                   that the next Tab lands on the first control in the page. */
                tabIndex={-1}
                className={[
                    'flex-1 outline-none',
                    // min-h-0 lets a flex child shrink below its content, which is
                    // what allows an inner list to scroll instead of pushing the
                    // page taller than the viewport.
                    fullHeight ? 'min-h-0' : '',
                    contained ? 'w-full mx-auto max-w-container-max px-6 sm:px-12 lg:px-20 py-10 sm:py-14' : '',
                    className,
                ].filter(Boolean).join(' ')}
            >
                {children}
            </main>
            {footer && <SiteFooter />}
        </div>
    );
}

/**
 * Standard page title block, so every page's heading sits the same way.
 *
 * The heading is pre-split into words by `SplitHeadline` so the reveal can hand
 * each one its own turn; the split is done in React rather than by the animation
 * engine, because the DOM inside a heading belongs to React and a second writer
 * would fight it. The action slot is marked `plain`: it holds live controls — a
 * tab switcher with its own travelling indicator, a search field with a results
 * popover — and a filter on their container re-anchors anything positioned
 * inside it.
 */
export function PageHeading({
    title,
    subtitle,
    action,
}: {
    title: ReactNode;
    subtitle?: ReactNode;
    action?: ReactNode;
}) {
    return (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
                <SplitHeadline className="text-hero sm:text-hero-lg font-semibold text-ink tracking-tight">
                    {title}
                </SplitHeadline>
                {subtitle && <p className="mt-2 text-body-sm text-ink-3 max-w-2xl">{subtitle}</p>}
            </div>
            {action && (
                <div data-reveal="plain" className="shrink-0">
                    {action}
                </div>
            )}
        </div>
    );
}
