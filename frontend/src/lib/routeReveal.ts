/**
 * Blur-to-clear content reveal — the content half of a route transition, and the
 * same effect again on scroll.
 *
 * Ported from an earlier standalone page-transition demo's `revealChildren` / `exitChildren`,
 * which is the build the timings were signed off on, and kept numerically
 * identical: every number below is one of that file's bases times a feel
 * multiplier. Three deliberate departures, each recorded where it happens — a
 * grid is not blurred as well as its cards, blur is trimmed on very large boxes,
 * and anything below the fold waits for the scroll instead of animating
 * off-screen.
 *
 * Deliberately not Motion. Motion animates `filter` from JS: one style write per
 * frame on the main thread, which re-rasterises a blurred layer every frame. With
 * a dashboard's worth of cards that is the entire frame budget, and it is what
 * made the first cut of this feel heavy. The Web Animations API hands
 * `opacity`/`transform`/`filter` to the compositor, and it costs no React state,
 * no re-render and no component per revealed element — which is also why this can
 * cover every block on a page instead of only the ones someone wrapped by hand.
 */

export type RouteFeel = 'cinematic' | 'relaxed';

interface FeelToken {
    /** Scales every duration. */
    mul: number;
    /** Scales travel and blur radius — a long move over a short distance drifts. */
    amp: number;
    /** The empty beat between the outgoing page leaving and the incoming arriving. */
    gap: number;
    /** Flatter as it gets longer: a snappy curve merely stretched reads as sluggish. */
    ease: string;
}

/** Feel presets, verbatim from the demo. `cinematic` is what ships. */
export const FEEL: Record<RouteFeel, FeelToken> = {
    cinematic: { mul: 2.2, amp: 1.5, gap: 70, ease: 'cubic-bezier(0.16,1,0.3,1)' },
    relaxed: { mul: 1.55, amp: 1.25, gap: 30, ease: 'cubic-bezier(0.32,0.72,0,1)' },
};

/**
 * The curve a *departure* rides, and the reason the transition no longer flashes.
 *
 * `FeelToken.ease` — `cubic-bezier(0.16,1,0.3,1)` — is an ease-*out*: it spends
 * most of its travel in the first fifth of its duration. That is exactly right for
 * something arriving, and it was also being used for everything leaving, which is
 * a different thing entirely. Run 1 → 0 on it and the outgoing content sheds about
 * 80% of its opacity in the first 90ms; the incoming content is still holding at
 * zero behind its own lead at that instant. So for two or three frames around
 * t ≈ 100ms there was almost nothing on screen — measured, the outgoing content
 * was at ~0.02 — and what showed through the hole was `bg-page` and the aurora
 * behind it. A near-blank frame between two lit ones is seen as a flash of the
 * background, which is precisely how it was reported.
 *
 * So departures get their own curve: `ease-in`, which holds and then goes. The
 * outgoing page is still at ~0.88 of its ink at 60ms and ~0.62 at 120ms, by which
 * time the incoming half is climbing, and the sum of the two never drops below
 * ~0.78 for the whole transition. Nothing else changes — every duration, blur
 * radius, lift and scale is the number that was signed off.
 */
const EXIT_EASE = 'cubic-bezier(0.42, 0, 1, 1)';

/** Unscaled bases (ms / px). Every shipped number is one of these × a feel. */
const BASE = {
    containerOut: 150, // ×2.2 = 330ms
    containerIn: 280, // ×2.2 = 616ms
    blur: 8, // ×1.5 amp = 12px at weight 1
    lift: 12, // ×1.5 amp = 18px at weight 1
    lead: 40, // ×2.2 =  88ms before the first block resolves
    step: 55, // ×2.2 = 121ms block to block
    word: 34, // ×2.2 =  75ms word to word inside a headline
    gridLead: 60, // ×2.2 = 132ms before the first card in a grid
    gridStep: 38, // ×2.2 =  84ms card to card
    exitBlur: 5, // ×1.5 = 7.5px
    exitLift: 4, // ×1.5 = 6px
} as const;

/** What an element is, which sets how far it travels and how hard it blurs. */
const WEIGHT = { headline: 1.35, block: 1, card: 0.9, stage: 0.85, kicker: 0.7 } as const;
export type RevealRole = keyof typeof WEIGHT;

/** Reduced motion: the route container's crossfade is the whole effect. */

/**
 * Ceilings. The walk is bounded so a long feed cannot turn one navigation into
 * two hundred composited layers: past the cap the rest of the page simply
 * arrives with the container, which is invisible below the fold anyway.
 */
const MAX_TARGETS = 30;
const MAX_DEPTH = 6;
/** Past this, a container is one block rather than a list of items. */
const MAX_FANOUT = 12;
/**
 * Blur is priced per pixel of the layer it rasterises, so a full-width hero at
 * 12px costs many times a card at the same radius. Above this area the radius is
 * scaled down by the square root of the overshoot — the brief's instruction, in
 * the same words: reduce the blur radius before reducing the duration.
 */
const REF_AREA = 700_000;

/**
 * Tags that paint their own content, so the walk stops and animates them rather
 * than their children. `header` and `div`/`section` are absent on purpose: those
 * are usually pure layout, and descending is what lets a headline's words and a
 * grid's cards get their own turn.
 */
