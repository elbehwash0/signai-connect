import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';

export type ButtonVariant = 'primary' | 'outline' | 'subtle' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BASE =
    'inline-flex items-center justify-center gap-2 rounded-full font-medium ' +
    'transition-all duration-200 cursor-pointer select-none whitespace-nowrap ' +
    'disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none';

const VARIANTS: Record<ButtonVariant, string> = {
    /* Filled accent. `on-accent` rather than white so the dark theme, where the
       accent is light blue, gets dark text instead of unreadable white. */
    primary: 'bg-accent text-on-accent border border-accent hover:bg-accent-hover hover:border-accent-hover',
    /* The design's hero CTA: hairline accent outline that fills on hover. */
    outline: 'text-accent border border-accent/70 hover:bg-accent hover:text-on-accent hover:border-accent',
    subtle: 'bg-surface text-ink border border-line hover:bg-surface-hover hover:border-line-strong',
    ghost: 'text-ink-3 border border-transparent hover:text-ink hover:bg-surface',
    danger: 'bg-danger text-white border border-danger hover:opacity-90',
};

/* `md` is the default and clears the 44px minimum touch target. `sm` is for
   secondary actions inside dense rows (admin tables, list items) where a 44px
   control would set the row height; it keeps ≥8px separation from neighbours. */
const SIZES: Record<ButtonSize, string> = {
    sm: 'text-micro px-3.5 py-2 min-h-9',
    md: 'text-body-sm px-5 py-2.5 min-h-11',
    lg: 'text-nav-lg px-6 py-3 min-h-12',
};

export function buttonClass(
    variant: ButtonVariant = 'primary',
    size: ButtonSize = 'md',
    className = '',
) {
    return `${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`.trim();
}

/** The design's trailing arrow: nudges 2px on hover of the whole control. */
export function Arrow({ children = '→' }: { children?: ReactNode }) {
    return (
        <span
            aria-hidden="true"
            className="inline-block transition-transform duration-200 group-hover:translate-x-0.5"
        >
            {children}
        </span>
    );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** Append the hover-nudged arrow. */
    withArrow?: boolean;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
    { variant = 'primary', size = 'md', withArrow, className = '', children, type = 'button', ...rest },
    ref,
) {
    return (
        <button
            ref={ref}
            type={type}
            className={`group ${buttonClass(variant, size, className)}`}
            {...rest}
        >
            {children}
            {withArrow && <Arrow />}
        </button>
    );
});

export default Button;

interface ButtonLinkProps extends LinkProps {
    variant?: ButtonVariant;
    size?: ButtonSize;
    withArrow?: boolean;
}

/** Same shape as Button, but a real router link — so it is focusable, opens in a
 *  new tab on middle-click, and is announced as a link rather than a button. */
export function ButtonLink({
    variant = 'primary',
    size = 'md',
    withArrow,
    className = '',
    children,
    ...rest
}: ButtonLinkProps) {
    return (
        <Link className={`group ${buttonClass(variant, size, className)}`} {...rest}>
            {children}
            {withArrow && <Arrow />}
        </Link>
    );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    /** Required: an icon alone tells a screen reader nothing. */
    label: string;
    variant?: ButtonVariant;
}

/** Square 44×44 control for icon-only actions. */
export function IconButton({
    label,
    variant = 'ghost',
    className = '',
    children,
    type = 'button',
    ...rest
}: IconButtonProps) {
    return (
        <button
            type={type}
            aria-label={label}
            title={label}
            className={`${BASE} ${VARIANTS[variant]} w-11 h-11 shrink-0 ${className}`}
            {...rest}
        >
            {children}
        </button>
    );
}
