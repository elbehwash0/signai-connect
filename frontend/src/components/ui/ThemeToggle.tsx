import { useTheme } from '../../lib/theme';
import { Moon, Sun } from './icons';

/**
 * Light/dark switch.
 *
 * `aria-pressed` rather than two icons and no state: the control is a toggle,
 * and the icon alone does not tell a screen reader whether dark mode is
 * currently on or what pressing it will do.
 */
export default function ThemeToggle({ className = '' }: { className?: string }) {
    const [theme, toggle] = useTheme();
    const dark = theme === 'dark';

    return (
        <button
            type="button"
            onClick={toggle}
            aria-pressed={dark}
            aria-label="Dark mode"
            title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            className={`inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-full text-ink-3 hover:text-ink hover:bg-surface-hover transition-colors duration-200 cursor-pointer ${className}`}
        >
            {dark ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}
        </button>
    );
}