const LEAF = new Set([
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'SPAN', 'A', 'BUTTON', 'IMG', 'SVG',
    'CANVAS', 'VIDEO', 'IFRAME', 'LABEL', 'INPUT', 'TEXTAREA', 'SELECT', 'PRE',
    'BLOCKQUOTE', 'FIGURE', 'TABLE', 'HR', 'FOOTER', 'LI', 'DD', 'DT',
]);

/** Surfaces whose own frame budget must not be spent on a blur. */
const STAGE = 'canvas, video, iframe';

const els = (parent: Element): HTMLElement[] =>
    Array.prototype.filter.call(parent.children, (n: Element) => n instanceof HTMLElement) as HTMLElement[];

/**
 * Does this box draw anything of its own? A card with a background, a border or a
 * shadow is a thing that arrives; a bare `div` used for spacing is not, and
 * revealing it instead of its children is how the first cut ended up animating
 * "only the text" — one giant wrapper resolving, with everything inside it along
 * for the ride.
 */
function paints(el: HTMLElement, cs: CSSStyleDeclaration): boolean {
    if (LEAF.has(el.tagName)) return true;
    if (cs.backgroundImage !== 'none') return true;
    if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') return true;
    if (cs.boxShadow !== 'none') return true;
    return (
        cs.borderTopWidth !== '0px' ||
        cs.borderRightWidth !== '0px' ||
        cs.borderBottomWidth !== '0px' ||
        cs.borderLeftWidth !== '0px'
    );
}

/**
 * A grid or a multi-child flex *row*: its children are peers, side by side, and
 * get card timing.
 *
 * The direction test is the whole point, and its absence was the bug behind "the
 * transition is only applied to some elements". `flex flex-col` is this codebase's
 * page-layout idiom — `PageShell`'s own root is `flex flex-col` holding `<main>`
 * and `<footer>` — and treating any multi-child flex container as a track meant
 * every page collapsed into two enormous cards: one slab for all of the content
 * and one for the footer. A column stack is layout, so the walk descends through
 * it and each child gets its own block turn.
 *
 * A grid is a track only once it has resolved to more than one column. Tailwind's
 * `grid gap-4 md:grid-cols-3` is a single column below `md`, where it is a
 * vertical stack like any other and its children deserve block timing, not the
 * grid's tighter card stagger.
 */
function isTrack(cs: CSSStyleDeclaration, count: number): boolean {
    if (count < 2) return false;
    if (cs.display === 'grid' || cs.display === 'inline-grid') {
        // The computed value is the used track list — "320px 320px 320px" for
        // three columns, one length for one column, `none` for an implicit grid.
        return cs.gridTemplateColumns.trim().split(/\s+/).length > 1;
    }
    if (cs.display === 'flex' || cs.display === 'inline-flex') {
        return cs.flexDirection === 'row' || cs.flexDirection === 'row-reverse';
    }
    return false;
}

/**
 * Whether a blur is safe here. Three cases where it is not, and all three were
 * live bugs before they were rules:
 *  - a `sticky` or `fixed` descendant stops sticking under a filtered ancestor,
 *    because a filter makes a containing block;
 *  - a canvas, video or iframe is the most expensive thing on the page to
 *    re-rasterise, and is exactly what these pages are for;
 *  - `data-reveal="plain"` is the manual form of the same escape hatch.
 */
function blurs(el: HTMLElement, cs: CSSStyleDeclaration): boolean {
    if (el.dataset.reveal === 'plain') return false;
    if (cs.position === 'sticky' || cs.position === 'fixed') return false;
    if (el.matches(STAGE) || el.querySelector(STAGE)) return false;
    return true;
}

/** How far below the fold still counts as "arriving with the page". */
const FOLD_SLACK = 120;

/**
 * The box an element actually scrolls inside, or `null` when that is the document.
 *
 * Two of this app's pages do not scroll the document at all. `DictionaryPage` is a
 * `fullHeight` shell: the window never scrolls, and the word list moves inside
 * `<div className="flex-1 min-h-0 overflow-y-auto">`. Every piece of scroll logic
 * below used to assume the viewport — the fold test compared against
 * `window.innerHeight`, and the observer was rooted at the viewport — so rows sitting
 * a thousand pixels down inside a 600px-tall pane measured as *on screen*, animated
 * where nobody could see them, and then never animated again when they were scrolled
 * to. That is "there is no transition when scrolling the dictionary", and it is a
 * measurement bug rather than a missing feature.
 *
 * `overflow: hidden` is deliberately not a scroller: `PageShell`'s `fullHeight` root
 * is `overflow-hidden`, and it clips rather than scrolls — treating it as a scrollport
 * would put the fold at the bottom of the window, which is where it already is.
 */
function scrollerOf(el: HTMLElement): HTMLElement | null {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const oy = getComputedStyle(p).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && p.clientHeight > 0) return p;
    }
    return null;
}

/** The y past which content waits for a scroll, in whichever box it scrolls in. */
function foldFor(el: HTMLElement): number {
    const s = scrollerOf(el);
    return (s ? Math.min(window.innerHeight, s.getBoundingClientRect().bottom) : window.innerHeight) + FOLD_SLACK;
}

