/**
 * Theme (light/dark) persistence and toggling.
 *
 * The class is applied before first paint by an inline script in index.html;
 * this module owns the runtime half — reading the current value, writing the
 * user's choice, and keeping every mounted toggle in sync.
 */
import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'theme';

/**
 * The wide colour transition in `index.css` is gated on this attribute so it
 * only runs while the theme is actually switching. Left always-on, it sits on
 * `body`, every heading, link and card and fights each component's own hover
 * colour transitions; here it is armed for one switch and then removed.
 */
const THEME_TRANSITION_MS = 280;
let themeTransitionTimer: ReturnType<typeof setTimeout> | undefined;

function markThemeChanging() {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.setAttribute('data-theme-changing', '');
    if (themeTransitionTimer) clearTimeout(themeTransitionTimer);
    // Clear a touch after the transition so it completes, but is not left armed.
    themeTransitionTimer = setTimeout(() => {
        root.removeAttribute('data-theme-changing');
        themeTransitionTimer = undefined;
    }, THEME_TRANSITION_MS + 80);
}

/** Tracks whether the user has made an explicit choice, vs. following the OS. */
function storedTheme(): Theme | null {
    try {
        const v = localStorage.getItem(STORAGE_KEY);
        return v === 'light' || v === 'dark' ? v : null;
    } catch {
        return null;
    }
}

function systemPrefersDark(): boolean {
    return typeof window !== 'undefined'
        && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true;
}

export function currentTheme(): Theme {
    // Read the DOM rather than storage: the inline boot script already resolved
    // "no stored preference" against the OS setting, so the class is the single
    // source of truth and cannot disagree with what is on screen.
    if (typeof document !== 'undefined') {
        return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    }
    return storedTheme() ?? (systemPrefersDark() ? 'dark' : 'light');
}

export function applyTheme(theme: Theme) {
    markThemeChanging();
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
        localStorage.setItem(STORAGE_KEY, theme);
    } catch {
        /* private mode: the theme still applies for this session */
    }
    // Several toggles can be mounted at once (nav + mobile sheet). A custom
    // event keeps them all correct without lifting state into a provider.
    window.dispatchEvent(new CustomEvent('signai:themechange', { detail: theme }));
}

/** `[theme, toggle]` for a theme switch. */
export function useTheme(): [Theme, () => void] {
    const [theme, setTheme] = useState<Theme>(currentTheme);

    useEffect(() => {
        const onChange = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
        window.addEventListener('signai:themechange', onChange);

        // Follow the OS only while the user has not chosen for themselves.
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onSystem = (e: MediaQueryListEvent) => {
            if (storedTheme()) return;
            const next: Theme = e.matches ? 'dark' : 'light';
            markThemeChanging();
            document.documentElement.classList.toggle('dark', next === 'dark');
            setTheme(next);
        };
        mq.addEventListener('change', onSystem);

        return () => {
            window.removeEventListener('signai:themechange', onChange);
            mq.removeEventListener('change', onSystem);
        };
    }, []);

    const toggle = useCallback(() => {
        applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    }, []);

    return [theme, toggle];
}
