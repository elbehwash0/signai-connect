import type { ReactNode } from 'react';
import SiteHeader from './SiteHeader';
import SiteFooter from './SiteFooter';
import { TextAnimate } from './TextAnimate';

interface PageShellProps {
    children: ReactNode;
    /** Drop the pill fills so a background video shows through (landing page). */
    transparentHeader?: boolean;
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
     * aurora). It is fixed, at z-0, and takes no pointer events; `<main>` is
     * lifted above it. Purely visual — nothing interactive belongs in here.
     */
    background?: ReactNode;
    className?: string;
}

/**
 * Header + main + footer.
 *
 * Each page used to declare its own nav and footer — 18 `<nav>` elements and 8
 * `<footer>`s for 17 pages. A page body is now only its own content.
 */
export default function PageShell({
    children,
    transparentHeader = false,
    footer = true,
    contained = true,
    fullHeight = false,
    background,
    className = '',
}: PageShellProps) {
    return (
        <div
            className={[
                'relative flex flex-col bg-page text-ink',
                fullHeight ? 'h-screen overflow-hidden' : 'min-h-screen',
            ].join(' ')}
        >
            <SiteHeader transparent={transparentHeader} />
            {/* ── Background layer ───────────────────────────────────────────
                Ordered explicitly rather than with a negative z-index. This div
                is a positioned child of a container that paints an opaque
                `bg-page`, and a negative z-index would put it behind that
                background — invisible. At z-0 it paints above the page colour,
                and `<main>` is lifted to z-10 so every piece of content stays
                over it. The header is already `relative z-40`.

                `pointer-events-none` is the contract: a click, a drag-select and
                a scroll all have to pass through to the page. */}
            {background && (
                <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0">
                    {background}
                </div>
            )}
            <main
                id="main"
                className={[
                    'flex-1',
                    background ? 'relative z-10' : '',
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

/** Standard page title block, so every page's heading sits the same way. */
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
                <h1 className="text-hero sm:text-hero-lg font-semibold text-ink tracking-tight">
                    {typeof title === 'string' ? (
                        <TextAnimate by="word" animation="slideUp" startOnView={false}>
                            {title}
                        </TextAnimate>
                    ) : title}
                </h1>
                {subtitle && <p className="mt-2 text-body-sm text-ink-3 max-w-2xl">{subtitle}</p>}
            </div>
            {action && <div className="shrink-0">{action}</div>}
        </div>
    );
}