/** A headline's own weight, or a plain block. `kicker` is opt-in via markup. */
const roleFor = (el: HTMLElement): RevealRole =>
    el.tagName === 'H1' || el.tagName === 'H2' ? 'headline'
        : el.matches(STAGE) || el.querySelector(STAGE) ? 'stage'
            : 'block';

type Slot =
    /** A headline already split into word spans by `SplitHeadline`. */
    | { kind: 'words'; words: HTMLElement[] }
    /** One block, on its own turn. */
    | { kind: 'block'; el: HTMLElement; role: RevealRole }
    /** A grid or flex track: the children take turns, the track itself never animates. */
    | { kind: 'track'; cards: HTMLElement[] };

/**
 * Where the walk actually starts.
 *
 * `playEnter`/`playExit` are handed the *route container* — the one element
 * `AnimatePresence` keys on — and between it and the page's real content sit two
 * boxes that must never be candidates themselves: the container (which is being
 * scaled and faded by Motion at the same moment) and the page's own root.
 *
 * The page root is the one that bit. `LandingPage`'s root carries `bg-page`, so
 * `paints()` is true for it and the walk stopped there: one block, the entire
 * landing page resolving as a single slab. Every page marks its root
 * `data-reveal-root`, so that element is descended through unconditionally and the
 * depth budget starts at the content rather than two wrappers in.
 */
const startAt = (root: HTMLElement): HTMLElement =>
    (root.matches('[data-reveal-root]') ? root : root.querySelector<HTMLElement>('[data-reveal-root]')) ?? root;

/**
 * Walk a page into an ordered list of things to reveal.
 *
 * The walk descends through boxes that draw nothing — that is the whole answer to
 * "only the text animated": a page's real content is usually three or four
 * layout `div`s down, and revealing the outermost one animates a single slab.
 * It stops at anything that paints, at `MAX_DEPTH`, and once `MAX_TARGETS` things
 * have been found.
 *
 * Anything already carrying an inline `opacity` or `transform` is left alone: that
 * is another animation's element (a page's own `whileInView` reveal), and driving
 * it from two places is how it ends up stuck half-faded.
 */
function flatten(root: HTMLElement, deferred: HTMLElement[], skipWatched = false): Slot[] {
    const slots: Slot[] = [];

    const walk = (parent: HTMLElement, depth: number, fold: number): void => {
        for (const el of els(parent)) {
            if (slots.length >= MAX_TARGETS) return;
            if (el.dataset.reveal === 'none' || el.hidden) continue;
            // A watched list belongs to `watch()`, which drives its children one by
            // one as they arrive. Animating the container here as well would fade
            // the whole feed in over the top of them.
            if (skipWatched && el.dataset.revealWatch !== undefined) continue;

            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            if (el.style.opacity !== '' || el.style.transform !== '') continue;

            const rect = el.getBoundingClientRect();
            if (rect.width < 1 || rect.height < 1) continue;
            // Below the fold: it waits for the scroll rather than playing to an
            // empty room, which is also how a long page stays cheap.
            if (rect.top > fold) {
                deferred.push(el);
                continue;
            }

            // Words before the explicit role, and that order is load-bearing.
            // `SplitHeadline` marks its heading `data-reveal="headline"` *and*
            // pre-splits it into word spans, and `'headline' in WEIGHT` is true —
            // so with the role tested first every headline on the site was pushed
            // as a single block and the per-word choreography, the most visible
            // thing the demo does, never ran once.
            const words = el.querySelectorAll<HTMLElement>(':scope > [aria-hidden="true"] > [data-word]');
            if (words.length > 0) {
                slots.push({ kind: 'words', words: Array.from(words) });
                continue;
            }

            // A stop, not a descent. `plain` marks a box holding live controls — a
            // tab switcher with a travelling indicator, a search field with a
            // popover — and a `sticky`/`fixed` box stops sticking under a filtered
            // ancestor. Both arrive as one block with no blur, which is what
            // `blurs()` already returns for them; descending instead would put the
            // blur on their children, which is the same bug one level down.
            if (el.dataset.reveal === 'plain' || cs.position === 'sticky' || cs.position === 'fixed') {
                slots.push({ kind: 'block', el, role: 'block' });
                continue;
            }

            const explicit = el.dataset.reveal as RevealRole | undefined;
            if (explicit && explicit in WEIGHT) {
                slots.push({ kind: 'block', el, role: explicit });
                continue;
            }

            const kids = els(el);
            if (depth < MAX_DEPTH && kids.length > 0 && !paints(el, cs)) {
                // A scrollport resets the fold for everything inside it: the bottom
                // of the pane, not the bottom of the window.
                const oy = cs.overflowY;
                const inner =
                    (oy === 'auto' || oy === 'scroll') && el.clientHeight > 0
                        ? Math.min(fold, rect.bottom + FOLD_SLACK)
                        : fold;
                // `MAX_FANOUT` is a ceiling on *tracks* only: a grid of forty
                // cards arrives as one thing rather than forty layers. It used to
                // gate the descent as well, which meant a `<main>` holding
                // thirteen sections became a single block — the ceiling has to
                // bound how many things animate at once, not how deep the walk is
                // allowed to look for them. Depth, the fold and `MAX_TARGETS`
                // already bound the descent.
                if (!isTrack(cs, kids.length) || kids.some(holdsHeadline)) {
                    walk(el, depth + 1, inner);
                    continue;
                }
                if (kids.length <= MAX_FANOUT) {
                    // Same "someone else owns this" rule as the loop above: a card
                    // already carrying an inline `opacity`/`transform` belongs to
                    // another animation, and the track branch would otherwise
                    // hand it to a second driver without ever looking at it.
                    const free = kids.filter((k) => k.style.opacity === '' && k.style.transform === '');
                    if (free.length > 1) {
                        slots.push({ kind: 'track', cards: free });
                        continue;
                    }
                }
            }

            slots.push({ kind: 'block', el, role: roleFor(el) });
        }
    };

    walk(startAt(root), 0, window.innerHeight + FOLD_SLACK);
    return slots;
}

