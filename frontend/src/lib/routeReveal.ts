/**
 * Blur-to-clear content reveal — the content half of a route transition, and the
 * same effect again on scroll.
 *
 * Ported from `page-transition-demos.html`'s `revealChildren` / `exitChildren`,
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
function flatten(root: HTMLElement, deferred: HTMLElement[]): Slot[] {
    const slots: Slot[] = [];
    const fold = window.innerHeight + FOLD_SLACK;

    const walk = (parent: HTMLElement, depth: number): void => {
        for (const el of els(parent)) {
            if (slots.length >= MAX_TARGETS) return;
            if (el.dataset.reveal === 'none' || el.hidden) continue;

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
                // `MAX_FANOUT` is a ceiling on *tracks* only: a grid of forty
                // cards arrives as one thing rather than forty layers. It used to
                // gate the descent as well, which meant a `<main>` holding
                // thirteen sections became a single block — the ceiling has to
                // bound how many things animate at once, not how deep the walk is
                // allowed to look for them. Depth, the fold and `MAX_TARGETS`
                // already bound the descent.
                if (!isTrack(cs, kids.length)) {
                    walk(el, depth + 1);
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

    walk(startAt(root), 0);
    return slots;
}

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
    const anim = el.animate([from, to], { duration, easing: f.ease, fill: 'forwards' });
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
    { feel = 'cinematic', reduced = false, scrollOnly = false, offset = 0 }: RevealOpts = {},
): RevealHandle {
    if (reduced || !supported()) return NOOP;
    const f = FEEL[feel];
    const anims: Animation[] = [];
    const deferred: HTMLElement[] = [];
    const slots = flatten(root, deferred);
    // Measured from this call, which is the moment the page mounted — so the
    // outgoing page's exit (`offset`) and the beat after it (`f.gap`) are both
    // paid here, or the content would start resolving while the old page is
    // still there.
    if (!scrollOnly) runSlots(slots, f, anims, offset + f.gap + BASE.lead * f.mul);
    const scroll = observe(deferred, f);
    return {
        cancel() {
            for (const a of anims) a.cancel();
            scroll.cancel();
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
        { rootMargin: '0px 0px -8% 0px', threshold: 0 },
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
