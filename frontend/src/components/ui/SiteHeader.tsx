import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import UserAvatar from '../UserAvatar';
import { useAuth } from '../../lib/auth';
import { useMotion, LABEL_COLOR_CLASS, useIndicatorTransition, routeTimings } from '../../lib/motion';
import { useReducedMotionSafe } from '../../lib/useReducedMotionSafe';
import { scrollToId } from '../../lib/smoothScroll';
import { useDismiss, useFocusTrap } from '../../lib/overlay';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import DropdownMenu, { type MenuItem } from './DropdownMenu';
import {
    Bolt,
    Close,
    Dashboard,
    Forum,
    Group,
    Info,
    Logout,
    Mail,
    ManageAccounts,
    Menu,
    MenuBook,
    Person,
    School,
    Translate,
} from './icons';

interface NavItem {
    label: string;
    /** A route. Mutually exclusive with `hash`. */
    to?: string;
    /** An id of a section on the landing page. */
    hash?: string;
    /**
     * Other routes this item covers, matched as path prefixes.
     *
     * One nav item is often one *area* of the app rather than one URL. Translation
     * is the clearest case: `TranslationModes` offers "Sign to text" and "Text to
     * sign" as a segmented control, and those two modes are two separate routes —
     * `/translation` and `/text-to-sign`. The bar only knew the second, so
     * switching to the camera mode dropped the highlight off Translate altogether
     * and the reader was somewhere the nav claimed they were not. Which is the
     * report: "in translate when I change to sign to text it should keep the
     * control panel choice on the translate".
     *
     * Every group here must be disjoint from every other, because the fill is one
     * shared `layoutId` and two of them current at once is a projection collision.
     */
    also?: string[];
}

/* Every entry here resolves to a route declared in App.tsx, or to a section id
   that exists on the landing page. A nav that links to a path with no route
   falls through to the `*` catch-all and silently bounces the user to `/`.

   The public bar deliberately carries no app links: Translate and Dictionary are
   both behind ProtectedRoute, so for a signed-out visitor they were four-fifths
   of the nav pointing at the sign-in form. These four all render something. */
const PUBLIC_LINKS: NavItem[] = [
    { hash: 'features', label: 'How it works' },
    { hash: 'about', label: 'About' },
    { to: '/team', label: 'Team' },
    { to: '/contact', label: 'Contact' },
];

const APP_LINKS: NavItem[] = [
    // The two translation modes are one destination in the bar. `/text-to-sign` is
    // the `to` because it is the one the reader can use without granting a camera.
    { to: '/text-to-sign', label: 'Translate', also: ['/translation'] },
    { to: '/dictionary', label: 'Dictionary' },
    // The player is a lesson being taken, not a place of its own.
    { to: '/lessons', label: 'Lessons', also: ['/lesson-play'] },
    // A profile is reached by tapping an author in the feed, so Community is where
    // the reader came from and the honest answer to "where am I". It is also
    // reachable from the account menu, where lighting Community is a little loose —
    // still better than a bar with nothing lit at all, which is what this was.
    { to: '/community', label: 'Community', also: ['/profile'] },
];

/**
 * The wordmark, one letter per box, for the brand pill's hover reveal.
 *
 * Split at module scope rather than per render, and typed out rather than
 * `'SignAI'.split('')`, so the two capitals in the middle of the word are visible
 * to anyone changing it: the mark is "SignAI", not "Signai".
 */
const BRAND = ['S', 'i', 'g', 'n', 'A', 'I'];

/** `base` is this path, or an ancestor of it — `/lessons` covers `/lessons/3`. */
const covers = (base: string, pathname: string): boolean =>
    pathname === base || pathname.startsWith(base.endsWith('/') ? base : `${base}/`);

/**
 * The nav item's `aria-current`, or `undefined` if it is not the reader's place.
 *
 * This replaces `NavLink`'s `isActive` at both call sites, and it had to: v6
 * renders `<Link {...rest} aria-current={ariaCurrent}>`, with the computed value
 * *after* the spread, so a caller cannot widen what counts as current — not through
 * props, and `end` only ever narrows it. The distinction the two values draw is the
 * one a screen reader needs: `page` means this link is the address bar, `location`
 * means the reader is inside the area it names but somewhere else within it.
 */