/**
 * Does this box contain a pre-split headline?
 *
 * `PageHeading`'s title row is `flex flex-col sm:flex-row`, which at `sm` and up is
 * a flex *row* — so `isTrack` was true for it and every page that uses `PageHeading`
 * had its `<h1>` swallowed into a two-card track: the whole heading block arrived as
 * one slab and the per-word choreography, the most visible part of the effect, never
 * ran on any of them. A row holding a headline is a heading with something beside
 * it, not a track of peers, so the walk descends and the words get their turn.
 */
const holdsHeadline = (el: HTMLElement): boolean =>
    el.dataset.reveal === 'headline' || el.querySelector('[data-reveal="headline"]') !== null;

const round = (n: number): number => Math.round(n * 100) / 100;

/**
 * The demo's duration, which is per-weight rather than flat: a headline resolves
 * over 781ms and a kicker over 712ms at cinematic. Shipping one flat number for
 * everything is what made this read faster and less smooth than the demo it was
 * ported from — the flat value in the first cut was the kicker's.
 */
const durationFor = (w: number, mul: number): number => BASE.containerIn * mul * 1.15 * (0.9 + 0.15 * w);

/**
 * Promised to the compositor for the length of one animation and withdrawn the
 * moment it ends — `will-change` left on an element keeps a layer alive for the
 * life of the page, which is a cost paid on every later scroll and hover.
 * Removed with a real property delete, so nothing is left behind.
 */
function release(el: HTMLElement): void {
    el.style.willChange = '';
    el.style.opacity = '';
    if (el.getAttribute('style') === '') el.removeAttribute('style');
}

/**
 * One element resolving. Nothing is written to `element.style` for the animation
 * itself: `fill: 'backwards'` covers the delay, and when it finishes the effect is
 * removed, so the element is left holding no `filter` at all rather than a
 * zero-radius blur — which is still a filter, still a containing block and still a
 * composited layer.
 */
function enter(el: HTMLElement, w: number, delay: number, f: FeelToken, out: Animation[]): void {
    const cs = getComputedStyle(el);
    const soft = blurs(el, cs);
    const from: Keyframe = { opacity: 0, transform: `translateY(${round(BASE.lift * f.amp * w)}px)` };
    const to: Keyframe = { opacity: 1, transform: 'translateY(0px)' };

    if (soft) {
        // Blur is priced per pixel of the layer it rasterises, so a hero-sized box
        // at a card's radius is the single most expensive frame on the page. The
        // radius sheds; the duration does not, so the choreography is unchanged.
        const rect = el.getBoundingClientRect();
        const trim = Math.min(1, Math.sqrt(REF_AREA / Math.max(1, rect.width * rect.height)));
        from.filter = `blur(${round(BASE.blur * f.amp * w * Math.max(0.45, trim))}px)`;
        to.filter = 'blur(0px)';
    }

    el.style.willChange = soft ? 'opacity, transform, filter' : 'opacity, transform';
    const anim = el.animate([from, to], {
        duration: durationFor(w, f.mul),
        delay,
        easing: f.ease,
        fill: 'backwards',
    });
    anim.finished.then(() => release(el), () => release(el));
    out.push(anim);
}

/** Hand each slot its turn. The index is fractional, exactly as in the demo. */
function runSlots(slots: Slot[], f: FeelToken, out: Animation[], lead: number): void {
    let i = 0;
    for (const slot of slots) {
        const at = lead + i * f.mul * BASE.step;
        if (slot.kind === 'words') {
            const step = BASE.word * f.mul;
            slot.words.forEach((word, k) => enter(word, WEIGHT.headline, at + k * step, f, out));
            // A long headline is not worth its word count in blocks, or the
            // paragraph under it would arrive a second later.
            i += Math.max(1, slot.words.length * 0.28);
            continue;
        }
        if (slot.kind === 'track') {
            // Departure from the demo: it blurs the grid *and* its cards, which is
            // the parent-and-child blur its own notes warn against — two layers for
            // one visual result. Only the cards animate; their delays are the
            // demo's to the millisecond.
            const base = at + BASE.gridLead * f.mul;
            const step = BASE.gridStep * f.mul;
            slot.cards.forEach((card, j) => enter(card, WEIGHT.card, base + j * step, f, out));
            i += 1.6;
            continue;
        }
        enter(slot.el, WEIGHT[slot.role], at, f, out);
        i += 1;
    }
}

