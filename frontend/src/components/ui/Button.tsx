import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, type LinkProps } from 'react-router-dom';
import { ArrowForward, Check, Error as ErrorIcon, ProgressActivity } from './icons';
import { spring, useMotion } from '../../lib/motion';

/**
 * Every button with a word on it is the same button: an opaque pill with a small
 * accent dot before its label, and pointing at it floods the pill with accent
 * out of that dot, the label replaced by the same words in `on-accent` with a
 * trailing arrow riding in on the flood. It is magicui's interactive-hover
 * button, which is the control the sign-in form has always used, and it is now
 * the one the whole site is built out of.
 *
 * `primary`, `outline` and `sweep` are three names for it. They stay three
 * because forty call sites already say one of them and the words still describe
 * intent, but they resolve to one appearance, so no page can drift from another.
 *
 * Three variants are deliberately not it:
 *   `solid` — a filled accent pill. For controls that cannot host four stacked
 *     layers: anything whose children animate (`MultiStateButton` crossfades its
 *     own label), and icon-led buttons with no words to swap.
 *   `subtle`, `ghost` — the quiet half of a pair. If every control floods then
 *     flooding stops meaning "this is the action". The sign-in page does exactly
 *     this: one swept button, and a plain text link under it.
 *
 * The moving parts live in `index.css` (`.btn-sweep*`) rather than in Tailwind
 * classes here, for three reasons that all come down to determinism: the hover
 * trigger has to sit inside `@media (hover: hover)` and this repo does not
 * enable `future.hoverOnlyWhenSupported`; the RTL mirror has to beat the LTR
 * rule by specificity rather than by variant sort order; and the reduced-motion
 * form has to out-shout the `!important` blanket in that file. Expressed as
 * stacked arbitrary variants all three become unreadable strings whose cascade
 * you have to compile to check.
 */
export type ButtonVariant = 'primary' | 'outline' | 'sweep' | 'solid' | 'subtle' | 'ghost' | 'danger';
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

/* The one swept appearance, rebuilt against the component it comes from
   (magicui's interactive-hover-button). Three things about the resting state are
   deliberate and were wrong before:

   `bg-card` — the reference's `bg-background`. A swept pill is an opaque surface
   with a dot on it, not a hairline outline. Hollow was the earlier reading of
   this and it made every button on the site look like a ghost: an accent
   hairline round an accent label, all of it one hue at one weight.

   `text-ink` — the reference's default foreground. The accent belongs to the dot
   and to the flood, and a label that is already accent-coloured has nowhere to
   go when the accent arrives underneath it.

   Nothing here paints a hover background: the fill is a layer of its own, and
   two things painting the same background is how you get a flash on the frame
   the sweep starts. */
const SWEPT =
    'btn-sweep bg-card text-ink border border-line shadow-sm hover:border-line-strong';

const VARIANTS: Record<ButtonVariant, string> = {
    primary: SWEPT,
    outline: SWEPT,
    sweep: SWEPT,
    /* Destructive actions sweep too, in their own colour. `--sweep-fill` is what
       both the dot and the flood layer read, so one value is the whole
       difference. The incoming label keeps `--on-accent` and lands right in both
       themes by construction: white on #B91C1C in light, near-black on #F87171
       in dark. The label stays `text-danger` at rest — this is the one variant
       where the resting colour is information rather than decoration. */
    danger:
        'btn-sweep bg-card text-danger border border-danger/40 shadow-sm hover:border-danger/70 ' +
        '[--sweep-fill:rgb(var(--danger))]',
    /* Filled accent. `on-accent` rather than white so the dark theme, where the
       accent is light blue, gets dark text instead of unreadable white. The
       gradient runs accent → accent-bright (#2563EB → #3B82F6 in light), which
       is a single hue at two brightnesses rather than a two-colour ramp — it
       reads as a lit surface, not as decoration. Hover swaps to the darker pair
       instead of brightening: white on #3B82F6 is 3.7:1, which would have failed
       AA for the label. The shadow is tinted with the accent so the lift looks
       like the button's own light rather than a grey drop shadow pasted under. */
    solid:
        'bg-gradient-to-b from-accent-bright to-accent text-on-accent border border-accent shadow-sm ' +
        'hover:from-accent hover:to-accent-hover hover:border-accent-hover ' +
        'hover:shadow-[0_6px_20px_-6px_rgb(var(--accent)/0.55)]',
    subtle: 'bg-surface text-ink border border-line hover:bg-surface-hover hover:border-line-strong hover:shadow-sm',
    ghost: 'text-ink-3 border border-transparent hover:text-ink hover:bg-surface',
};

/** Whether a variant is drawn as the three-layer sweep. */
function sweeps(variant: ButtonVariant) {
    return variant === 'primary' || variant === 'outline' || variant === 'sweep' || variant === 'danger';
}

