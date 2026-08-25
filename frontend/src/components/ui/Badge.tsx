import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Arrow } from './Button';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger';

/* Every tone pairs a deep foreground with a low-alpha wash of the same hue, so
   the text keeps its contrast in both themes without a second colour table. */
const TONES: Record<BadgeTone, string> = {
    neutral: 'bg-surface text-ink-2 border-line',
    accent: 'bg-accent/10 text-accent border-accent/25',
    success: 'bg-success/10 text-success border-success/25',
    warn: 'bg-warn/10 text-warn border-warn/25',
    danger: 'bg-danger/10 text-danger border-danger/25',
};

export default function Badge({
    children,
    tone = 'neutral',
    className = '',
}: {
    children: ReactNode;
    tone?: BadgeTone;
    className?: string;
}) {
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-micro font-medium whitespace-nowrap ${TONES[tone]} ${className}`}
        >
            {children}
        </span>
    );
}

/**
 * The design's small accent link above a headline ("Now supports 2,001 words →").
 *
 * A link rather than styled text, because the arrow promises it goes somewhere.
 */
export function BadgeLink({
    to,
    children,
    className = '',
}: {
    to: string;
    children: ReactNode;
    className?: string;
}) {
    return (
        <Link
            to={to}
            className={`group inline-flex items-center gap-1.5 text-micro font-medium text-accent hover:text-accent-hover transition-colors duration-200 ${className}`}
        >
            {children}
            <Arrow />
        </Link>
    );
}

/**
 * Live indicator. The label is text, not just a colour — a green dot on its own
 * does not say "connected" to anyone who cannot see it.
 */
export function StatusDot({ active, label }: { active: boolean; label: string }) {
    return (
        <span className="inline-flex items-center gap-2 text-micro font-medium text-ink-3">
            <span className={`status-dot ${active ? 'active' : ''}`} aria-hidden="true" />
            <span>{label}</span>
        </span>
    );
}