/** One element leaving. No stagger: outgoing content in reverse order reads as a rewind. */
function leave(el: HTMLElement, duration: number, f: FeelToken, out: Animation[]): void {
    const cs = getComputedStyle(el);
    const soft = blurs(el, cs);
    const from: Keyframe = { opacity: 1, transform: 'translateY(0px)' };
    const to: Keyframe = { opacity: 0, transform: `translateY(${round(-BASE.exitLift * f.amp)}px)` };

    if (soft) {
        const rect = el.getBoundingClientRect();
        const trim = Math.min(1, Math.sqrt(REF_AREA / Math.max(1, rect.width * rect.height)));
        from.filter = 'blur(0px)';
        to.filter = `blur(${round(BASE.exitBlur * f.amp * Math.max(0.45, trim))}px)`;
    }

    el.style.willChange = soft ? 'opacity, transform, filter' : 'opacity, transform';
    // Held, not released: the page is mid-exit and must stay gone until it is
    // unmounted, which `AnimatePresence` does when the container's own exit
    // resolves — a little after this one finishes.
    const anim = el.animate([from, to], { duration, easing: EXIT_EASE, fill: 'forwards' });
    anim.finished.then(
        () => { el.style.willChange = ''; },
        () => release(el),
    );
    out.push(anim);
}

export interface RevealHandle {
    /** Interrupt: effects are removed, so elements land wherever CSS says they are. */
    cancel(): void;
}

const NOOP: RevealHandle = { cancel() {} };

const supported = (): boolean =>
    typeof window !== 'undefined' && typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';

/**
 * How long the content half of an entrance runs for, from the moment `playEnter` is
 * called to the moment the first block has finished resolving.
 *
 * `RouteTransition` needs it to know when the transition is actually over. It was
 * standing the ambient animations back up on the frame the *container's* entrance
 * ended — 616ms — while the content was still 250ms from being sharp, so the aurora
 * and the drifting orbs came back to full rate and competed for the frame budget
 * during the most expensive part of the reveal. The blocks further down the page run
 * later still; this is the first one, which is the one being looked at.
 */
export const revealSpan = ({ feel = 'cinematic', reduced = false }: RevealOpts = {}): number =>
    reduced ? 0 : BASE.lead * FEEL[feel].mul + durationFor(WEIGHT.headline, FEEL[feel].mul);

export interface RevealOpts {
    feel?: RouteFeel;
    reduced?: boolean;
    /**
     * Arm the scroll reveal but skip the entrance. Used for the first page of a
     * session, which is not a navigation and should be still on arrival — but
     * whose below-the-fold content should still behave like every other page's.
     */
    scrollOnly?: boolean;
    /**
     * Extra milliseconds in front of the content lead.
     *
     * The incoming page is mounted at the *start* of a transition now, while the
     * outgoing one is still on screen leaving, so that React pays its mount cost
     * behind a page the reader can still see instead of behind an empty frame.
     * That means the moment this runs is no longer the moment the page becomes
     * visible: the container's own entrance is held back by the outgoing page's
     * exit, and the content has to be held back by the same amount or it would
     * resolve behind a page that has not left yet.
     */
    offset?: number;
    /**
     * Override the feel's empty beat (`FeelToken.gap`) in front of the content.
     *
     * The beat is part of a fade-through: the old page has gone, nothing happens
     * for a moment, the new one begins. When the two pages are dissolved into
     * each other instead there is no empty moment to sit in, and paying 70ms for
     * one anyway puts the content behind its own container by that much. `0`
     * here is what keeps the two halves landing together.
     */
    gap?: number;
}

/**
 * Reveal a page's content. Returns a handle whose `cancel()` is the interrupt
 * path: a second navigation part-way through drops every effect, which leaves each
 * element at its resting CSS value rather than frozen half-blurred.
 *
 * Under reduced motion this does nothing at all, on purpose. The route container's
 * crossfade already communicates that the page changed, and the honest reduced
 * form of "content resolves into focus" is content that is simply in focus.
 */
export function playEnter(
    root: HTMLElement,
    { feel = 'cinematic', reduced = false, scrollOnly = false, offset = 0, gap }: RevealOpts = {},
): RevealHandle {
    if (reduced || !supported()) return NOOP;
    const f = FEEL[feel];
    const anims: Animation[] = [];
    const deferred: HTMLElement[] = [];
    const slots = flatten(root, deferred, true);
    // Measured from this call, which is the moment the page mounted — so the
    // wait on the outgoing page (`offset`) and the beat after it (`gap`, the
    // feel's own unless overridden) are both paid here, or the content would
    // start resolving ahead of the container it lives in.
    const lead = offset + (gap ?? f.gap) + BASE.lead * f.mul;
    if (!scrollOnly) runSlots(slots, f, anims, lead);
    const scroll = observe(deferred, f);
    // Queried rather than collected by the walk, because the walk cannot reach some
    // of them: `DictionaryPage`'s list is inside an `<aside>` that paints, so the
    // walk correctly stops one level above it. A watched list is found wherever it is.
    const lists = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal-watch]')).map((el) =>
        watch(el, f, scrollOnly ? 0 : lead),
    );
    return {
        cancel() {
            for (const a of anims) a.cancel();
            scroll.cancel();
            for (const l of lists) l.cancel();
        },
    };
}

