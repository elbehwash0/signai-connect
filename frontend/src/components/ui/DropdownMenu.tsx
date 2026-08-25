import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { useDismiss } from '../../lib/overlay';
import { useMotion } from '../../lib/motion';

export interface MenuItem {
    label: string;
    icon?: ReactNode;
    /** A route to go to. Mutually exclusive with onSelect. */
    to?: string;
    onSelect?: () => void;
    tone?: 'default' | 'danger';
    /** Draws a divider above this item. */
    separated?: boolean;
}

interface DropdownMenuProps {
    /** Rendered inside the trigger button. */
    trigger: ReactNode;
    /** Names the trigger for screen readers, e.g. "Account menu". */
    label: string;
    items: MenuItem[];
    triggerClassName?: string;
    align?: 'left' | 'right';
}

/**
 * Accessible dropdown menu.
 *
 * `role="menu"` is a promise: it tells assistive tech that arrow keys move
 * between items and Escape closes. Items are passed as data rather than as
 * children specifically so that promise can be kept — roving focus needs to
 * know what the items are.
 */
export default function DropdownMenu({
    trigger,
    label,
    items,
    triggerClassName = '',
    align = 'right',
}: DropdownMenuProps) {
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const wrapRef = useRef<HTMLDivElement>(null);
    const itemRefs = useRef<(HTMLElement | null)[]>([]);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuId = useId();
    const m = useMotion();

    useDismiss(wrapRef, open, () => {
        setOpen(false);
        triggerRef.current?.focus();
    });

    useEffect(() => {
        if (open) itemRefs.current[active]?.focus();
    }, [open, active]);

    const move = (delta: number) => {
        setActive((i) => (i + delta + items.length) % items.length);
    };

    const onMenuKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
        else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
        else if (e.key === 'End') { e.preventDefault(); setActive(items.length - 1); }
        else if (e.key === 'Tab') { setOpen(false); }
    };

    const openAt = (index: number) => {
        setActive(index);
        setOpen(true);
    };

    return (
        <div ref={wrapRef} className="relative">
            <button
                ref={triggerRef}
                type="button"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={open ? menuId : undefined}
                aria-label={label}
                onClick={() => (open ? setOpen(false) : openAt(0))}
                onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') { e.preventDefault(); openAt(0); }
                    if (e.key === 'ArrowUp') { e.preventDefault(); openAt(items.length - 1); }
                }}
                className={`inline-flex items-center justify-center rounded-full transition-colors duration-200 cursor-pointer ${triggerClassName}`}
            >
                {trigger}
            </button>

            <AnimatePresence>
                {open && (
                    <motion.div
                        id={menuId}
                        role="menu"
                        aria-label={label}
                        variants={m.sheet}
                        initial="hidden"
                        animate="show"
                        exit="exit"
                        onKeyDown={onMenuKeyDown}
                        className={`absolute top-full mt-2 z-50 min-w-52 rounded-2xl bg-card border border-line shadow-lg p-1.5 ${
                            align === 'right' ? 'right-0' : 'left-0'
                        }`}
                    >
                        {items.map((item, i) => {
                            const cls = [
                                'w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 min-h-11',
                                'text-body-sm font-medium text-left transition-colors duration-200 cursor-pointer',
                                item.tone === 'danger'
                                    ? 'text-danger hover:bg-danger/10'
                                    : 'text-ink-2 hover:bg-surface hover:text-ink',
                            ].join(' ');
                            const close = () => {
                                setOpen(false);
                                item.onSelect?.();
                            };
                            const node = item.to ? (
                                <Link
                                    key={item.label}
                                    ref={(el) => { itemRefs.current[i] = el; }}
                                    to={item.to}
                                    role="menuitem"
                                    tabIndex={-1}
                                    onClick={() => setOpen(false)}
                                    className={cls}
                                >
                                    {item.icon}
                                    {item.label}
                                </Link>
                            ) : (
                                <button
                                    key={item.label}
                                    ref={(el) => { itemRefs.current[i] = el; }}
                                    type="button"
                                    role="menuitem"
                                    tabIndex={-1}
                                    onClick={close}
                                    className={cls}
                                >
                                    {item.icon}
                                    {item.label}
                                </button>
                            );
                            return item.separated ? (
                                <div key={`${item.label}-sep`}>
                                    <div className="my-1.5 h-px bg-line" role="none" />
                                    {node}
                                </div>
                            ) : (
                                node
                            );
                        })}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
