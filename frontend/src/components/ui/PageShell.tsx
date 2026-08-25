import type { ReactNode } from 'react';
import SiteHeader from './SiteHeader';
import SiteFooter from './SiteFooter';

interface PageShellProps {
    children: ReactNode;
    /** Drop the pill fills so a background video shows through (landing page). */
    transparentHeader?: boolean;
    /** Hide the footer on full-height app screens (camera view, player). */
    footer?: boolean;
    /** Constrain and pad the main column. Off for pages that manage their own. */
    contained?: boolean;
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
    className = '',
}: PageShellProps) {
    return (
        <div className="relative min-h-screen flex flex-col bg-page text-ink">
            <SiteHeader transparent={transparentHeader} />
            <main
                id="main"
                className={[
                    'flex-1',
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
                    {title}
                </h1>
                {subtitle && <p className="mt-2 text-body-sm text-ink-3 max-w-2xl">{subtitle}</p>}
            </div>
            {action && <div className="shrink-0">{action}</div>}
        </div>
    );
}