/**
 * Blur the outgoing page's content out, all together, over ~85% of the container's
 * own exit — so the content has gone before the container has, and the two halves
 * do not both land on the same frame.
 */
export function playExit(root: HTMLElement, { feel = 'cinematic', reduced = false }: RevealOpts = {}): RevealHandle {
    if (reduced || !supported()) return NOOP;
    const f = FEEL[feel];
    const anims: Animation[] = [];
    const duration = BASE.containerOut * f.mul * 0.85;
    for (const slot of flatten(root, [])) {
        const targets = slot.kind === 'words' ? slot.words : slot.kind === 'track' ? slot.cards : [slot.el];
        for (const el of targets) leave(el, duration, f, anims);
    }
    return {
        cancel() {
            for (const a of anims) a.cancel();
        },
    };
}

/**
 * The same reveal, on scroll, for everything that was below the fold when the page
 * arrived. Recursive: a section that comes into view reveals its own children, and
 * whatever is still further down is handed to a fresh observer rather than being
 * animated where nobody can see it.
 *
 * The failsafe matters more than it looks. These elements are held at zero opacity
 * by an inline style, so an element that never intersects — inside a pane that
 * does not scroll, or revealed by a filter rather than by scrolling — would stay
 * invisible. After 6s everything still pending is simply shown.
 */
function observe(items: HTMLElement[], f: FeelToken): RevealHandle {
    if (items.length === 0 || typeof IntersectionObserver === 'undefined') return NOOP;

    // One observer per scrollport. An `IntersectionObserver` measures against a
    // single root, and a page can hand this function a mix: a section below the
    // window's fold and a row below the bottom of a pane. Rooting a pane's rows at
    // the viewport reports them as visible immediately — they are, in the sense that
    // their coordinates fall inside the window — and they resolve behind their own
    // scroll container's clip, seen by nobody.
    const groups = new Map<HTMLElement | null, HTMLElement[]>();
    for (const el of items) {
        const key = scrollerOf(el);
        const list = groups.get(key);
        if (list) list.push(el);
        else groups.set(key, [el]);
    }
    if (groups.size > 1) {
        const parts = Array.from(groups, ([root, list]) => observeIn(list, f, root));
        return {
            cancel() {
                for (const p of parts) p.cancel();
            },
        };
    }
    return observeIn(items, f, groups.keys().next().value ?? null);
}

function observeIn(items: HTMLElement[], f: FeelToken, root: HTMLElement | null): RevealHandle {
    const anims: Animation[] = [];
    const nested: RevealHandle[] = [];
    const pending = new Set(items);
    for (const el of items) el.style.opacity = '0';

    const show = (el: HTMLElement, delay: number): void => {
        pending.delete(el);
        el.style.opacity = '';
        const more: HTMLElement[] = [];
        // Same rule as the entrance walk: a box that draws nothing is layout, so
        // its children are what arrive. `flatten` bounds itself on depth, the fold
        // and `MAX_TARGETS`, so there is no fanout gate here either.
        const slots = els(el).length > 0 && !paints(el, getComputedStyle(el)) ? flatten(el, more) : [];
        if (slots.length === 0) enter(el, WEIGHT[roleFor(el)], delay, f, anims);
        else runSlots(slots, f, anims, delay);
        if (more.length > 0) nested.push(observe(more, f));
    };

    const io = new IntersectionObserver(
        (entries) => {
            let k = 0;
            for (const entry of entries) {
                const el = entry.target as HTMLElement;
                if (!entry.isIntersecting || !pending.has(el)) continue;
                io.unobserve(el);
                show(el, k++ * BASE.gridStep * f.mul);
            }
            if (pending.size === 0) io.disconnect();
        },
        // Enters slightly *after* the top edge crosses, so a block is not resolving
        // while it is still under the header.
        { root, rootMargin: '0px 0px -8% 0px', threshold: 0 },
    );
    for (const el of items) io.observe(el);

    const failsafe = window.setTimeout(() => {
        io.disconnect();
        for (const el of Array.from(pending)) show(el, 0);
    }, 6000);

    return {
        cancel() {
            window.clearTimeout(failsafe);
            io.disconnect();
            for (const el of Array.from(pending)) release(el);
            for (const a of anims) a.cancel();
            for (const n of nested) n.cancel();
        },
    };
}

/** A batch of arrivals is coalesced over this long, so one render is one wave. */
const WATCH_DEBOUNCE = 80;
/** How many arrivals resolve at once; the rest wait for the scroll. */
const WATCH_BURST = 8;
/** Hard ceiling on how many arrivals one list may hold pending at zero opacity. */
const WATCH_MAX = 160;

/**
 * Arrivals we are holding at zero opacity, so `uncloak` can tell our inline
 * `opacity` from somebody else's.
 *
 * A `WeakSet` rather than a `data-` attribute: this is written in a
 * `MutationObserver` callback, and setting an attribute inside one queues another
 * record — harmless here (the observer only watches `childList`) but the kind of
 * thing that becomes a loop the moment the observer's options change.
 */
