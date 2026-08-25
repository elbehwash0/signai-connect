import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, NavLink, useLocation } from 'react-router-dom';
import UserAvatar from '../UserAvatar';
import { useAuth } from '../../lib/auth';
import { useMotion } from '../../lib/motion';
import { useDismiss, useFocusTrap } from '../../lib/overlay';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import DropdownMenu, { type MenuItem } from './DropdownMenu';
import {
    Close,
    Dashboard,
    Forum,
    Logout,
    Mail,
    ManageAccounts,
    Menu,
    Person,
    School,
    Search,
    Translate,
} from './icons';

interface NavItem {
    to: string;
    label: string;
}

/* Every entry here resolves to a route declared in App.tsx. A nav that links to
   a path with no route falls through to the `*` catch-all and silently bounces
   the user to `/`, which reads as the link being broken. */
const PUBLIC_LINKS: NavItem[] = [
    { to: '/text-to-sign', label: 'Translate' },
    { to: '/dictionary', label: 'Dictionary' },
    { to: '/team', label: 'Team' },
    { to: '/contact', label: 'Contact' },
];

const APP_LINKS: NavItem[] = [
    { to: '/text-to-sign', label: 'Translate' },
    { to: '/dictionary', label: 'Dictionary' },
    { to: '/lessons', label: 'Lessons' },
    { to: '/community', label: 'Community' },
];

const LINK_BASE =
    'text-nav sm:text-nav-lg font-medium transition-colors duration-200 whitespace-nowrap';

export default function SiteHeader({ transparent = false }: { transparent?: boolean }) {
    const { isLoggedIn, isAdmin, name, userId, avatarUrl, logout } = useAuth();
    const [sheetOpen, setSheetOpen] = useState(false);
    const sheetRef = useRef<HTMLDivElement>(null);
    const location = useLocation();
    const m = useMotion();

    const links = isLoggedIn ? APP_LINKS : PUBLIC_LINKS;

    useFocusTrap(sheetRef, sheetOpen);
    useDismiss(sheetRef, sheetOpen, () => setSheetOpen(false));

    // A menu left open across a navigation covers the page the user just asked for.
    useEffect(() => setSheetOpen(false), [location.pathname]);

    const accountItems: MenuItem[] = [
        { label: 'Dashboard', to: '/dashboard', icon: <Dashboard size={16} aria-hidden="true" /> },
        { label: 'My profile', to: userId ? `/profile/${userId}` : '/dashboard', icon: <Person size={16} aria-hidden="true" /> },
        ...(isAdmin
            ? [{ label: 'Admin', to: '/admin-dashboard', icon: <ManageAccounts size={16} aria-hidden="true" /> }]
            : []),
        { label: 'Sign out', onSelect: logout, icon: <Logout size={16} aria-hidden="true" />, tone: 'danger' as const, separated: true },
    ];

    /* The design's two-pill navbar. `transparent` drops the pill fills so the
       hero video shows through on the landing page; everywhere else they are
       solid, because a pill floating over page content has nothing to sit on. */
    const pill = transparent
        ? 'glass'
        : 'bg-surface border border-line';

    return (
        <header className="relative z-40">
            {/* First stop for a keyboard user, so they are not forced through the
                whole nav on every page before reaching the content. */}
            <a
                href="#main"
                className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-accent focus:text-on-accent focus:px-4 focus:py-2 focus:text-body-sm focus:font-semibold"
            >
                Skip to content
            </a>

            <nav
                aria-label="Main"
                className="flex items-center justify-center pt-4 sm:pt-6 px-4 sm:px-8 gap-2 sm:gap-3"
            >
                <Link
                    to="/"
                    aria-label="SignAI home"
                    className={`flex items-center justify-center rounded-full w-10 h-10 sm:w-11 sm:h-11 shrink-0 text-ink-2 hover:text-ink transition-colors duration-200 ${pill}`}
                >
                    <Logo size={18} />
                </Link>

                {/* Desktop: the link pill. */}
                <div className={`hidden sm:flex items-center gap-4 sm:gap-10 rounded-xl px-4 sm:px-8 py-2.5 sm:py-3 ${pill}`}>
                    {links.map((l) => (
                        <NavLink
                            key={l.to}
                            to={l.to}
                            className={({ isActive }) =>
                                `${LINK_BASE} ${isActive ? 'text-accent' : 'text-ink-2 hover:text-ink'}`
                            }
                        >
                            {l.label}
                        </NavLink>
                    ))}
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
                        about 380px. */}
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
                                <li key={l.to}>
                                    <NavLink
                                        to={l.to}
                                        className={({ isActive }) =>
                                            `flex items-center gap-3 rounded-xl px-3 py-3 min-h-11 text-body-sm font-medium transition-colors duration-200 ${
                                                isActive ? 'text-accent bg-accent/10' : 'text-ink-2 hover:bg-surface hover:text-ink'
                                            }`
                                        }
                                    >
                                        <SheetIcon label={l.label} />
                                        {l.label}
                                    </NavLink>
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

/** Icons for the mobile sheet, where a bare list of words is hard to scan. */
function SheetIcon({ label }: { label: string }) {
    const size = 16;
    switch (label) {
        case 'Translate': return <Translate size={size} aria-hidden="true" />;
        case 'Dictionary': return <Search size={size} aria-hidden="true" />;
        case 'Lessons': return <School size={size} aria-hidden="true" />;
        case 'Community': return <Forum size={size} aria-hidden="true" />;
        case 'Team': return <Person size={size} aria-hidden="true" />;
        case 'Contact': return <Mail size={size} aria-hidden="true" />;
        default: return <Dashboard size={size} aria-hidden="true" />;
    }
}
