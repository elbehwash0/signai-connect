import { createContext, useContext, useId, useRef, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { LABEL_COLOR_CLASS, useIndicatorTransition } from '../../lib/motion';

/**
 * A tab strip whose selection is one fill that slides between tabs.
 *
 * Rebuilt from the observed behaviour of the `FluidTabs` demo, not from its
 * source. Four things in the original could not come across as-is:
 *
 *  - `use(FluidTabsContext)` is React 19's `use` hook. This app is on 18.3, so
 *    it is `useContext`.
 *  - `"use client"` is a Next.js App Router directive. There is no server
 *    rendering here; it is dropped rather than left as decoration.
 *  - `cn()` from `@/lib/utils` is a shadcn convention that wants both `clsx` and
 *    a `@` path alias. Neither exists in this repo — `clsx` is not a dependency
 *    and `vite.config.ts` aliases only `motion`/`motion/react` — and the brief
 *    forbids new dependencies. Class names are composed with template strings,
 *    which is what every other component here already does.
 *  - shadcn's palette does not exist either. `bg-muted`/`bg-background` map onto
 *    this app's `bg-surface`/`bg-card`/`bg-page`, `bg-primary` onto `bg-accent`,
 *    `text-primary-foreground` onto `text-on-accent`, and `ring` onto
 *    `ring-accent/40`.
 *
 * What *is* taken verbatim is the shape of the motion: one absolutely positioned
 * fill carrying a `layoutId`, so Motion's projection moves it between tabs
 * instead of cross-fading two of them, with the label colour flipping on a
 * separate, slightly slower curve so the two land together.
 *
 * ── Roles ──
 *
 * This is a real `tablist`. It is only correct where selecting a tab swaps a
 * panel — `AdminDashboard`'s three sections do, so they use it. A filter that
 * narrows a list in place does not, and gets `Segmented`'s `aria-pressed`
 * instead; announcing a filter as a tab promises a panel relationship that is
 * not there. Keyboard behaviour follows the APG's automatic-activation pattern:
 * one tab stop for the strip, arrows to move (wrapping), Home/End to the ends,
 * and moving the selection *is* activating it.
 */

interface FluidTabsCtx {
    /** Shared by every fill in one strip; what makes projection move it. */
    layoutId: string;
    value: string;
    select: (value: string) => void;
    /** Prefix both ids are built from, when the caller wired up panels. */
    idBase?: string;
}

const Ctx = createContext<FluidTabsCtx | null>(null);

function useStrip(): FluidTabsCtx {
    const ctx = useContext(Ctx);
    if (!ctx) throw new Error('<Tab> must be rendered inside <FluidTabs>');
    return ctx;
}

/**
 * The two ids a tab/panel pair needs, derived from one prefix.
 *
 * Both halves have to agree — `aria-controls` points at the panel and the panel's
 * `aria-labelledby` points back — and the panel is rendered by the caller, well
 * outside this file. A shared derivation is the only way that relationship
 * cannot quietly break: there is no id to pass around and get wrong.
 */
export const tabIds = (idBase: string, value: string) => ({
    tabId: `${idBase}-tab-${value}`,
    panelId: `${idBase}-panel-${value}`,
});

export interface FluidTab<T extends string = string> {
    value: T;
    label: ReactNode;
    /** Optional leading glyph. Sized by the strip, so pass it unsized. */
    icon?: ReactNode;
}

/**
 * `[&_svg]:size-[18px]` — a Tailwind 3.4 arbitrary variant with a descendant
 * combinator, supported since 3.1, so this compiles as written. It sizes any
 * icon a caller passes without the caller having to know the strip's scale, and
 * without a `size` prop threaded through every tab.
 */
const TAB_BASE =
    'relative inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 min-h-11 ' +
    'text-body-sm font-medium whitespace-nowrap cursor-pointer ' +
    'outline-none focus-visible:ring-2 focus-visible:ring-accent/40 [&_svg]:size-[18px]';

export function FluidTabs<T extends string>({
    tabs,
    value,
    onChange,
    label,
    idBase,
    className = '',
}: {
    tabs: FluidTab<T>[];
    value: T;
    onChange: (value: T) => void;
    /** Names the strip for a screen reader, e.g. "Admin section". */
    label: string;
    /**
     * Prefix for the tab/panel id pairs. Pass it, and render each panel with
     * `tabIds(idBase, value)` — omit it and the tabs control nothing, which is
     * only honest if there are no panels.
     */
    idBase?: string;
    className?: string;
}) {
    /* Per instance. Two strips sharing a `layoutId` animate one fill flying
       across the page between them, which is the single most common way this
       pattern goes wrong. */
    const layoutId = `fluid-tabs-${useId()}`;
    const stripRef = useRef<HTMLDivElement>(null);

    const order = tabs.map((t) => t.value);

    const go = (next: T) => {
        onChange(next);
        // Selection follows focus, so focus has to follow selection back.
        stripRef.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
    };

    const move = (delta: number) => {
        const i = order.indexOf(value);
        if (i < 0) return;
        // Wraps, per the APG: a tablist is a ring, not a slider with two ends.
        go(order[(i + delta + order.length) % order.length]);
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        switch (e.key) {
            case 'ArrowRight':
            case 'ArrowDown':
                e.preventDefault();
                move(1);
                break;
            case 'ArrowLeft':
            case 'ArrowUp':
                e.preventDefault();
                move(-1);
                break;
            case 'Home':
                e.preventDefault();
                go(order[0]);
                break;
            case 'End':
                e.preventDefault();
                go(order[order.length - 1]);
                break;
        }
    };

    return (
        <Ctx.Provider
            value={{ layoutId, value, select: (v) => onChange(v as T), idBase }}
        >
            <div
                ref={stripRef}
                role="tablist"
                aria-label={label}
                onKeyDown={onKeyDown}
                className={`inline-flex items-center gap-1 bg-surface border border-line rounded-full p-1 ${className}`}
            >
                {tabs.map((t) => (
                    <Tab key={t.value} value={t.value} icon={t.icon}>
                        {t.label}
                    </Tab>
                ))}
            </div>
        </Ctx.Provider>
    );
}

/** One tab. Exported for a caller that needs custom content in a single tab. */
export function Tab({
    value,
    icon,
    children,
}: {
    value: string;
    icon?: ReactNode;
    children: ReactNode;
}) {
    const { layoutId, value: selected, select, idBase } = useStrip();
    const transition = useIndicatorTransition();
    const on = value === selected;
    const ids = idBase ? tabIds(idBase, value) : null;

    return (
        <button
            type="button"
            role="tab"
            id={ids?.tabId}
            data-tab={value}
            aria-selected={on}
            aria-controls={ids?.panelId}
            /* Roving tabindex: the strip is one stop in the tab order and the
               arrows move within it, so Tab does not have to be pressed once per
               section to get past the control. */
            tabIndex={on ? 0 : -1}
            onClick={() => select(value)}
            className={`${TAB_BASE} ${LABEL_COLOR_CLASS} ${on ? 'text-on-accent' : 'text-ink-3 hover:text-ink'}`}
        >
            {on && (
                <motion.span
                    layoutId={layoutId}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-accent shadow-sm"
                    transition={transition}
                />
            )}
            {/* Above the fill. The fill is a sibling rather than a background so
                that projection can animate it independently of this text. */}
            <span className="relative z-10 inline-flex items-center gap-2">
                {icon}
                {children}
            </span>
        </button>
    );
}

export default FluidTabs;