const CLOAKED = new WeakSet<HTMLElement>();

/**
 * Hide an arrival before the browser has a chance to paint it.
 *
 * This is the fix for "the posts gets flashed and loaded instanously instead of
 * following the transtion", and the whole of it is *when* it runs. A
 * `MutationObserver` callback is delivered at the microtask checkpoint at the end
 * of the task React committed in — after the nodes are in the document, before the
 * frame is painted. The callback used to only push to `queue` and let
 * `WATCH_DEBOUNCE` decide when to look at it, which spends that one opportunity:
 * for the ~5 frames until `flush`, a freshly fetched feed is on screen at full
 * opacity, and then `enter()` snaps it back to zero to animate it in. The reader
 * sees the posts arrive, blink out and arrive again — reported, accurately, as
 * flashing and as loading "instanously" rather than transitioning.
 *
 * So the decision to hide is taken in the callback and the decision of *how to
 * reveal* still waits for the debounce, which is what keeps one render one wave.
 * Nothing here reads layout — no `getComputedStyle`, no rect — because this runs
 * inside React's commit and a forced reflow there is paid on every insertion.
 *
 * Two exclusions. An element already carrying an inline `opacity` or `transform`
 * belongs to another animation. And a nested `[data-reveal-watch]` container is
 * never animated as a unit — `run` hands it to its own `watch` — so hiding it
 * would leave the container itself at zero opacity with its children animating
 * invisibly inside it.
 */
function cloak(el: HTMLElement): void {
    if (el.dataset.revealWatch !== undefined || el.dataset.reveal === 'none') return;
    if (el.style.opacity !== '' || el.style.transform !== '') return;
    CLOAKED.add(el);
    el.style.opacity = '0';
}

/**
 * Release a cloak, leaving anything we did not set alone.
 *
 * Called on the whole batch at the top of `run`, before `claimable` sees it, so
 * that the rest of this file works on elements with no inline opacity exactly as
 * it did before the cloak existed — and, more importantly, so that an arrival the
 * cloak caught but the reveal then *declines* (removed again, `display: none`,
 * still zero-sized at flush time) cannot be left invisible for the life of the
 * page. Whatever does get revealed is hidden again in the same task, by `enter`'s
 * `fill: 'backwards'` or by `observeIn`, neither of which allows a paint in
 * between.
 */
function uncloak(el: HTMLElement): void {
    if (CLOAKED.delete(el)) {
        el.style.opacity = '';
        if (el.getAttribute('style') === '') el.removeAttribute('style');
    }
}

/** Is this element free for us to animate, and worth animating? */
function claimable(el: HTMLElement): boolean {
    if (!el.isConnected || el.hidden || el.dataset.reveal === 'none') return false;
    if (el.style.opacity !== '' || el.style.transform !== '') return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 1 && rect.height >= 1;
}

/**
 * A list whose children arrive after the page has.
 *
 * The walk in `flatten` runs once, at the instant the route container is attached,
 * and it can only reveal what is in the document at that instant. `CommunityPage`
 * fetches its feed — `api.get('/posts/')` — so at that instant the feed holds one
 * loading card and nothing else. Everything the page is actually *for* is inserted a
 * few hundred milliseconds later, by which time the reveal has finished and moved
 * on. That is exactly the report: "in community the blurry effect isn't applied
 * except for the container of making the post" — the composer is the only thing on
 * that page that exists early enough to be seen. `DictionaryPage`'s rows have the
 * same shape, and so does its "Show 50 more".
 *
 * So the container is watched instead of walked. Whatever is already there is
 * classified now; whatever appears later is classified when it appears, on the same
 * two rules the entrance uses — what is inside the visible band resolves, and what is
 * past the fold is handed to `observe` and waits for the scroll. Which is also where
 * the scroll reveal on both of those pages comes from: it is the same mechanism, and
 * it covers "Show more" and filter renders as well as the first load.
 *
 * Opt-in via `data-reveal-watch`, never inferred. A `MutationObserver` that animated
 * every insertion anywhere on the page would animate a toast, a dropdown, a
 * validation message and every tick of a live counter.
 */
