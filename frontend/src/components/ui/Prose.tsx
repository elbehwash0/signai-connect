import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import SplitHeadline from './SplitHeadline';
import type { LucideIcon } from './icons';

/**
 * The long-form document layout the four policy pages share.
 *
 * All four used to carry their own copy of this: a sticky top nav, a sidebar of
 * links, a footer, and a table of contents wired to an IntersectionObserver —
 * four times over, with four slightly different sets of hard-coded hex colours.
 * The observer was the only part worth keeping, so it lives here once and the
 * pages are reduced to their actual text.
 *
 * `sections` drives both the contents list and the spy, so a section cannot
 * appear in one and not the other. Each child <Section> reuses the same id.
 */
export type ProseSection = { id: string; label: string };

/**
 * Scroll-spy over the section ids. The margins pick the band roughly a third
 * down the viewport as "current", rather than the top edge — otherwise the
 * heading you are reading is never the one highlighted.
 */
function useActiveSection(sections: ProseSection[]) {
    const [active, setActive] = useState(sections[0]?.id ?? '');

    useEffect(() => {
        const observers = sections.map(({ id }) => {
            const el = document.getElementById(id);
            if (!el) return null;
            const obs = new IntersectionObserver(
                ([entry]) => {
                    if (entry.isIntersecting) setActive(id);
                },
                { rootMargin: '-30% 0px -60% 0px', threshold: 0 },
            );
            obs.observe(el);
            return obs;
        });
        return () => observers.forEach((o) => o?.disconnect());
    }, [sections]);

    return active;
}

export default function Prose({
    title,
    updated,
    intro,
    sections,
    children,
}: {
    title: string;
    /** Plain text, e.g. "Last updated 26 August 2026". */
    updated?: string;
    intro?: ReactNode;
    sections: ProseSection[];
    children: ReactNode;
}) {
    const active = useActiveSection(sections);

    return (
        // No reveal wiring here either — `lib/routeReveal` owns it, on arrival and
        // on scroll, for every page.
        //
        // The `lg:sticky` contents list is the reason this block used to run its
        // own Motion fade: a `filter` on any ancestor of a sticky element makes
        // that ancestor the containing block, and the list would stop sticking and
        // scroll away with the text. The engine handles that case itself — `blurs()`
        // returns false for a `sticky` or `fixed` element, so the list arrives on
        // opacity and y alone while the article beside it gets the blur.
        <div className="w-full">
            <header className="mb-10 max-w-[720px]">
                <SplitHeadline className="text-hero-lg font-semibold tracking-tight text-ink sm:text-hero-xl">
                    {title}
                </SplitHeadline>
                {updated && (
                    <p data-reveal="kicker" className="mt-3 text-micro text-ink-faint">
                        {updated}
                    </p>
                )}
                {intro && <p className="mt-4 text-body-lg text-ink-3">{intro}</p>}
            </header>

            <div className="flex flex-col gap-10 lg:flex-row lg:gap-14">
                <Contents sections={sections} active={active} />
                <article className="min-w-0 flex-1 space-y-12 lg:max-w-[760px]">{children}</article>
            </div>
        </div>
    );
}

/**
 * The contents list. Anchor links rather than buttons with a scroll handler:
 * an anchor is focusable, shows its target in the status bar, opens in a new
 * tab if that is what the reader wants, and still scrolls smoothly because
 * `scroll-behavior` is set on the document. `aria-current` is what tells a
 * screen-reader user which section they are in — the colour alone does not.
 */
function Contents({ sections, active }: { sections: ProseSection[]; active: string }) {
    return (
        <nav
            aria-label="On this page"
            className="shrink-0 lg:sticky lg:top-24 lg:h-fit lg:w-[240px]"
        >
            <p className="mb-4 text-micro font-semibold uppercase tracking-wider text-ink-faint">
                On this page
            </p>
            <ul className="flex flex-col gap-1 border-l border-line pl-4 lg:pl-5">
                {sections.map(({ id, label }) => {
                    const isActive = active === id;
                    return (
                        <li key={id}>
                            <a
                                href={`#${id}`}
                                aria-current={isActive ? 'true' : undefined}
                                className={`-ml-4 block rounded-lg px-2 py-1.5 text-body-sm transition-colors duration-200 lg:-ml-5 ${
                                    isActive
                                        ? 'font-medium text-accent'
                                        : 'text-ink-3 hover:text-ink'
                                }`}
                            >
                                {label}
                            </a>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}

/**
 * One numbered section. The number is in the markup rather than a CSS counter
 * so that copying the page as text keeps it, and so a page can skip or reorder
 * sections without the numbering silently disagreeing with the contents list.
 */
export function Section({
    id,
    n,
    title,
    children,
}: {
    id: string;
    n: number;
    title: string;
    children: ReactNode;
}) {
    return (
        <section id={id} className="scroll-mt-24">
            <h2 className="mb-5 text-headline-section font-semibold tracking-tight text-ink">
                <span className="mr-2 text-ink-faint tabular-nums">{n}.</span>
                {title}
            </h2>
            <div className="space-y-4 text-body-base leading-relaxed text-ink-3">{children}</div>
        </section>
    );
}

/** A bulleted list in the body voice. */
export function ProseList({ children }: { children: ReactNode }) {
    return <ul className="ml-1 list-outside list-disc space-y-2 pl-4">{children}</ul>;
}

/** An inline term in a list item: the label, then the explanation. */
export function Term({ children }: { children: ReactNode }) {
    return <strong className="font-semibold text-ink">{children}</strong>;
}

/**
 * A boxed aside for the one or two claims on a policy page that a reader is
 * actually looking for — what happens to their camera, what a cookie is used
 * for. Tone-washed rather than plain-carded so it reads as a pull-out and not
 * as the start of a new section.
 */
export function Callout({
    icon: Icon,
    title,
    tone = 'accent',
    children,
}: {
    icon: LucideIcon;
    title: string;
    tone?: 'accent' | 'success' | 'warn';
    children: ReactNode;
}) {
    const TONES = {
        accent: { box: 'bg-accent/[0.06] border-accent/20', fg: 'text-accent' },
        success: { box: 'bg-success/[0.06] border-success/20', fg: 'text-success' },
        warn: { box: 'bg-warn/[0.06] border-warn/20', fg: 'text-warn' },
    } as const;
    const { box, fg } = TONES[tone];

    return (
        <div className={`rounded-2xl border p-5 sm:p-6 ${box}`}>
            <div className="flex items-start gap-4">
                <Icon aria-hidden="true" className={`mt-0.5 size-5 shrink-0 ${fg}`} />
                <div>
                    <h3 className="mb-2 text-label-bold font-semibold text-ink">{title}</h3>
                    <div className="space-y-3 text-body-base leading-relaxed text-ink-3">
                        {children}
                    </div>
                </div>
            </div>
        </div>
    );
}
