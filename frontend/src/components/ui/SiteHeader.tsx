import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import UserAvatar from '../UserAvatar';
import { useAuth } from '../../lib/auth';
import { useMotion, LABEL_COLOR_CLASS, useIndicatorTransition } from '../../lib/motion';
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
    Videocam,
} from './icons';

interface NavItem {
    label: string;
    /** A route. Mutually exclusive with `hash`. */
    to?: string;
    /** An id of a section on the landing page. */
    hash?: string;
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
    { to: '/text-to-sign', label: 'Translate' },
    { to: '/dictionary', label: 'Dictionary' },
    { to: '/lessons', label: 'Lessons' },
    { to: '/community', label: 'Community' },
];

/**
 * Pages whose nav condenses to a glyph rail: the labels drop, the links stay.
 *
 * These are the working screens — a camera feed, a player, a lesson, a feed —
 * where a second row of *labelled* pills competes with the page's own controls
 * for the same strip of screen. What they used to get was no nav at all, and for
 * a signed-in reader that is every app link in the bar: all four `APP_LINKS`
 * paths are in this set, so the nav and its indicator were hidden on precisely
 * the screens where the indicator had something to say. A row of 44×44 glyphs is
 * 176px against the labels' 375px, and says the same thing.
 */
const FOCUS_PATHS = new Set([
    '/translation',
    '/text-to-sign',
    '/dictionary',
    '/lessons',
    '/lesson-play',
    '/community',
]);

const LINK_BASE =
    'relative inline-flex items-center justify-center rounded-full px-3 sm:px-4 min-h-11 ' +
    'text-nav sm:text-nav-lg font-medium whitespace-nowrap';

/**
 * The one `layoutId` the nav owns.
 *
 * Shared by the full-label pill and the condensed icon rail on purpose: the two
 * forms never render at the same time, and the header itself never unmounts, so
 * navigating from `/team` (labels) to `/lessons` (rail) hands the same fill from
 * one form to the other and it travels instead of reappearing somewhere else.
 */
const NAV_INDICATOR = 'nav-indicator';