function watch(container: HTMLElement, f: FeelToken, lead: number): RevealHandle {
    if (typeof MutationObserver === 'undefined') return NOOP;

    const anims: Animation[] = [];
    const nested: RevealHandle[] = [];
    /** Nested watches, paired with their element so dead ones can be pruned. */
    const subs: { el: HTMLElement; handle: RevealHandle }[] = [];
    let queue: HTMLElement[] = [];
    let timer = 0;
    let held = 0;

    /**
     * Hand a nested watched container to its own `watch`, at most once.
     *
     * Pruning first is what stops observers accumulating: changing
     * `DictionaryPage`'s availability filter unmounts the list and mounts a new
     * one, so without it a reader clicking through the filter would leave one
     * observer behind per click, each on a `<ul>` no longer in the document.
     */
    const arm = (el: HTMLElement, delay: number): void => {
        for (let i = subs.length - 1; i >= 0; i -= 1) {
            if (!subs[i].el.isConnected) {
                subs[i].handle.cancel();
                subs.splice(i, 1);
            }
        }
        if (subs.some((s) => s.el === el)) return;
        subs.push({ el, handle: watch(el, f, delay) });
    };

    /**
     * One arrival, revealed — descending through it if it draws nothing itself.
     *
     * The same rule `observeIn`'s `show` already applies to a scroll arrival, and
     * it is missing here for the same reason it mattered there: a box with no
     * background, border or shadow is layout, and animating it as one card
     * animates everything inside it as a single slab.
     *
     * `ProfilePage` is the case that needs it. It returns a *different*
     * `PageShell` subtree while it loads — a lone "Loading the profile…" card —
     * so its entire content tree, identity card and feed together, is one late
     * arrival rather than a list of them. Revealed as a card it was one page-sized
     * fade with no choreography at all; walked, the header card, the heading and
     * each post get the turns the entrance would have given them.
     *
     * A row in a list still lands on `WEIGHT.card`, which is the number those have
     * always had. A heading is the one exception, because it is the same element
     * the entrance walk would have weighted as a headline.
     */
    const reveal = (el: HTMLElement, delay: number, far: HTMLElement[]): void => {
        const slots =
            els(el).length > 0 && !paints(el, getComputedStyle(el)) ? flatten(el, far, true) : [];
        if (slots.length === 0) {
            enter(el, WEIGHT[roleFor(el) === 'headline' ? 'headline' : 'card'], delay, f, anims);
            return;
        }
        runSlots(slots, f, anims, delay);
        /* `flatten` was asked to skip watched containers, so anything inside that
           owns its own arrivals — a feed under a profile header — is armed here
           instead of being animated as part of this block. */
        for (const sub of Array.from(el.querySelectorAll<HTMLElement>('[data-reveal-watch]'))) {
            arm(sub, delay);
        }
    };

    const run = (batch: HTMLElement[], delay: number): void => {
        /* Every cloak this batch is holding comes off here, before anything is
           classified: from this line on, an arrival is an ordinary element with no
           inline opacity, and the branches below hide the ones they are going to
           animate — in this same task, so nothing paints unhidden. Releasing the
           whole batch rather than only the claimable part is deliberate: an
           insertion that is gone again, hidden or still zero-sized by the time the
           debounce expires must be handed back to CSS, not left at zero opacity. */
        for (const el of batch) uncloak(el);

        const fresh = batch.filter(claimable);
        if (fresh.length === 0) return;

        const fold = foldFor(container);
        const near: HTMLElement[] = [];
        const far: HTMLElement[] = [];
        for (const el of fresh) {
            /* A watched container inside a watched container is handed down rather
               than revealed as one block. This is what makes a list that only exists
               *after* its fetch work at all: `DictionaryPage` renders "Loading
               dictionary…" where its `<ul>` will go, so at attach time there is no
               `[data-reveal-watch]` in the document for `playEnter` to find, and the
               rows would arrive with nothing armed to notice them. Marking the panel
               that survives the swap as well as the list inside it covers both — and
               without this branch the list would land as a single 400-row fade
               instead of row by row. */
            if (el.dataset.revealWatch !== undefined) {
                arm(el, delay);
                continue;
            }
            (el.getBoundingClientRect().top > fold ? far : near).push(el);
        }
        if (near.length === 0 && far.length === 0) return;

        // Past the burst, an on-screen arrival is treated as a scroll arrival: its
        // observer fires on the next frame anyway, so it still resolves promptly —
        // it just does not add a hundredth composited layer to one frame.
        for (const el of near.slice(WATCH_BURST)) far.push(el);
        near.slice(0, WATCH_BURST).forEach((el, i) => {
            reveal(el, delay + i * BASE.gridStep * f.mul, far);
        });

        const room = Math.max(0, WATCH_MAX - held);
        if (far.length > 0 && room > 0) {
            held += Math.min(room, far.length);
            nested.push(observe(far.slice(0, room), f));
        }
    };

    const flush = (): void => {
        timer = 0;
        const batch = queue;
        queue = [];
        run(batch, 0);
    };

    const mo = new MutationObserver((records) => {
        for (const r of records) {
            for (const node of Array.from(r.addedNodes)) {
                if (!(node instanceof HTMLElement)) continue;
                // Hidden now, classified later — see `cloak`. This is the only
                // moment at which an arrival can be taken off screen without the
                // reader having seen it first.
                cloak(node);
                queue.push(node);
            }
        }
        if (queue.length > 0 && timer === 0) timer = window.setTimeout(flush, WATCH_DEBOUNCE);
    });
    mo.observe(container, { childList: true });

    // What is already there travels with the page, behind the same lead as every
    // other block, so a list that happens to be warm is not a second effect.
    run(els(container), lead);

    return {
        cancel() {
            mo.disconnect();
            if (timer) window.clearTimeout(timer);
            // Arrivals cloaked but never flushed: a navigation away mid-fetch would
            // otherwise leave them at zero opacity, and the DOM they are in outlives
            // this handle whenever the container is not the thing being unmounted.
            for (const el of queue) uncloak(el);
            queue = [];
            for (const a of anims) a.cancel();
            for (const n of nested) n.cancel();
            for (const s of subs) s.handle.cancel();
        },
    };
}
