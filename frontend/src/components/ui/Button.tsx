import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, type LinkProps } from 'react-router-dom';
import { Check, Error as ErrorIcon, ProgressActivity } from './icons';
import { spring, useMotion } from '../../lib/motion';

export type ButtonVariant = 'primary' | 'outline' | 'subtle' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';
export type MultiState = 'idle' | 'loading' | 'success' | 'error';

/* The press is part of the affordance, not decoration: a control that moves
   under the pointer and gives way under the click reads as a physical thing.
   Only `transform`, `opacity`, `background` and `box-shadow` animate — nothing
   here can trigger a layout pass mid-interaction, so a row of these does not
   jitter its neighbours.

   `motion-reduce` drops the movement and keeps the colour change, so the states
   are still distinguishable for someone who asked for less motion. */
const BASE =
    'group inline-flex items-center justify-center gap-2 rounded-full font-medium ' +
    'transition-[transform,background-color,border-color,box-shadow,color,opacity] duration-200 ease-soft ' +
    'cursor-pointer select-none whitespace-nowrap ' +
    'hover:-translate-y-1 active:translate-y-0 active:scale-[0.97] ' +
    'motion-reduce:transform-none motion-reduce:transition-none ' +
    'disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none ' +
    'disabled:hover:translate-y-0 disabled:shadow-none';

const VARIANTS: Record<ButtonVariant, string> = {
    /* Filled accent. `on-accent` rather than white so the dark theme, where the
       accent is light blue, gets dark text instead of unreadable white. The
       gradient runs accent → accent-bright (#2563EB → #3B82F6 in light), which
       is a single hue at two brightnesses rather than a two-colour ramp — it
       reads as a lit surface, not as decoration. Hover swaps to the darker pair
       instead of brightening: white on #3B82F6 is 3.7:1, which would have failed
       AA for the label. The shadow is tinted with the accent so the lift looks
       like the button's own light rather than a grey drop shadow pasted under. */
    primary:
        'bg-gradient-to-b from-accent-bright to-accent text-on-accent border border-accent shadow-sm ' +
        'hover:from-accent hover:to-accent-hover hover:border-accent-hover ' +
        'hover:shadow-[0_6px_20px_-6px_rgb(var(--accent)/0.55)]',
    /* The design's hero CTA: hairline accent outline that fills on hover. */
    outline:
        'text-accent border border-accent/70 hover:bg-accent hover:text-on-accent hover:border-accent ' +
        'hover:shadow-[0_6px_20px_-6px_rgb(var(--accent)/0.45)]',
    subtle: 'bg-surface text-ink border border-line hover:bg-surface-hover hover:border-line-strong hover:shadow-sm',
    ghost: 'text-ink-3 border border-transparent hover:text-ink hover:bg-surface',
    danger: 'bg-danger text-white border border-danger shadow-sm hover:opacity-90 hover:shadow-[0_6px_20px_-6px_rgb(var(--danger)/0.5)]',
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

/** The design's trailing arrow: nudges the motion family's 4px hover-travel on
 *  hover of the whole control, decelerating on the shared motion curve. */
export function Arrow({ children = '→' }: { children?: ReactNode }) {
    return (
        <span
            aria-hidden="true"
            className="inline-block transition-transform duration-200 ease-soft group-hover:translate-x-1 motion-reduce:transform-none"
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
            className={buttonClass(variant, size, className)}
            {...rest}
        >
            {children}
            {withArrow && <Arrow />}
        </button>
    );
});

export default Button;

/**
 * The more expressive hover treatment for primary actions. The expanding dot
 * stays behind the label, so the control remains one stable accessible name
 * while the surface visibly responds to the pointer. It remains a native
 * button so it can be used for form submits and keyboard activation.
 */
export function InteractiveHoverButton({
    variant = 'primary',
    size = 'md',
    withArrow = true,
    className = '',
    children,
    type = 'button',
    ...rest
}: ButtonProps) {
    return (
        <button
            type={type}
            className={buttonClass(variant, size, `relative overflow-hidden ${className}`)}
            {...rest}
        >
            <span
                aria-hidden="true"
                className="pointer-events-none absolute left-4 top-1/2 size-2 -translate-y-1/2 scale-100 rounded-full bg-current opacity-25 transition-transform duration-200 ease-soft group-hover:scale-[14] motion-reduce:transition-none motion-reduce:scale-100"
            />
            <span className="relative z-10 inline-flex items-center gap-2 transition-transform duration-200 ease-soft group-hover:translate-x-1 motion-reduce:transform-none">
                {children}
                {withArrow && <Arrow />}
            </span>
        </button>
    );
}

/**
 * A request-backed button whose label is always the request's real state.
 * Callers own the async state; this component only makes each resolved state
 * legible and interruptible without changing the control's accessible name.
 */
export function MultiStateButton({
    state,
    children,
    loadingLabel = 'Working…',
    successLabel = 'Done',
    errorLabel = 'Try again',
    disabled,
    className = '',
    type = 'button',
    ...rest
}: Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'onAnimationStart' | 'onAnimationEnd' | 'onDrag' | 'onDragEnd' | 'onDragStart'
> & {
    state: MultiState;
    loadingLabel?: ReactNode;
    successLabel?: ReactNode;
    errorLabel?: ReactNode;
}) {
    const m = useMotion();
    const label = state === 'loading'
        ? loadingLabel
        : state === 'success'
          ? successLabel
          : state === 'error'
            ? errorLabel
            : children;
    const Icon = state === 'loading' ? ProgressActivity : state === 'success' ? Check : state === 'error' ? ErrorIcon : null;

    return (
        <motion.button
            layout
            type={type}
            disabled={disabled || state === 'loading'}
            aria-busy={state === 'loading'}
            className={buttonClass('primary', 'md', className)}
            {...rest}
        >
            <AnimatePresence initial={false} mode="wait">
                <motion.span
                    key={state}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={m.reduced ? { duration: 0.12 } : spring('snap')}
                    className="inline-flex items-center gap-2"
                    aria-live="polite"
                >
                    {Icon && (
                        <Icon
                            aria-hidden="true"
                            className={`size-4 ${state === 'loading' ? 'animate-spin motion-reduce:animate-none' : ''}`}
                        />
                    )}
                    {label}
                </motion.span>
            </AnimatePresence>
        </motion.button>
    );
}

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
        <Link className={buttonClass(variant, size, className)} {...rest}>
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
