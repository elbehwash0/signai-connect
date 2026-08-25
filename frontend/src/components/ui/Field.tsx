import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

const CONTROL =
    'w-full rounded-xl bg-card border border-line px-4 py-3 text-body-sm text-ink ' +
    'placeholder:text-ink-faint transition-colors duration-200 ' +
    'hover:border-line-strong focus:border-accent focus:outline-none ' +
    'focus:ring-2 focus:ring-accent/30 disabled:opacity-60 disabled:cursor-not-allowed';

const INVALID = 'border-danger focus:border-danger focus:ring-danger/30';

interface Shared {
    label: string;
    /** Guidance shown before the user has done anything wrong. */
    hint?: ReactNode;
    /** Shown next to the field, not collected at the top of the form. */
    error?: string | null;
    className?: string;
}

/**
 * Wraps a control with its label, hint and error, and wires the aria plumbing
 * that makes the three read as one thing.
 *
 * The label is always visible: a placeholder disappears the moment someone
 * starts typing, which is exactly when they still need to know what the field
 * was for.
 */
function Wrapper({
    id,
    label,
    hint,
    error,
    hintId,
    errorId,
    children,
    className = '',
}: Shared & { id: string; hintId: string; errorId: string; children: ReactNode }) {
    return (
        <div className={className}>
            <label htmlFor={id} className="block text-micro font-semibold text-ink-2 mb-1.5">
                {label}
            </label>
            {children}
            {hint && !error && (
                <p id={hintId} className="mt-1.5 text-micro text-ink-3">
                    {hint}
                </p>
            )}
            {error && (
                // aria-live so a validation message that appears after submit is
                // announced, not just drawn.
                <p id={errorId} role="alert" className="mt-1.5 text-micro font-medium text-danger">
                    {error}
                </p>
            )}
        </div>
    );
}

function describedBy(hint: ReactNode, error: string | null | undefined, hintId: string, errorId: string) {
    if (error) return errorId;
    if (hint) return hintId;
    return undefined;
}

type FieldProps = Shared & Omit<InputHTMLAttributes<HTMLInputElement>, 'className'>;

export default function Field({ label, hint, error, className, ...rest }: FieldProps) {
    const uid = useId();
    const id = rest.id || `f-${uid}`;
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    return (
        <Wrapper {...{ id, label, hint, error, hintId, errorId, className }}>
            <input
                {...rest}
                id={id}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy(hint, error, hintId, errorId)}
                className={`${CONTROL} ${error ? INVALID : ''}`}
            />
        </Wrapper>
    );
}

type TextAreaProps = Shared & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'>;

export function TextArea({ label, hint, error, className, ...rest }: TextAreaProps) {
    const uid = useId();
    const id = rest.id || `t-${uid}`;
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    return (
        <Wrapper {...{ id, label, hint, error, hintId, errorId, className }}>
            <textarea
                {...rest}
                id={id}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy(hint, error, hintId, errorId)}
                className={`${CONTROL} resize-y ${error ? INVALID : ''}`}
            />
        </Wrapper>
    );
}

type SelectProps = Shared & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'>;

export function Select({ label, hint, error, className, children, ...rest }: SelectProps) {
    const uid = useId();
    const id = rest.id || `s-${uid}`;
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    return (
        <Wrapper {...{ id, label, hint, error, hintId, errorId, className }}>
            <select
                {...rest}
                id={id}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy(hint, error, hintId, errorId)}
                className={`${CONTROL} cursor-pointer ${error ? INVALID : ''}`}
            >
                {children}
            </select>
        </Wrapper>
    );
}