function currentFor(item: NavItem, pathname: string): 'page' | 'location' | undefined {
    if (!item.to) return undefined;
    if (pathname === item.to) return 'page';
    if (covers(item.to, pathname)) return 'location';
    return (item.also ?? []).some((p) => covers(p, pathname)) ? 'location' : undefined;
}

/**
 * The working screens used to lose the nav entirely — a camera feed, a player, a
 * lesson, a feed — and for a signed-in reader that is every one of the four app
 * links, so the bar and its indicator were hidden on precisely the screens the
 * indicator had something to say about. The two candidate answers were a condensed
 * 44×44 glyph rail (176px against the labels' 375px) and simply keeping the labels.
 *
 * The labels won. The rail made the bar on `/dictionary` a visibly different object
 * from the bar on `/team`, which reads as two navs rather than one, and 375px turned
 * out not to be the constraint it looked like at `sm` and above. The glyphs live on
 * in the mobile sheet, where they sit beside their labels rather than replacing them.
 */
const LINK_BASE =
    'relative inline-flex items-center justify-center rounded-full px-3 sm:px-4 min-h-11 ' +
    'text-nav sm:text-nav-lg font-medium whitespace-nowrap';

/**
 * The one `layoutId` the nav owns.
 *
 * Shared by every item in the bar — route links and landing-section links alike —
 * which is what makes the fill *travel* from Team to About instead of vanishing
 * there and reappearing here. That only works while no two items are current at
 * once: a `layoutId` held by two live elements is a projection collision, and the
 * fill lands between them. So the match sets in `APP_LINKS` are disjoint, and the
 * section spy below runs only on `/`, where no route link matches.
 */
const NAV_INDICATOR = 'nav-indicator';

/** The landing sections the public bar links to, in document order. */
const SPY_IDS = PUBLIC_LINKS.flatMap((l) => (l.hash ? [l.hash] : []));

/**
 * Which landing section the reader is in, for the bar's indicator.
 *
 * The bar highlighted Team and Contact but not About or How it works, because
 * those two are hash links and the fill was bound to `aria-current="page"` — and
 * a scroll position is not a page. Which is true, and still left two of the four
 * items looking broken. A section *is* a location though, so the fill is bound to
 * `aria-current="location"` instead and the observer below is what sets it.
 *
 * Two behaviours worth stating, both deliberate:
 *  - the band is the upper middle of the viewport, so a section becomes current
 *    when the reader is reading it rather than when its first pixel appears;
 *  - with nothing in the band the last section stays current, unless the reader
 *    is above the first one — at the top of the hero no section is current and
 *    the fill is simply absent. Clearing it on every gap between sections made
 *    the indicator flicker on and off down the page.
 */
function useActiveSection(ids: string[], enabled: boolean): string | null {
    const [active, setActive] = useState<string | null>(null);
    const key = ids.join('|');

    useEffect(() => {
        if (!enabled || typeof IntersectionObserver === 'undefined') {
            setActive(null);
            return;
        }
        const list = key ? key.split('|') : [];
        const els = list
            .map((id) => document.getElementById(id))
            .filter((el): el is HTMLElement => el !== null);
        if (els.length === 0) return;

        const seen = new Set<string>();
        const io = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting) seen.add(entry.target.id);
                    else seen.delete(entry.target.id);
                }
                const first = list.find((id) => seen.has(id));
                if (first) {
                    setActive(first);
                    return;
                }
                const top = els[0].getBoundingClientRect().top;
                if (top > window.innerHeight * 0.6) setActive(null);
            },
            { rootMargin: '-25% 0px -55% 0px', threshold: 0 },
        );
        for (const el of els) io.observe(el);
        return () => io.disconnect();
    }, [enabled, key]);

    return active;
}

/**
 * The shipped route timings, read once and rounded. `cinematic` is the app's only
 * feel, and this is a pure sum over the tokens — no DOM, safe at module scope. The
 * rounding is not cosmetic: the tokens are seconds scaled by a float, so the sum
 * lands on 616.0000000000001, and that is what would go into the declaration.
 */
const ROUTE = routeTimings();
const CHROME_OUT_MS = Math.round(ROUTE.exit);
const CHROME_IN_MS = Math.round(ROUTE.enter);

