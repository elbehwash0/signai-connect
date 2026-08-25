import type { HTMLAttributes, ReactNode } from 'react';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
    children: ReactNode;
    /** Lift slightly on hover. Only for cards that are themselves clickable. */
    interactive?: boolean;
    /** Frosted instead of solid, for cards sitting over the hero video. */
    glass?: boolean;
    padding?: 'none' | 'sm' | 'md' | 'lg';
}

const PADDING = {
    none: '',
    sm: 'p-4',
    md: 'p-5 sm:p-6',
    lg: 'p-6 sm:p-8',
};

export default function Card({
    children,
    interactive = false,
    glass = false,
    padding = 'md',
    className = '',
    ...rest
}: CardProps) {
    return (
        <div
            className={[
                'rounded-2xl border transition-all duration-200',
                glass ? 'glass-elevated' : 'bg-card border-line',
                PADDING[padding],
                interactive ? 'cursor-pointer hover:border-line-strong hover:shadow-md' : '',
                className,
            ].filter(Boolean).join(' ')}
            {...rest}
        >
            {children}
        </div>
    );
}

/** Card heading + optional supporting line, so the pair is spaced the same way
 *  on every card instead of each page inventing its own gap. */
export function CardHeader({
    title,
    subtitle,
    action,
}: {
    title: ReactNode;
    subtitle?: ReactNode;
    action?: ReactNode;
}) {
    return (
        <div className="flex items-start justify-between gap-4 mb-4">
            <div className="min-w-0">
                <h2 className="text-nav-lg font-semibold text-ink tracking-tight">{title}</h2>
                {subtitle && <p className="text-body-sm text-ink-3 mt-1">{subtitle}</p>}
            </div>
            {action && <div className="shrink-0">{action}</div>}
        </div>
    );
}
