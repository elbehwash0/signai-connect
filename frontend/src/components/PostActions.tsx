import { useRef, useState } from 'react';
import Button, { IconButton } from './ui/Button';
import { Delete, Edit, MoreVert } from './ui/icons';
import { useDismiss } from '../lib/overlay';

/**
 * The two post controls the community feed and a profile page both need.
 *
 * They lived twice, once per page, and both copies opened their reaction picker
 * on `onMouseEnter` alone — so on a phone or from a keyboard the only reaction
 * you could leave was `like`, and the other six were unreachable. There is one
 * copy now, it opens on click, and it closes on Escape or an outside press.
 */

/** The seven reactions the API accepts, with the word each one means. */
export const REACTIONS: { type: string; emoji: string; label: string }[] = [
    { type: 'like', emoji: '👍', label: 'Like' },
    { type: 'love', emoji: '❤️', label: 'Love' },
    { type: 'care', emoji: '🥰', label: 'Care' },
    { type: 'haha', emoji: '😆', label: 'Haha' },
    { type: 'wow', emoji: '😮', label: 'Wow' },
    { type: 'sad', emoji: '😢', label: 'Sad' },
    { type: 'angry', emoji: '😡', label: 'Angry' },
];

export const REACTION: Record<string, { type: string; emoji: string; label: string }> =
    Object.fromEntries(REACTIONS.map((r) => [r.type, r]));

/** A date, or nothing at all if the server sent something unparseable. */
export const when = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
};

export function ReactionControl({
    current,
    total,
    onReact,
}: {
    current?: string | null;
    total: number;
    onReact: (type: string | null) => void;
}) {
    const [open, setOpen] = useState(false);
    const wrap = useRef<HTMLDivElement>(null);
    useDismiss(wrap, open, () => setOpen(false));

    const active = current ? REACTION[current] : undefined;

    return (
        <div ref={wrap} className="relative">
            <div className="flex items-center">
                <Button
                    variant={active ? 'subtle' : 'ghost'}
                    size="sm"
                    onClick={() => onReact(current ? null : 'like')}
                >
                    <span aria-hidden="true">{active?.emoji ?? '👍'}</span>
                    <span>{active?.label ?? 'Like'}</span>
                    {total > 0 && <span className="nums text-ink-faint">{total}</span>}
                </Button>
                <IconButton
                    label={open ? 'Close reactions' : 'Choose a reaction'}
                    variant="ghost"
                    aria-expanded={open}
                    onClick={() => setOpen((v) => !v)}
                >
                    <span aria-hidden="true" className="text-body-sm">
                        😊
                    </span>
                </IconButton>
            </div>

            {open && (
                <div
                    role="group"
                    aria-label="Reactions"
                    className="absolute bottom-full start-0 z-30 mb-2 flex gap-1 rounded-full border border-line bg-surface p-1.5 shadow-lg"
                >
                    {REACTIONS.map((r) => (
                        <button
                            key={r.type}
                            type="button"
                            aria-pressed={current === r.type}
                            title={r.label}
                            onClick={() => {
                                onReact(current === r.type ? null : r.type);
                                setOpen(false);
                            }}
                            className={`grid size-9 place-items-center rounded-full text-body-lg transition-transform duration-200 motion-reduce:transform-none motion-reduce:transition-none hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                                current === r.type ? 'bg-surface-hover' : ''
                            }`}
                        >
                            <span aria-hidden="true">{r.emoji}</span>
                            <span className="sr-only">{r.label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

/** Edit / delete for a post you own. A menu of buttons, not clickable divs. */
export function PostMenu({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
    const [open, setOpen] = useState(false);
    const wrap = useRef<HTMLDivElement>(null);
    useDismiss(wrap, open, () => setOpen(false));

    return (
        <div ref={wrap} className="relative">
            <IconButton
                label="Post actions"
                variant="ghost"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
            >
                <MoreVert aria-hidden="true" className="size-4" />
            </IconButton>
            {open && (
                <div className="absolute end-0 z-30 mt-1 w-40 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg">
                    <button
                        type="button"
                        onClick={() => {
                            setOpen(false);
                            onEdit();
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-start text-body-sm text-ink-3 transition-colors duration-200 hover:bg-surface-hover hover:text-ink"
                    >
                        <Edit aria-hidden="true" className="size-4" />
                        Edit post
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setOpen(false);
                            onDelete();
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-start text-body-sm text-danger transition-colors duration-200 hover:bg-surface-hover"
                    >
                        <Delete aria-hidden="true" className="size-4" />
                        Delete post
                    </button>
                </div>
            )}
        </div>
    );
}