/* `md` is the default and clears the 44px minimum touch target. `sm` is for
   secondary actions inside dense rows (admin tables, list items) where a 44px
   control would set the row height; it keeps ≥8px separation from neighbours.

   `--sweep-seed` is where the flood's zero-radius circle sits, and it has to
   land exactly on the dot or the flood appears to start from somewhere the eye
   was not looking. The dot is the first item in the button's flex flow, so its
   centre is this size's inline padding plus the dot's own 4px radius — 18, 24
   and 28px. Nothing else can be derived from, which is why it lives on the line
   that sets the padding.

   It used to be half the padding, from when the dot was a positioned circle
   rather than a flow item, and before that a flat `1.25rem` in the stylesheet —
   which is exactly `md`'s padding, so the dot sat on the first letter's edge.
   That was the circle over the text on the landing page. */
const SIZES: Record<ButtonSize, string> = {
    sm: 'text-micro px-3.5 py-2 min-h-9 [--sweep-seed:1.125rem]',
    md: 'text-body-sm px-5 py-2.5 min-h-11 [--sweep-seed:1.5rem]',
    lg: 'text-nav-lg px-6 py-3 min-h-12 [--sweep-seed:1.75rem]',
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
 *  scale with its sentence reads as an icon that wandered in.
 *
 *  `reveal` is the button form: the arrow is only there once you are pointing at
 *  the control. It fades rather than being added, because the outer span keeps
 *  its box either way — the label does not shift a pixel on hover, which is what
 *  makes a row of buttons safe to hover across. Focus reveals it too; a keyboard
 *  user gets no hover and would otherwise never see it. */
export function Arrow({ children, reveal }: { children?: ReactNode; reveal?: boolean }) {
    return (
        <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center [[dir='rtl']_&]:-scale-x-100"
        >
            <span
                className={
                    'inline-flex transition-[transform,opacity] duration-200 ease-soft ' +
                    'group-hover:translate-x-1 motion-reduce:transform-none ' +
                    (reveal ? 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100' : '')
                }
            >
                {children ?? <ArrowForward className="size-[1.1em]" strokeWidth={2.25} />}
            </span>
        </span>
    );
}

/**
 * The four layers a swept button is made of.
 *
 * The dot comes first and is a real item in the button's flow, which is what
 * gives it room: the pill grows by the dot plus the flex gap, so the label is
 * pushed off the left cap and the dot sits in a margin of its own at every label
 * length. It is not the same element as the flood — the flood is a clipped layer
 * that starts at a zero radius centred on the dot, so the dot appears to expand
 * without the flood having to guess a scale factor from the button's width. See
 * `.btn-sweep` in index.css.
 *
 * The demo this is taken from duplicated `children` with neither copy hidden,
 * which doubles the accessible name — "Open the translator Open the translator"
 * — and it put *different* words in the two copies, which breaks 2.5.3 Label in
 * Name: the visible label after the sweep was not the name the control answers
 * to by voice. So exactly one copy is in the accessible tree and both copies
 * carry the same words. The dot and the arrow are decorative and hidden.
 *
 * The arrow is on the incoming layer only. That is the whole of "the arrow shows
 * on hover" for these variants: at rest there is nothing to see, and the arrow's
 * arrival is part of the sweep rather than a second event beside it.
 *
 * It costs nothing in width because the incoming layer is absolutely positioned:
 * the dot and the resting label alone decide how wide the control is. What the
 * arrow does need is room to sit inside the `overflow: hidden` the flood
 * requires, and it now has more than the fit proof needs at every size — the
 * incoming layer spans `dot + gap + label + 2 × padding` and needs
 * `label + gap + arrow`, so the dot's own 16px is already most of it.
 */
function SweepContent({ children }: { children: ReactNode }) {
    return (
        <>
            <span className="btn-sweep-fill" aria-hidden="true" />
            <span className="btn-sweep-dot" aria-hidden="true" />
            <span className="btn-sweep-rest">{children}</span>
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
    /** Reserve a trailing arrow that appears on hover. Only the flat variants
     *  read it — a swept one always has one, as part of the sweep. */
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
            {sweeps(variant) ? (
                <SweepContent>{children}</SweepContent>
            ) : (
                <>
                    {children}
                    {withArrow && <Arrow reveal />}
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
 *
 * `solid`, not the swept default: this control crossfades its own label through
 * `AnimatePresence`, and a swept button needs that label in two positioned
 * copies whose widths agree. The two mechanisms would be animating the same
 * words past each other.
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
            className={buttonClass('solid', 'md', className)}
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
 *  Sweeps on the same terms Button does. */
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
            {sweeps(variant) ? (
                <SweepContent>{children}</SweepContent>
            ) : (
                <>
                    {children}
                    {withArrow && <Arrow reveal />}
                </>
            )}
        </Link>
    );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    /** Required: an icon alone tells a screen reader nothing. */
    label: string;
    /* The swept variants are excluded at the type level rather than by a comment
       nobody reads. A sweep needs two label layers and 40px of horizontal padding
       to cross; a 44×44 square has neither, and the words it would swap are not
       there to begin with. */
    variant?: Extract<ButtonVariant, 'solid' | 'subtle' | 'ghost'>;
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
