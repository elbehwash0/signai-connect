import { useId, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { NavLink } from 'react-router-dom';
import { LABEL_COLOR_CLASS, useIndicatorTransition } from '../../lib/motion';

/**
 * The design's rounded surface container — the shape the navbar, toolbars and
 * segmented controls are all built from.
 */
export function Pill({
    children,
    className = '',
    as: Tag = 'div',
}: {
    children: ReactNode;
    className?: string;
    as?: 'div' | 'nav' | 'ul';
}) {
    return (
        <Tag className={`bg-surface border border-line rounded-xl ${className}`}>
            {children}
        </Tag>
    );
}

const SEG_BASE =
    'relative inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 min-h-11 ' +
    `text-body-sm font-medium cursor-pointer whitespace-nowrap ${LABEL_COLOR_CLASS}`;
const SEG_ON = 'text-on-accent';
const SEG_OFF = 'text-ink-3 hover:text-ink';

/**
 * The accent fill, as a single element that moves between segments.
 *
 * `layoutId` is what makes it slide rather than blink out of one segment and
 * into the other — the selection stays one object the eye can follow, so the
 * switch reads as a state change rather than two separate things happening.
 *
 * The spring is `INDICATOR_SPRING`, shared with the nav indicator and
 * `FluidTabs`, so a selection moving anywhere in the app moves at one speed.
 * It used to be `spring('snap')`, which is fitted for ~150ms opacity changes and
 * reads abrupt over the distance a segment fill actually travels.
 */
function Thumb({ id }: { id: string }) {
    const transition = useIndicatorTransition();
    return (
        <motion.span
            layoutId={id}
            aria-hidden="true"
            className="absolute inset-0 rounded-full bg-accent shadow-sm"
            transition={transition}
        />
    );
}

export interface Segment {
    /** Route to navigate to. */
    to: string;
    label: ReactNode;
}

/**
 * Segmented control whose segments are routes (Sign-to-Text / Text-to-Sign).
 *
 * These are links, not buttons: each mode is its own URL, so it must be
 * shareable, bookmarkable and reachable with the back button. `aria-current`
 * comes from NavLink, which is what tells a screen reader which one is active —
 * the accent fill alone conveys it only to people who can see it.
 */
export function SegmentedNav({
    segments,
    label,
    className = '',
}: {
    segments: Segment[];
    /** Names the group, e.g. "Translation mode". */
    label: string;
    className?: string;
}) {
    // Per instance, so two segmented controls on one page do not share a thumb
    // and animate it flying across the layout between them.
    const thumbId = `seg-nav-${useId()}`;
    return (
        <nav
            aria-label={label}
            /* Held out of the route reveal. Each segment is a route, so choosing one
               starts a page transition — and the control the reader just clicked is
               the one thing on screen that should not blur out and back in. It still
               crossfades with its container, which is unavoidable and correct: what
               this removes is the blur, so the switch reads as the panels changing
               underneath a control that stayed put. */
            data-reveal="none"
            className={`inline-flex items-center gap-1 bg-surface border border-line rounded-full p-1 ${className}`}
        >
            {segments.map((s) => (
                <NavLink
                    key={s.to}
                    to={s.to}
                    className={({ isActive }) => `${SEG_BASE} ${isActive ? SEG_ON : SEG_OFF}`}
                >
                    {({ isActive }) => (
                        <>
                            {isActive && <Thumb id={thumbId} />}
                            <span className="relative z-10 inline-flex items-center gap-2">{s.label}</span>
                        </>
                    )}
                </NavLink>
            ))}
        </nav>
    );
}

/**
 * Segmented control over in-page state (a filter, a view mode).
 *
 * `aria-pressed` rather than a tablist, because these do not switch between
 * tabpanels — announcing them as tabs would promise a panel relationship that
 * does not exist. Where selecting really does swap a panel, use `FluidTabs`,
 * which is a real `tablist` with arrow-key navigation. The motion is identical
 * either way: both share `INDICATOR_SPRING`.
 */
export function Segmented<T extends string>({
    options,
    value,
    onChange,
    label,
    className = '',
}: {
    options: { value: T; label: ReactNode }[];
    value: T;
    onChange: (value: T) => void;
    label: string;
    className?: string;
}) {
    const thumbId = `seg-${useId()}`;
    return (
        <div
            role="group"
            aria-label={label}
            className={`inline-flex items-center gap-1 bg-surface border border-line rounded-full p-1 ${className}`}
        >
            {options.map((o) => {
                const on = o.value === value;
                return (
                    <button
                        key={o.value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onChange(o.value)}
                        className={`${SEG_BASE} ${on ? SEG_ON : SEG_OFF}`}
                    >
                        {on && <Thumb id={thumbId} />}
                        <span className="relative z-10 inline-flex items-center gap-2">{o.label}</span>
                    </button>
                );
            })}
        </div>
    );
}