export default function SiteHeader({ transparent = false }: { transparent?: boolean }) {
    const { isLoggedIn, isAdmin, name, userId, avatarUrl, logout } = useAuth();
    const [sheetOpen, setSheetOpen] = useState(false);
    const sheetRef = useRef<HTMLDivElement>(null);
    const rowRef = useRef<HTMLElement>(null);
    const location = useLocation();
    const m = useMotion();
    const indicator = useIndicatorTransition();

    /* The working screens keep the nav, condensed to glyphs, rather than losing
       it: for a signed-in user all four app links *are* working screens, so
       hiding the pill on them hid the nav — and its indicator — everywhere the
       indicator had anything to say. */
    const focus = FOCUS_PATHS.has(location.pathname);
    const links = isLoggedIn ? APP_LINKS : PUBLIC_LINKS;

    useFocusTrap(sheetRef, sheetOpen);
    useDismiss(sheetRef, sheetOpen, () => setSheetOpen(false));

    /* Publish the header's own height as `--header-h`, measured rather than
       written down. Two things read it: `scroll-padding-top` in index.css, so a
       hash jump does not land with its heading under the pill, and the landing
       hero, which pulls itself up under the header so the clip runs behind it.

       Measured because the height is not a constant — it steps up at the `sm`
       breakpoint, and would step again if the header ever shrank on scroll. The
       observed element is the nav row, not `<header>`: the mobile sheet is a
       sibling inside `<header>`, and including it would make the variable jump
       every time the menu opened. */
    useEffect(() => {
        const el = rowRef.current;
        if (!el) return;
        const root = document.documentElement;
        const write = () =>
            root.style.setProperty('--header-h', `${Math.round(el.getBoundingClientRect().height)}px`);
        write();
        const ro = new ResizeObserver(write);
        ro.observe(el);
        return () => {
            ro.disconnect();
            // Back to the 0px declared in index.css, so the routes that render no
            // header (sign-in, sign-up) do not reserve space for one.
            root.style.removeProperty('--header-h');
        };
    }, []);

    // A menu left open across a navigation covers the page the user just asked for.
    useEffect(() => setSheetOpen(false), [location.pathname]);

    /* Signed in, the menu is the whole map of the app — so that removing the link
       pill from the working screens does not remove the way off them. */
    const accountItems: MenuItem[] = [
        { label: 'Dashboard', to: '/dashboard', icon: <Dashboard size={16} aria-hidden="true" /> },
        { label: 'Translate text', to: '/text-to-sign', icon: <Translate size={16} aria-hidden="true" /> },
        { label: 'Camera', to: '/translation', icon: <Videocam size={16} aria-hidden="true" /> },
        { label: 'Dictionary', to: '/dictionary', icon: <MenuBook size={16} aria-hidden="true" /> },
        { label: 'Lessons', to: '/lessons', icon: <School size={16} aria-hidden="true" /> },
        { label: 'Community', to: '/community', icon: <Forum size={16} aria-hidden="true" /> },
        {
            label: 'My profile',
            to: userId ? `/profile/${userId}` : '/dashboard',
            icon: <Person size={16} aria-hidden="true" />,
            separated: true,
        },
        ...(isAdmin
            ? [{ label: 'Admin', to: '/admin-dashboard', icon: <ManageAccounts size={16} aria-hidden="true" /> }]
            : []),
        { label: 'Sign out', onSelect: logout, icon: <Logout size={16} aria-hidden="true" />, tone: 'danger' as const, separated: true },
    ];

    /* The design's pill. `transparent` drops the fill so the hero shows through on
       the landing page; everywhere else it is solid, because a pill floating over
       page content has nothing to sit on. */
    const pill = transparent
        ? 'bg-card/70 backdrop-blur-md border border-line/60 shadow-sm'
        : 'bg-surface border border-line shadow-sm';

    return (
        /* Sticky, not static. The header is rendered once by App.tsx above the
           animated route container and never unmounts, so it is the one piece of
           chrome that can stay put while a page leaves — and a nav that scrolls
           away is a nav that is absent for most of a long page. */
        <header className="sticky top-0 z-40">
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
                    marketing page, which is where a signed-in user least wants to go. */}
                <Link
                    to={isLoggedIn ? '/dashboard' : '/'}
                    aria-label={isLoggedIn ? 'SignAI dashboard' : 'SignAI home'}
                            className={`flex items-center justify-center rounded-full w-10 h-10 sm:w-11 sm:h-11 shrink-0 text-ink-2 hover:text-accent hover:-translate-y-0.5 active:translate-y-0 transition-[transform,color,background-color,box-shadow,opacity] duration-200 ease-soft motion-reduce:transform-none ${pill}`}
                >
                    <Logo size={18} />
                </Link>

                {/* Desktop: the link pill, in one of two forms. Labels where
                    there is room for them, and a condensed icon rail on the
                    working screens — which for a signed-in user is every one of
                    the four app links, so without the rail the nav indicator
                    would never be visible to them at all. */}
                <div className={`hidden sm:flex items-center gap-1 rounded-xl px-2 py-1.5 sm:px-3 sm:py-2 ${pill}`}>
                    {links.map((l) =>
                        l.hash ? (
                            /* No indicator on a hash link. The fill is bound to
                               `aria-current="page"`, and a scroll position is not
                               a page: an indicator that slid as the reader
                               scrolled would claim a navigation that had not
                               happened. `Prose.tsx`'s `useActiveSection` is the
                               other option the brief offered and this is the one
                               taken — it would also mean running a scroll-spy for
                               landing-page ids on every route in the app. */
                            <HashLink
                                key={l.hash}
                                id={l.hash}
                                className={`${LINK_BASE} ${LABEL_COLOR_CLASS} text-ink-2 hover:text-ink`}
                            >
                                {focus ? <SheetIcon label={l.label} size={18} /> : l.label}
                            </HashLink>
                        ) : (
                            <NavLink
                                key={l.to}
                                to={l.to!}
                                /* On the rail the glyph carries no words, so the
                                   accessible name has to come from here. With
                                   labels showing, the text *is* the name and a
                                   duplicate `aria-label` would override it. */
                                aria-label={focus ? l.label : undefined}
                                title={focus ? l.label : undefined}
                                className={({ isActive }) =>
                                    `${LINK_BASE} ${LABEL_COLOR_CLASS} ${focus ? 'w-11 px-0' : ''} ${
                                        isActive ? 'text-on-accent' : 'text-ink-2 hover:text-ink'
                                    }`
                                }
                            >
                                {({ isActive }) => (
                                    <>
                                        {/* A fill rather than an underline: it
                                            survives the drop to a 44×44 glyph,
                                            where a 2px rule under an icon reads
                                            as an artefact. Slides between links
                                            so the eye can follow which page it
                                            moved to. */}
                                        {isActive && (
                                            <motion.span
                                                layoutId={NAV_INDICATOR}
                                                aria-hidden="true"
                                                className="absolute inset-0 rounded-full bg-accent shadow-sm"
                                                transition={indicator}
                                            />
                                        )}
                                        <span className="relative z-10 inline-flex items-center">
                                            {focus ? <SheetIcon label={l.label} size={18} /> : l.label}
                                        </span>
                                    </>
                                )}
                            </NavLink>
                        ),
                    )}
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
                            {links.map((l) => (
                                <li key={l.to || l.hash}>
                                    {l.hash ? (
                                        <HashLink
                                            id={l.hash}
                                            onNavigate={() => setSheetOpen(false)}
                                            className="flex items-center gap-3 rounded-xl px-3 py-3 min-h-11 text-body-sm font-medium text-ink-2 hover:bg-surface hover:text-ink transition-colors duration-200"
                                        >
                                            <SheetIcon label={l.label} />
                                            {l.label}
                                        </HashLink>
                                    ) : (
                                        <NavLink
                                            to={l.to!}
                                            className={({ isActive }) =>
                                                `flex items-center gap-3 rounded-xl px-3 py-3 min-h-11 text-body-sm font-medium transition-colors duration-200 ${
                                                    isActive ? 'text-accent bg-accent/10' : 'text-ink-2 hover:bg-surface hover:text-ink'
                                                }`
                                            }
                                        >
                                            <SheetIcon label={l.label} />
                                            {l.label}
                                        </NavLink>
                                    )}
                                </li>
                            ))}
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
 * routes to `/#id`, where LandingPage's own hash effect scrolls on arrival.
 */
function HashLink({
    id,
    children,
    className,
    onNavigate,
}: {
    id: string;
    children: ReactNode;
    className?: string;
    onNavigate?: () => void;
}) {
    const navigate = useNavigate();
    const { pathname } = useLocation();

    const go = (e: React.MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onNavigate?.();
        if (pathname === '/') {
            /* `behavior: 'auto'` means "whatever `scroll-behavior` says", not
               "jump". The document is `scroll-behavior: smooth`, so this scrolls
               smoothly — and under `prefers-reduced-motion` index.css switches it
               to `auto` and this jumps instead. A hard-coded `'smooth'` here
               overrode that: it is the one form of scroll animation the OS setting
               cannot turn off, because the JS argument outranks the stylesheet. */
            document.getElementById(id)?.scrollIntoView({ behavior: 'auto', block: 'start' });
            // Keep the address bar honest so the section stays linkable.
            window.history.replaceState(null, '', `/#${id}`);
        } else {
            navigate(`/#${id}`);
        }
    };

    return (
        <a href={`/#${id}`} onClick={go} className={className}>
            {children}
        </a>
    );
}

/**
 * Icons for the mobile sheet, where a bare list of words is hard to scan — and
 * for the condensed desktop rail, where the glyph is the whole control. One
 * mapping for both, so a link cannot pick up two different glyphs.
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
