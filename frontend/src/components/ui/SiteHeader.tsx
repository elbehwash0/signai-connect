import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import UserAvatar from '../UserAvatar';
import { useAuth } from '../../lib/auth';
import { useMotion, spring } from '../../lib/motion';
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
 * Pages that get the minimal header: the logo and the account menu, nothing else.
 *
 * These are the working screens — a camera feed, a player, a lesson, a feed —
 * where a second row of pills competes with the page's own controls for the same
 * strip of screen. The links are not lost: the account menu carries all of them,
 * and the logo goes to the dashboard.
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
    'relative text-nav sm:text-nav-lg font-medium transition-colors duration-200 whitespace-nowrap py-1';

export default function SiteHeader({ transparent = false }: { transparent?: boolean }) {
    const { isLoggedIn, isAdmin, name, userId, avatarUrl, logout } = useAuth();
    const [sheetOpen, setSheetOpen] = useState(false);
    const sheetRef = useRef<HTMLDivElement>(null);
    const rowRef = useRef<HTMLElement>(null);
    const location = useLocation();
    const m = useMotion();

    const focus = FOCUS_PATHS.has(location.pathname);
    const links = isLoggedIn ? APP_LINKS : PUBLIC_LINKS;
    const showLinks = !focus;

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

                {/* Desktop: the link pill. */}
                {showLinks && (
                    <div className={`hidden sm:flex items-center gap-4 sm:gap-10 rounded-xl px-4 sm:px-8 py-2.5 sm:py-3 ${pill}`}>
                        {links.map((l) =>
                            l.hash ? (
                                <HashLink key={l.hash} id={l.hash} className={`${LINK_BASE} text-ink-2 hover:text-ink`}>
                                    {l.label}
                                </HashLink>
                            ) : (
                                <NavLink key={l.to} to={l.to!} className={LINK_BASE}>
                                    {({ isActive }) => (
                                        <span className={isActive ? 'text-accent' : 'text-ink-2 hover:text-ink transition-colors duration-200'}>
                                            {l.label}
                                            {/* Slides between links rather than
                                                cutting, so the eye can follow which
                                                page it moved to. */}
                                            {isActive && (
                                                <motion.span
                                                    layoutId="nav-underline"
                                                    aria-hidden="true"
                                                    className="absolute -bottom-0.5 left-0 right-0 h-0.5 rounded-full bg-accent"
                                                    transition={m.reduced ? { duration: 0 } : spring('snap')}
                                                />
                                            )}
                                        </span>
                                    )}
                                </NavLink>
                            ),
                        )}
                    </div>
                )}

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
                        about 380px. On the working screens there is no link pill to
                        collapse, so there is nothing for this to open. */}
                    {showLinks && (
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
                    )}
                </div>
            </nav>

            <AnimatePresence>
                {sheetOpen && showLinks && (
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
 * Link to a section of the landing page.
 *
 * A real `<a href="/#id">`, so middle-click and "open in new tab" work and the
 * target is visible in the status bar. The click handler only takes over for a
 * plain left-click: on the landing page it scrolls, and from anywhere else it
 * routes to `/#id`, where LandingPage's own hash effect scrolls on arrival.
 */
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

/** Icons for the mobile sheet, where a bare list of words is hard to scan. */
function SheetIcon({ label }: { label: string }) {
    const size = 16;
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
