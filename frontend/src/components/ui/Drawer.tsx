import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useMotion, spring } from '../../lib/motion';
import { useDismiss, useFocusTrap } from '../../lib/overlay';
import { IconButton } from './Button';
import { Close } from './icons';

interface DrawerProps {
    open: boolean;
    onClose: () => void;
    /** Names the dialog and heads the panel. */
    title: string;
    children: ReactNode;
    /** Pinned below the scrolling body — a link or an action, not more content. */
    footer?: ReactNode;
}

/**
 * Slide-over panel for secondary content: history, filters, details.
 *
 * It exists because the working pages had the same content twice — a permanent
 * sidebar column above `lg` and a separate disclosure below it — which is two
 * code paths, two sets of markup and two places for a fix to be applied to only
 * one of them. One overlay at every width also hands the stage the full page
 * width, which is what the translator and the camera actually need.
 *
 * It is a real modal: focus is trapped, Escape and an outside click close it, and
 * the page behind it does not scroll while it is open.
 */
export default function Drawer({ open, onClose, title, children, footer }: DrawerProps) {
    const panelRef = useRef<HTMLDivElement>(null);
    const m = useMotion();
    const [direction, setDirection] = useState<'ltr' | 'rtl'>(() => {
        if (typeof window === 'undefined') return 'ltr';
        return getComputedStyle(document.body).direction === 'rtl' ? 'rtl' : 'ltr';
    });

    /* Resolve the direction from the element that actually owns the transform.
       This keeps a nested Arabic/RTL surface from borrowing the document's
       physical left/right assumptions when the drawer is opened. */
    useLayoutEffect(() => {
        const panel = panelRef.current;
        if (!panel) return;
        setDirection(getComputedStyle(panel).direction === 'rtl' ? 'rtl' : 'ltr');
    }, [open]);

    useFocusTrap(panelRef, open);
    useDismiss(panelRef, open, onClose);

    // The page behind a modal must not scroll under it: on a phone a swipe over
    // the backdrop otherwise scrolls the page rather than the panel.
    useEffect(() => {
        if (!open) return;
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = prev; };
    }, [open]);

    return (
        <AnimatePresence>
            {open && (
                <div className="fixed inset-0 z-50">
                    {/* Fixed black rather than a token: this sits over page content
                        of every colour, and `ink` inverts between themes — in the
                        dark theme it would be a white flash over a black page. */}
                    <motion.div
                        aria-hidden="true"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: m.reduced ? 0.16 : 0.2 }}
                        className="absolute inset-0 bg-black/45 backdrop-blur-sm"
                    />

                    <motion.div
                        ref={panelRef}
                        role="dialog"
                        aria-modal="true"
                        aria-label={title}
                        initial={m.reduced ? { opacity: 0 } : { x: direction === 'rtl' ? '-100%' : '100%' }}
                        animate={m.reduced ? { opacity: 1 } : { x: 0 }}
                        exit={m.reduced ? { opacity: 0 } : { x: direction === 'rtl' ? '-100%' : '100%' }}
                        transition={m.reduced ? { duration: 0.16, ease: 'linear' } : spring('gentle')}
                        dir={direction}
                        className={`absolute top-0 h-full w-full sm:max-w-sm flex flex-col bg-card shadow-lg ${direction === 'rtl' ? 'left-0 border-r border-line' : 'right-0 border-l border-line'}`}
                    >
                        <div className="flex items-center justify-between gap-2 shrink-0 px-4 py-3 border-b border-line">
                            <h2 className="text-nav-lg font-semibold tracking-tight text-ink truncate">{title}</h2>
                            <IconButton label="Close" onClick={onClose}>
                                <Close size={18} aria-hidden="true" />
                            </IconButton>
                        </div>

                        <div className="flex-1 min-h-0 overflow-y-auto scroll-smooth-region p-2">{children}</div>

                        {footer && <div className="shrink-0 p-2 border-t border-line">{footer}</div>}
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );
}
