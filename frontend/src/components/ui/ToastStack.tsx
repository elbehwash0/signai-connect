import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Close, Info, Warning } from './icons';
import { useMotion } from '../../lib/motion';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export type ToastInput = {
    title: string;
    message?: string;
    tone?: ToastTone;
    duration?: number;
};

type Toast = ToastInput & { id: number; tone: ToastTone };

type ToastContextValue = {
    toast: (input: ToastInput) => number;
    dismiss: (id: number) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE = {
    info: {
        icon: Info,
        box: 'border-info/25 bg-info/10',
        iconColor: 'text-info',
    },
    success: {
        icon: Check,
        box: 'border-success/25 bg-success/10',
        iconColor: 'text-success',
    },
    warning: {
        icon: Warning,
        box: 'border-warn/25 bg-warn/10',
        iconColor: 'text-warn',
    },
    error: {
        icon: Warning,
        box: 'border-danger/25 bg-danger/10',
        iconColor: 'text-danger',
    },
} as const;

/** The app-wide feedback queue. Callers only add a toast after a real result. */
export function ToastProvider({ children }: { children: ReactNode }) {
    const [toasts, setToasts] = useState<Toast[]>([]);
    const nextId = useRef(0);
    const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

    const dismiss = useCallback((id: number) => {
        const timer = timers.current.get(id);
        if (timer) clearTimeout(timer);
        timers.current.delete(id);
        setToasts((current) => current.filter((toast) => toast.id !== id));
    }, []);

    const toast = useCallback(
        (input: ToastInput) => {
            const id = ++nextId.current;
            const item: Toast = { ...input, id, tone: input.tone ?? 'info' };
            setToasts((current) => [...current.slice(-3), item]);
            if ((input.duration ?? 5000) > 0) {
                timers.current.set(id, setTimeout(() => dismiss(id), input.duration ?? 5000));
            }
            return id;
        },
        [dismiss],
    );

    useEffect(
        () => () => {
            timers.current.forEach((timer) => clearTimeout(timer));
            timers.current.clear();
        },
        [],
    );

    return (
        <ToastContext.Provider value={{ toast, dismiss }}>
            {children}
            <ToastStack toasts={toasts} onDismiss={dismiss} />
        </ToastContext.Provider>
    );
}

export function useToast() {
    const context = useContext(ToastContext);
    if (!context) throw new Error('useToast must be used inside ToastProvider');
    return context;
}

function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
    const { sheet } = useMotion();

    return (
        <div
            aria-label="Notifications"
            className="pointer-events-none fixed inset-x-4 bottom-4 z-[100] flex flex-col items-end gap-2 sm:inset-x-6"
        >
            <AnimatePresence initial={false}>
                {toasts.map((item) => {
                    const tone = TONE[item.tone];
                    const Icon = tone.icon;
                    return (
                        <motion.div
                            key={item.id}
                            layout="position"
                            variants={sheet}
                            initial="hidden"
                            animate="show"
                            exit="exit"
                            role={item.tone === 'error' ? 'alert' : 'status'}
                            aria-live={item.tone === 'error' ? 'assertive' : 'polite'}
                            className={`pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-2xl border p-4 shadow-panel ${tone.box}`}
                        >
                            <Icon aria-hidden="true" className={`mt-0.5 size-5 shrink-0 ${tone.iconColor}`} />
                            <div className="min-w-0 flex-1">
                                <p className="text-body-sm font-semibold text-ink">{item.title}</p>
                                {item.message && <p className="mt-0.5 text-micro text-ink-2">{item.message}</p>}
                            </div>
                            <button
                                type="button"
                                onClick={() => onDismiss(item.id)}
                                aria-label={`Dismiss notification: ${item.title}`}
                                className="-m-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-ink-3 transition-colors duration-200 hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                            >
                                <Close aria-hidden="true" className="size-4" />
                            </button>
                        </motion.div>
                    );
                })}
            </AnimatePresence>
        </div>
    );
}