/**
 * The header's two states, as inline style rather than classes.
 *
 * The durations and curves are the route transition's own, imported rather than
 * copied: the header is chrome for the page under it, so when it has to go it
 * should leave on the same 330ms linear fade the outgoing container leaves on, and
 * when it comes back it should arrive on the 616ms eased fade the incoming one
 * arrives on. Two different durations by direction is the whole reason this is not
 * a single `transition-opacity` class.
 *
 * `visibility` is the second property and it is not decoration. Opacity alone
 * leaves the nav focusable: a keyboard user on the sign-in form would Tab into an
 * invisible bar of six links. Hidden, the whole subtree is out of the tab order
 * and out of the accessibility tree, and the `0s 330ms` delay holds that until the
 * fade has finished so the reader still sees the bar leave. Coming back it flips
 * at once, with no delay, so the fade in is visible from its first frame.
 */
const CHROME_SHOWN = {
    opacity: 1,
    visibility: 'visible',
    transition: `opacity ${CHROME_IN_MS}ms cubic-bezier(0.16, 1, 0.3, 1), visibility 0s`,
} as const;

const CHROME_HIDDEN = {
    opacity: 0,
    visibility: 'hidden',
    pointerEvents: 'none',
    transition: `opacity ${CHROME_OUT_MS}ms linear, visibility 0s ${CHROME_OUT_MS}ms`,
} as const;

