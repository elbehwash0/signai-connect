import { cloneElement, createElement, isValidElement, type ReactNode } from 'react';

/**
 * A heading pre-split into words, so the route reveal can hand each one its own
 * turn.
 *
 * The split is done here, in React, rather than by the animation engine that
 * consumes it. The engine walks and animates the DOM but never restructures it:
 * the children of a heading belong to React, and a second writer replacing them
 * gets torn apart the next time the heading re-renders.
 *
 * It is invisible to assistive tech: the whole heading is in one `sr-only` span,
 * and the visible words are `aria-hidden`. Splitting text into spans without that
 * makes a screen reader read a headline as a list of fragments — and reading it
 * twice is the usual botched fix.
 *
 * There is no reduced-motion branch, because there is nothing to branch on: the
 * words are ordinary inline-block spans that render identically whether or not
 * anything ever animates them, and the reveal engine is itself a no-op under
 * reduced motion.
 *
 * `children` is walked rather than flattened to text, so a gradient `<em>` inside
 * a headline keeps its element. An element wrapping a single string is cloned per
 * word; anything richer travels as one token, intact.
 */

const TAGS = ['h1', 'h2', 'h3', 'h4', 'p', 'div', 'span'] as const;
export type HeadlineTag = (typeof TAGS)[number];

export default function SplitHeadline({
    as = 'h1',
    children,
    className,
    id,
}: {
    as?: HeadlineTag;
    children?: ReactNode;
    className?: string;
    id?: string;
}) {
    const text = nodeText(children).trim();
    if (!text) return createElement(as, { id, className }, children);

    return createElement(
        as,
        { id, className, 'data-reveal': 'headline' },
        <span className="sr-only">{text}</span>,
        <span aria-hidden="true">
            {splitTokens(children).map((token, i) => (
                <span key={i} data-word="" className="inline-block whitespace-pre">
                    {token}
                </span>
            ))}
        </span>,
    );
}

/** Word plus its trailing space, so `whitespace-pre` keeps the spacing exact. */
const WORDS = /\S+\s*|\s+/g;

function splitTokens(node: ReactNode): ReactNode[] {
    const out: ReactNode[] = [];

    const walk = (n: ReactNode): void => {
        if (n === null || n === undefined || typeof n === 'boolean') return;
        if (typeof n === 'string' || typeof n === 'number') {
            out.push(...(String(n).match(WORDS) ?? []));
            return;
        }
        if (Array.isArray(n)) {
            n.forEach(walk);
            return;
        }
        if (isValidElement(n)) {
            const kids = (n.props as { children?: ReactNode }).children;
            if (typeof kids === 'string') {
                for (const word of kids.match(WORDS) ?? []) {
                    out.push(cloneElement(n, { key: out.length }, word));
                }
                return;
            }
            out.push(n);
            return;
        }
        out.push(n);
    };

    walk(node);
    return out;
}

/** The heading as plain text, for the `sr-only` copy. */
function nodeText(node: ReactNode): string {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(nodeText).join('');
    if (isValidElement(node)) return nodeText((node.props as { children?: ReactNode }).children);
    return '';
}
