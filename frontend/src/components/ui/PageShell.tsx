import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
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
    /**
     * A decorative full-viewport layer painted behind the page (the dashboard's
     * aurora). Purely visual — nothing interactive belongs in here.
     *
     * It is rendered into `#page-backdrop`, an app-level element *outside* the
     * animated route container, and not into the page's own tree. It has to be:
     * the layer is `position: fixed`, and the route container animates
     * `transform`, which makes it a containing block — so a backdrop inside it is
     * clipped to the container's box for the length of every transition. That is
     * exactly the flat band that used to appear behind the header on arrival and
     * fill in afterwards.
     */
    background?: ReactNode;
    className?: string;
}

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
    background,
    className = '',
}: PageShellProps) {
    // Resolved in a layout effect rather than at render: the host is rendered by
    // `App`, so on this component's first render it is not in the document yet.
    // A layout effect plus one synchronous re-render still lands before paint.
    const [host, setHost] = useState<HTMLElement | null>(null);
    useLayoutEffect(() => {
        setHost(document.getElementById('page-backdrop'));
    }, []);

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
            {background && host && createPortal(background, host)}
            <main
                id="main"
                className={[
                    'flex-1',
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