export default function SiteHeader({
    transparent = false,
    chromeless = false,
}: {
    transparent?: boolean;
    /** This route asks for no nav — fade out rather than unmount. */
    chromeless?: boolean;
}) {
    const { isLoggedIn, isAdmin, name, userId, avatarUrl, logout } = useAuth();
    const [sheetOpen, setSheetOpen] = useState(false);
    const sheetRef = useRef<HTMLDivElement>(null);
    const rowRef = useRef<HTMLElement>(null);
    const location = useLocation();
    const m = useMotion();
    const indicator = useIndicatorTransition();

    const links = isLoggedIn ? APP_LINKS : PUBLIC_LINKS;

    /* Only on the landing page, and only while the bar is actually showing the
       links that point at its sections — so there is no observer running for
       landing-page ids on the other seventeen routes. */
    const spy = location.pathname === '/' && links === PUBLIC_LINKS;
    const section = useActiveSection(SPY_IDS, spy);

    useFocusTrap(sheetRef, sheetOpen);
    useDismiss(sheetRef, sheetOpen, () => setSheetOpen(false));

    /* Publish the header's own height as `--header-h`, measured rather than
       written down. Four things read it: `scroll-padding-top` in index.css, so a
       hash jump does not land with its heading under the pill; `lib/smoothScroll`,
       which performs that same sum by hand; `PageShell`'s full-height shells; and
       the route container in `App.tsx`, which reserves the header's room as top
       padding because the header itself is out of flow.

       Measured because the height is not a constant — it steps up at the `sm`
       breakpoint, and would step again if the header ever shrank on scroll. The
       observed element is the nav row, not `<header>`: the mobile sheet is a
       sibling inside `<header>`, and including it would make the variable jump
       every time the menu opened.

       A *layout* effect, and it did not use to be. As a passive effect the write
       landed after the browser had painted, so the first frame of every mount was
       laid out against the previous value — on a cold load a hero that had not yet
       been pulled up under the header, and on the way back from the sign-in page a
       whole landing page that jumped 88px one frame in. Written during the commit,
       there is no such frame.

       There is no cleanup and nothing to reset. The header is mounted for the
       session on every route, hidden rather than removed on the two that show no
       nav (see the note on `<header>` below), so the variable is a live measurement
       throughout instead of the last one taken before an unmount. */
    useLayoutEffect(() => {
        const el = rowRef.current;
        if (!el) return;
        const root = document.documentElement;
        const write = () =>
            root.style.setProperty('--header-h', `${Math.round(el.getBoundingClientRect().height)}px`);
        write();
        const ro = new ResizeObserver(write);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // A menu left open across a navigation covers the page the user just asked for.
    useEffect(() => setSheetOpen(false), [location.pathname]);

    /* The account menu is the account, not a second copy of the app.
     *
     * It used to carry all six app links as well, on the reasoning that removing
     * the link pill from the working screens must not remove the way off them.
     * That reasoning expired when the pill came back with words on every route:
     * the six links are in the bar on `sm` and up and in the mobile sheet below it,
     * so listing them here again made the reader choose between two identical menus
     * and buried the three items that exist nowhere else. */
    const accountItems: MenuItem[] = [
        {
            label: 'My profile',
            to: userId ? `/profile/${userId}` : '/dashboard',
            icon: <Person size={16} aria-hidden="true" />,
        },
        ...(isAdmin
            ? [{ label: 'Admin', to: '/admin-dashboard', icon: <ManageAccounts size={16} aria-hidden="true" /> }]
            : []),
        { label: 'Sign out', onSelect: logout, icon: <Logout size={16} aria-hidden="true" />, tone: 'danger' as const, separated: true },
    ];

    /* The design's pill. `transparent` drops the fill so the hero shows through on
       the landing page; everywhere else it is solid, because a pill floating over
       page content has nothing to sit on.

       Held at its last real value while `chromeless`. The flag and the fill are
       both derived from the pathname, so leaving `/` for the sign-in screen flipped
       the pill from glass to solid `bg-surface` on the same frame the fade out
       started — a light slab appearing over the dark hero and *then* dissolving,
       which is the flash this fade exists to remove. A bar that is on its way out
       should leave looking exactly as it did. */
    const glassRef = useRef(transparent);
    if (!chromeless) glassRef.current = transparent;
    const glass = chromeless ? glassRef.current : transparent;

    const pill = glass
        ? 'bg-card/70 backdrop-blur-md border border-line/60 shadow-sm'
        : 'bg-surface border border-line shadow-sm';

    return (
        /* Fixed, and out of flow entirely.
         *
         * It was `sticky top-0`, which is visually the same thing — it is the first
         * thing in the shell, so it is pinned to the top of the viewport at every
         * scroll position either way. What differs is the 88px it used to occupy
         * above the route container. That space was the reason this element could
         * not be conditionally rendered without a flash on the four navigations
         * where it is: adding or removing it re-laid-out the page underneath, and
         * `App.tsx`'s `CONTAINER` note has the full account. Out of flow, with the
         * room reserved by the page's own padding, the header can appear and
         * disappear without moving anything, so it cross-fades instead.
         *
         * Two things follow that are worth having: the mobile sheet — in flow
         * inside this element — now overlays the page instead of pushing it down
         * 200-odd pixels when the menu opens; and `--header-h` is measured on every
         * route, including the ones showing no bar, so nothing reads a stale value.
         *
         * `data-app-header` stays: it is the tag a `<header>` inside a page does not
         * have, and it is how anything looking for the app's own bar finds this one
         * rather than that. */
        <header
            data-app-header
            aria-hidden={chromeless || undefined}
            style={chromeless ? CHROME_HIDDEN : CHROME_SHOWN}
            className="fixed top-0 left-0 right-0 z-40"
        >
            {/* First stop for a keyboard user, so they are not forced through the
                whole nav on every page before reaching the content. */}
            <a
                href="#main"
                onClick={(e) => {
                    const target = liveMain();
                    // No match at all: leave the fragment alone rather than
                    // swallowing the click.
                    if (!target) return;
                    e.preventDefault();
                    // Programmatic focus only — content must not become a tab stop.
                    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
                    target.focus({ preventScroll: true });
                    /* Separate from the focus so it honours `scroll-padding-top`
                       (the sticky header's height) and `scroll-behavior` — which
                       index.css switches to `auto` under reduced motion. */
                    target.scrollIntoView({ behavior: 'auto', block: 'start' });
                }}
                className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-accent focus:text-on-accent focus:px-4 focus:py-2 focus:text-body-sm focus:font-semibold"
            >
                Skip to content
            </a>

            <nav
                ref={rowRef}
                aria-label="Main"
                className="flex items-center justify-center pt-4 sm:pt-6 pb-4 sm:pb-5 px-4 sm:px-8 gap-2 sm:gap-3"
            >
                {/* Signed in, the mark is the way back to the hub rather than to the
                    marketing page, which is where a signed-in user least wants to go.

                    The pill grows on hover and writes its own name. Three notes on
                    how, because each one is load-bearing:

                    Nothing here is a magic offset. The glyph keeps a fixed
                    `w-10 sm:w-11` slot, so at rest the pill is exactly the circle it
                    always was, and the wordmark is a clipped box next to it whose
                    `max-width` goes 0 → 4.5rem. The nav row is `justify-center`, so
                    growing its first item re-centres the cluster: the mark travels
                    left as the letters arrive on its right, which is the movement
                    that was asked for and it costs no absolute positioning.

                    The right-hand padding is on an *inner* box, and that is the whole
                    of the "empty space beside the logo" fix. It used to sit on the
                    clipped box itself, on the theory that `box-sizing: border-box`
                    would fold it into the zero width. It does not: a border box
                    clamped to `max-width: 0` still honours its own padding and
                    border, and the content box is what collapses — so the closed
                    pill was 14px wider than its circle, every route, permanently.
                    Nested one level in, the padding is a thing being clipped rather
                    than a thing doing the clipping, and closed means closed.

                    CSS rather than React state: a hover that re-rendered the header
                    would re-render it in the middle of route transitions too. The
                    stagger is a per-letter `transition-delay`, which applies in both
                    directions — the letters leave in the order they arrived. */}
                <Link
                    to={isLoggedIn ? '/dashboard' : '/'}
                    aria-label={isLoggedIn ? 'SignAI dashboard' : 'SignAI home'}
                    className={`group/brand flex items-center rounded-full h-10 sm:h-11 shrink-0 text-ink-2 hover:text-accent hover:-translate-y-0.5 active:translate-y-0 transition-[transform,color,background-color,box-shadow,opacity] duration-200 ease-soft motion-reduce:transform-none ${pill}`}
                >
                    <span className="flex w-10 h-10 sm:w-11 sm:h-11 shrink-0 items-center justify-center">
                        <Logo size={18} />
                    </span>
                    {/* `aria-hidden`: the link already says where it goes, and the
                        letters are one word split into six boxes — read out, they
                        would be spelled. Hidden below `sm`, where the row is tight
                        and there is no pointer to hover with. */}
                    <span
                        aria-hidden="true"
                        className="hidden sm:block max-w-0 overflow-hidden text-nav-lg font-semibold tracking-tight whitespace-nowrap transition-[max-width] duration-300 ease-soft group-hover/brand:max-w-[4.5rem] group-focus-visible/brand:max-w-[4.5rem] motion-reduce:transition-none"
                    >
                        {/* `w-max`, so the letters keep their natural width inside a
                            parent that is 0 wide at rest and get clipped rather than
                            reflowed. */}
                        <span className="block w-max pr-3.5">
                            {BRAND.map((letter, i) => (
                                <span
                                    key={`${letter}${i}`}
                                    style={{ transitionDelay: `${i * 32}ms` }}
                                    className="inline-block opacity-0 -translate-x-1.5 blur-[2px] transition-[opacity,transform,filter] duration-300 ease-soft group-hover/brand:opacity-100 group-hover/brand:translate-x-0 group-hover/brand:blur-0 group-focus-visible/brand:opacity-100 group-focus-visible/brand:translate-x-0 group-focus-visible/brand:blur-0 motion-reduce:transition-none motion-reduce:transform-none motion-reduce:blur-0"
                                >
                                    {letter}
                                </span>
                            ))}
                        </span>
                    </span>
                </Link>

                {/* Desktop: the link pill. Labelled on every route, including the
                    working screens — see the note above `LINK_BASE`. */}
                <div className={`hidden sm:flex items-center gap-1 rounded-xl px-2 py-1.5 sm:px-3 sm:py-2 ${pill}`}>
                    {links.map((l) => {
                        const current = currentFor(l, location.pathname);
                        const on = l.hash ? section === l.hash : current !== undefined;
                        return l.hash ? (
                            /* The indicator reaches these too — see
                               `useActiveSection`. It is the same `layoutId` as
                               the route links', which is safe because the two
                               can never both be current: the hash links are only
                               spied on `/`, where neither `/team` nor `/contact`
                               is the active route. That is also what makes the
                               fill *travel* from Team to About instead of
                               reappearing there. */
                            <HashLink
                                key={l.hash}
                                id={l.hash}
                                quick={spy}
                                current={on}
                                className={`${LINK_BASE} ${LABEL_COLOR_CLASS} ${
                                    on ? 'text-on-accent' : 'text-ink-2 hover:text-ink'
                                }`}
                            >
                                {on && (
                                    <motion.span
                                        layoutId={NAV_INDICATOR}
                                        aria-hidden="true"
                                        className="absolute inset-0 rounded-full bg-accent shadow-sm"
                                        transition={indicator}
                                    />
                                )}
                                <span className="relative z-10 inline-flex items-center">{l.label}</span>
                            </HashLink>
                        ) : (
                            /* `Link`, not `NavLink`: what counts as current here is
                               wider than one URL — see `currentFor`, which v6's
                               `isActive` cannot be made to agree with. */
                            <Link
                                key={l.to}
                                to={l.to!}
                                aria-current={current}
                                className={`${LINK_BASE} ${LABEL_COLOR_CLASS} ${
                                    on ? 'text-on-accent' : 'text-ink-2 hover:text-ink'
                                }`}
                            >
                                {/* A fill rather than an underline: it survives a
                                    drop to a square control, where a 2px rule
                                    under a glyph reads as an artefact. Slides
                                    between links so the eye can follow which page
                                    it moved to. */}
                                {on && (
                                    <motion.span
                                        layoutId={NAV_INDICATOR}
                                        aria-hidden="true"
                                        className="absolute inset-0 rounded-full bg-accent shadow-sm"
                                        transition={indicator}
                                    />
                                )}
                                <span className="relative z-10 inline-flex items-center">{l.label}</span>
                            </Link>
                        );
                    })}
                </div>

                <div className={`flex items-center gap-1 rounded-full p-0.5 sm:p-1 ${pill}`}>
                    <ThemeToggle />

                    {isLoggedIn ? (
                        <DropdownMenu
                            label="Account menu"
                            items={accountItems}
                            trigger={
                                <span className="flex items-center justify-center w-11 h-11">
                                    <UserAvatar url={avatarUrl} name={name} userId={userId} className="size-8" />
                                </span>
                            }
                            triggerClassName="hover:bg-surface-hover"
                        />
                    ) : (
                        <Link
                            to="/login"
                            className="hidden sm:inline-flex items-center justify-center rounded-full px-4 min-h-11 text-nav sm:text-nav-lg font-medium text-accent hover:text-accent-hover transition-colors duration-200"
                        >
                            Sign in
                        </Link>
                    )}

                    {/* Mobile: one labelled control that opens the sheet. The design
                        has no small-screen story, and a 4-link pill overflows below
                        about 380px. It is no longer hidden on the working screens:
                        the desktop rail decided those pages keep their nav, and a
                        phone is where losing it costs most. */}
                    <button
                        type="button"
                        onClick={() => setSheetOpen((v) => !v)}
                        aria-expanded={sheetOpen}
                        aria-controls="nav-sheet"
                        aria-label={sheetOpen ? 'Close menu' : 'Open menu'}
                        className="sm:hidden inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-full text-ink-2 hover:text-ink hover:bg-surface-hover transition-colors duration-200 cursor-pointer"
                    >
                        {sheetOpen ? <Close size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
                    </button>
                </div>
            </nav>

            <AnimatePresence>
                {sheetOpen && (
                    <motion.div
                        id="nav-sheet"
                        ref={sheetRef}
                        variants={m.sheet}
                        initial="hidden"
                        animate="show"
                        exit="exit"
                        className="sm:hidden mx-4 mt-2 rounded-2xl bg-card border border-line shadow-lg p-2"
                    >
                        <ul className="flex flex-col">
                            {links.map((l) => {
                                const current = currentFor(l, location.pathname);
                                const on = l.hash ? section === l.hash : current !== undefined;
                                return (
                                    <li key={l.to || l.hash}>
                                        {l.hash ? (
                                            <HashLink
                                                id={l.hash}
                                                quick={spy}
                                                current={on}
                                                onNavigate={() => setSheetOpen(false)}
                                                className="flex items-center gap-3 rounded-xl px-3 py-3 min-h-11 text-body-sm font-medium text-ink-2 hover:bg-surface hover:text-ink transition-colors duration-200"
                                            >
                                                <SheetIcon label={l.label} />
                                                {l.label}
                                            </HashLink>
                                        ) : (
                                            /* Same widened match as the desktop pill:
                                               the sheet is the only nav a phone has,
                                               so it cannot be the one that forgets
                                               where the reader is. */
                                            <Link
                                                to={l.to!}
                                                aria-current={current}
                                                className={`flex items-center gap-3 rounded-xl px-3 py-3 min-h-11 text-body-sm font-medium transition-colors duration-200 ${
                                                    on
                                                        ? 'text-accent bg-accent/10'
                                                        : 'text-ink-2 hover:bg-surface hover:text-ink'
                                                }`}
                                            >
                                                <SheetIcon label={l.label} />
                                                {l.label}
                                            </Link>
                                        )}
                                    </li>
                                );
                            })}
                            {!isLoggedIn && (
                                <li>
                                    <Link
                                        to="/login"
                                        className="flex items-center gap-3 rounded-xl px-3 py-3 min-h-11 text-body-sm font-semibold text-accent hover:bg-accent/10 transition-colors duration-200"
                                    >
                                        <Person size={16} aria-hidden="true" />
                                        Sign in
                                    </Link>
                                </li>
                            )}
                        </ul>
                    </motion.div>
                )}
            </AnimatePresence>
        </header>
    );
}

/**
 * Resolve the skip link's target the way `href="#main"` cannot.
 *
 * For the length of a route transition there are two pages in the document, and
 * therefore two `#main`s. A fragment link resolves to the *first* one in document
 * order, and that is the outgoing page — which is `inert`, so the browser refuses
 * to focus it and the skip link silently does nothing for the 400 ms the reader is
 * most likely to press it. The last `#main` that is not inside an `inert` subtree
 * is the live page's.
 */
function liveMain(): HTMLElement | null {
    const found = Array.from(document.querySelectorAll<HTMLElement>('#main, main')).filter(
        (el) => !el.closest('[inert]'),
    );
    return found[found.length - 1] ?? null;
}

/**
 * Link to a section of the landing page.
 *
 * A real `<a href="/#id">`, so middle-click and "open in new tab" work and the
 * target is visible in the status bar. The click handler only takes over for a
 * plain left-click: on the landing page it scrolls, and from anywhere else it
 * routes to `/#id` and `RouteTransition` lands on the section as the page arrives
 * — the transition plays where the reader is going rather than at the top of a
 * page they are about to scroll past.
 */
function HashLink({
    id,
    children,
    className,
    onNavigate,
    current = false,
    quick = false,
}: {
    id: string;
    children: ReactNode;
    className?: string;
    onNavigate?: () => void;
    /** The reader is in this section. `location`, not `page` — see `useActiveSection`. */
    current?: boolean;
    /** Scroll on a fixed duration instead of the browser's distance-scaled one. */
    quick?: boolean;
}) {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const reduced = useReducedMotionSafe();

    const go = (e: React.MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onNavigate?.();
        if (pathname === '/') {
            /* `quick` is the fix for "switching to those options takes so much
               more time": one duration for any distance, rather than Chrome's,
               which grows with it — see `lib/smoothScroll`. Off, this falls back
               to `behavior: 'auto'`, which means "whatever `scroll-behavior`
               says" rather than "jump": the document is `scroll-behavior: smooth`,
               so it scrolls smoothly, and under `prefers-reduced-motion`
               index.css switches it to `auto` and it jumps. A hard-coded
               `'smooth'` here would override that — it is the one form of scroll
               animation the OS setting cannot turn off, because the JS argument
               outranks the stylesheet. `scrollToId` takes `reduced` for the same
               reason. */
            if (quick) scrollToId(id, { reduced });
            else document.getElementById(id)?.scrollIntoView({ behavior: 'auto', block: 'start' });
            // Keep the address bar honest so the section stays linkable.
            window.history.replaceState(null, '', `/#${id}`);
        } else {
            navigate(`/#${id}`);
        }
    };

    return (
        <a
            href={`/#${id}`}
            onClick={go}
            className={className}
            aria-current={current ? 'location' : undefined}
        >
            {children}
        </a>
    );
}

/**
 * Icons for the mobile sheet, where a bare column of words is hard to scan. One
 * mapping keyed on the label, so a link cannot pick up two different glyphs.
 */
function SheetIcon({ label, size = 16 }: { label: string; size?: number }) {
    switch (label) {
        case 'Translate': return <Translate size={size} aria-hidden="true" />;
        case 'Dictionary': return <MenuBook size={size} aria-hidden="true" />;
        case 'Lessons': return <School size={size} aria-hidden="true" />;
        case 'Community': return <Forum size={size} aria-hidden="true" />;
        case 'How it works': return <Bolt size={size} aria-hidden="true" />;
        case 'About': return <Info size={size} aria-hidden="true" />;
        case 'Team': return <Group size={size} aria-hidden="true" />;
        case 'Contact': return <Mail size={size} aria-hidden="true" />;
        default: return <Dashboard size={size} aria-hidden="true" />;
    }
}
