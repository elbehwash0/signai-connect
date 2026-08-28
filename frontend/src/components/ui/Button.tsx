import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, type LinkProps } from 'react-router-dom';
import { ArrowForward, Check, Error as ErrorIcon, ProgressActivity } from './icons';
import { spring, useMotion } from '../../lib/motion';

/**
 * `sweep` is the animated sibling of `outline`: the same hairline accent
 * outline at rest, but the fill arrives as a dot at the inline start growing
 * into the whole control, and the label is replaced by the same words in
 * `on-accent` riding in on the flood.
 *
 * Its four moving parts live in `index.css` (`.btn-sweep*`) rather than in
 * Tailwind classes here, for three reasons that all come down to determinism:
 * the hover trigger has to sit inside `@media (hover: hover)` and this repo
 * does not enable `future.hoverOnlyWhenSupported`; the RTL mirror has to beat
 * the LTR rule by specificity rather than by variant sort order; and the
 * reduced-motion form has to out-shout the `!important` blanket in that file.
 * Expressed as stacked arbitrary variants all three become unreadable strings
 * whose cascade you have to compile to check.
 */
export type ButtonVariant = 'primary' | 'outline' | 'subtle' | 'ghost' | 'danger' | 'sweep';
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
    'hover:-translate-y-px active:translate-y-0 active:scale-[0.98] ' +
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
    /* Resting appearance identical to `outline`, so the two read as one family
       and a page can mix them. What it does not carry is `outline`'s
       `hover:bg-accent`: the fill is a layer of its own, and two things painting
       the same background is how you get a flash on the frame the sweep starts. */
    sweep: 'btn-sweep text-accent border border-accent/70 hover:border-accent',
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
 *  hover of the whole control, decelerating on the shared motion curve.
 *
 *  It used to be a literal `→`. U+2192 RIGHTWARDS ARROW is bidi-neutral, so it
 *  does not mirror itself inside an Arabic run — and `translate-x-1` nudged it
 *  right whichever way the text ran. In Arabic that was a forward arrow pointing
 *  back at the words it followed, moving away from where forward is. This app
 *  renders Arabic on nearly every screen, so that was a live defect, not a
 *  hypothetical one.
 *
 *  Both halves are fixed by one declaration: `scaleX(-1)` on the *outer* span
 *  under `[dir='rtl']`. It mirrors the glyph, and because a parent's mirror
 *  applies to its descendants' transforms too, the inner span's `+4px` nudge
 *  becomes a visual `-4px` without a second, competing `translate` rule to lose
 *  a specificity argument with. `motion-reduce:transform-none` still wins on the
 *  inner span, because nothing else touches it.
 *
 *  `1.1em` rather than a fixed size: the same component sits beside `text-micro`
 *  in `BadgeLink` and `text-nav-lg` in a large button, and an arrow that does not
 *  scale with its sentence reads as an icon that wandered in. */
export function Arrow({ children }: { children?: ReactNode }) {
    return (
        <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center [[dir='rtl']_&]:-scale-x-100"
        >
            <span className="inline-flex transition-transform duration-200 ease-soft group-hover:translate-x-1 motion-reduce:transform-none">
                {children ?? <ArrowForward className="size-[1.1em]" strokeWidth={2.25} />}
            </span>
        </span>
    );
}

/**
 * The three layers a `sweep` button is made of.
 *
 * The demo this is taken from duplicated `children` with neither copy hidden,
 * which doubles the accessible name — "Open the translator Open the translator"
 * — and it put *different* words in the two copies, which breaks 2.5.3 Label in
 * Name: the visible label after the sweep was not the name the control answers
 * to by voice. So exactly one copy is in the accessible tree and both copies
 * carry the same words. The arrows are decorative and hidden in both.
 *
 * The incoming layer is absolutely positioned, so it does not contribute to the
 * button's width — which is what lets it carry an arrow the resting layer does
 * not have, and makes the arrow's arrival part of the sweep rather than a second
 * event. The cost is that the arrow has to fit a box sized for the label without
 * it, inside the `overflow: hidden` the fill needs. Measured on the longest label
 * currently using this variant ("Show every word"): 123.9px of content in a
 * 141.6px box at `md`, so 17.7px spare; the same label at `sm` still has 7.4px.
 * Both fit, but the margin is a label away from not fitting, so a `sweep` button
 * whose label is much longer than its siblings' is worth measuring.
 */
function SweepContent({ children, withArrow }: { children: ReactNode; withArrow?: boolean }) {
    return (
        <>
            <span className="btn-sweep-fill" aria-hidden="true" />
            <span className="btn-sweep-rest inline-flex items-center gap-2">
                {children}
                {withArrow && <Arrow />}
            </span>
            <span className="btn-sweep-in" aria-hidden="true">
                {children}
                <Arrow />
            </span>
        </>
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
            {variant === 'sweep' ? (
                <SweepContent withArrow={withArrow}>{children}</SweepContent>
            ) : (
                <>
                    {children}
                    {withArrow && <Arrow />}
                </>
            )}
        </button>
    );
});

export default Button;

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
 *  new tab on middle-click, and is announced as a link rather than a button.
 *  Takes `sweep` on the same terms Button does; the four surfaces it is used on
 *  are three links and one submit. */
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
            {variant === 'sweep' ? (
                <SweepContent withArrow={withArrow}>{children}</SweepContent>
            ) : (
                <>
                    {children}
                    {withArrow && <Arrow />}
                </>
            )}
        </Link>
    );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    /** Required: an icon alone tells a screen reader nothing. */
    label: string;
    /* `sweep` is excluded at the type level rather than by a comment nobody
       reads. It needs two label layers and 40px of horizontal padding to sweep
       across; a 44×44 square has neither, and the words it would swap are not
       there to begin with. */
    variant?: Exclude<ButtonVariant, 'sweep'>;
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
