import { useCallback, useEffect, useRef } from 'react';

/**
 * Keeps Tab and Shift+Tab inside `ref` while `active`, and restores focus to
 * whatever was focused before on close.
 *
 * Without this, tabbing out of an open overlay lands on the page behind it,
 * which is still visually covered — the focus ring vanishes and keyboard users
 * lose their place entirely.
 */
export function useFocusTrap(ref: React.RefObject<HTMLElement | null>, active: boolean) {
    const restoreTo = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!active) return;
        const container = ref.current;
        if (!container) return;

        restoreTo.current = document.activeElement as HTMLElement | null;

        const focusable = () =>
            Array.from(
                container.querySelectorAll<HTMLElement>(
                    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                ),
            ).filter((el) => el.offsetParent !== null);

        focusable()[0]?.focus();

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Tab') return;
            const items = focusable();
            if (items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];

            // The focused control can be removed while the overlay is still open
            // — deleting the row you are standing on, or pressing a button that
            // clears the list and so unmounts itself. Focus then falls to <body>,
            // which is outside the trap, and the next Tab lands on the page behind
            // the overlay instead of in it. Bring it back to the near edge.
            if (!container.contains(document.activeElement)) {
                e.preventDefault();
                (e.shiftKey ? last : first).focus();
                return;
            }

            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        };

        container.ownerDocument.addEventListener('keydown', onKeyDown);
        return () => {
            container.ownerDocument.removeEventListener('keydown', onKeyDown);
            restoreTo.current?.focus?.();
        };
    }, [ref, active]);
}

/** Calls `onDismiss` on Escape and on a pointer press outside `ref`. */
export function useDismiss(
    ref: React.RefObject<HTMLElement | null>,
    active: boolean,
    onDismiss: () => void,
) {
    const dismiss = useCallback(onDismiss, [onDismiss]);

    useEffect(() => {
        if (!active) return;

        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                dismiss();
            }
        };
        const onPointer = (e: PointerEvent) => {
            const el = ref.current;
            if (el && !el.contains(e.target as Node)) dismiss();
        };

        document.addEventListener('keydown', onKey);
        // `pointerdown` rather than `click`, so a press that starts outside
        // closes immediately instead of waiting for the release.
        document.addEventListener('pointerdown', onPointer);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('pointerdown', onPointer);
        };
    }, [ref, active, dismiss]);
}
