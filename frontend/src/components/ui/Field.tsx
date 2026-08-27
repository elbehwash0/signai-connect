import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

/* `min-h-11` so a field is as tappable as the button next to it. The inset
   hairline is what makes the control read as a recess rather than a flat outline
   — one shadow, 3% black, no gradient. `focus:outline-none` is safe here only
   because the ring plus the accent border replace it: the border changing
   colour alone would not be a strong enough focus indicator. */
const CONTROL =
    'w-full rounded-xl bg-card border border-line px-4 py-3 min-h-11 text-body-sm text-ink ' +
    /* Placeholders are ink-3 (6.6:1), not ink-faint (2.5:1). A placeholder is an
       example of what to type, so it has to be readable to do its job — and every
       Field here has a visible label above it, so there is no risk of the example
       being mistaken for a value. */
    'placeholder:text-ink-3 shadow-[inset_0_1px_2px_rgb(17_24_39/0.04)] ' +
    'transition-[border-color,box-shadow,background-color] duration-200 ease-soft ' +
    'hover:border-line-strong focus:border-accent focus:outline-none ' +
    'focus:ring-2 focus:ring-accent/40 focus:shadow-none disabled:opacity-60 disabled:cursor-not-allowed';

const INVALID = 'border-danger focus:border-danger focus:ring-danger/40';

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
