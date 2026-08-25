import { Link } from 'react-router-dom';
import Logo from './Logo';

/* Only routes that exist in App.tsx. */
const GROUPS: { heading: string; links: { to: string; label: string }[] }[] = [
    {
        heading: 'Product',
        links: [
            { to: '/text-to-sign', label: 'Text to sign' },
            { to: '/translation', label: 'Sign to text' },
            { to: '/dictionary', label: 'Dictionary' },
            { to: '/lessons', label: 'Lessons' },
        ],
    },
    {
        heading: 'Community',
        links: [
            { to: '/community', label: 'Community feed' },
            { to: '/team', label: 'Our team' },
            { to: '/contact', label: 'Contact us' },
        ],
    },
    {
        heading: 'Legal',
        links: [
            { to: '/privacy-policy', label: 'Privacy policy' },
            { to: '/terms-of-service', label: 'Terms of service' },
            { to: '/cookie-policy', label: 'Cookie policy' },
            { to: '/accessibility', label: 'Accessibility' },
        ],
    },
];

/**
 * The one footer.
 *
 * Eight pages previously carried their own copy, which is why their link lists
 * had already drifted apart.
 */
export default function SiteFooter() {
    return (
        <footer className="mt-16 border-t border-line">
            <div className="mx-auto max-w-container-max px-6 sm:px-12 lg:px-20 py-12">
                <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                        <Link
                            to="/"
                            className="inline-flex items-center gap-2.5 text-ink hover:text-accent transition-colors duration-200"
                        >
                            <span className="flex items-center justify-center w-9 h-9 rounded-full bg-surface border border-line">
                                <Logo size={16} />
                            </span>
                            <span className="text-nav-lg font-semibold tracking-tight">SignAI</span>
                        </Link>
                        <p className="mt-4 text-body-sm text-ink-3 max-w-xs">
                            Arabic and English text, turned into sign language animations — and signs
                            read back from your camera.
                        </p>
                    </div>

                    {GROUPS.map((g) => (
                        <nav key={g.heading} aria-label={g.heading}>
                            <h2 className="text-micro font-semibold uppercase tracking-wider text-ink-3">
                                {g.heading}
                            </h2>
                            <ul className="mt-4 space-y-1">
                                {g.links.map((l) => (
                                    <li key={l.to}>
                                        <Link
                                            to={l.to}
                                            className="inline-flex items-center min-h-9 text-body-sm text-ink-2 hover:text-accent transition-colors duration-200"
                                        >
                                            {l.label}
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </nav>
                    ))}
                </div>

                <div className="mt-10 pt-6 border-t border-line flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <p className="text-micro text-ink-3">
                        © {new Date().getFullYear()} SignAI. Built for Arabic and English sign language.
                    </p>
                    <p className="text-micro text-ink-3">
                        Translations are generated automatically and can be wrong — check anything
                        that matters.
                    </p>
                </div>
            </div>
        </footer>
    );
}
