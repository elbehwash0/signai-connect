/** @type {import('tailwindcss').Config} */

/*
 * Colours are declared as `rgb(var(--token) / <alpha-value>)` rather than hex so
 * that a single `.dark` class on <html> reskins the whole app and Tailwind's
 * opacity modifiers (bg-card/70, border-line/40) still compose. The variables
 * themselves live in src/index.css.
 *
 * The block marked LEGACY maps the old dark-theme key names onto the new tokens.
 * Roughly 8,900 lines of page markup still reference them; keeping them as
 * aliases means every page compiles *and* picks up the new theme while the
 * pages are converted one at a time, instead of the site being broken between
 * the first page and the last. They are deleted once nothing references them.
 */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    darkMode: "class",
    theme: {
        extend: {
            screens: {
                /* Where the hero clip stops being a full backdrop and becomes a
                   band at the top, with the copy below it on page colour.

                   The clip is 16:9 and its subject sits at a fixed *fraction* of
                   the frame — roughly 39%-59% across — so the narrower or taller
                   the viewport, the further left the hand lands, while the copy
                   column's width in pixels does not shrink with it. Below about
                   1150px they collide, and no crop offset can separate them
                   because at 16:9 there is no horizontal slack to offset into.
                   A comma is an OR: either too narrow, or too tall to crop wide.

                   The switch is invisible as a change, because the page colour and
                   the clip's own ground are the same colour in both themes — so
                   the band has no visible bottom edge. */
                band: { raw: "(max-width: 1279px), (max-aspect-ratio: 4 / 3)" },
            },
            colors: {
                /* ── SignAI v3 semantic tokens ── */
                page: token("page"),
                surface: token("surface"),
                "surface-hover": token("surface-hover"),
                card: token("card"),
                line: token("line"),
                "line-strong": token("line-strong"),

                ink: token("ink"),
                "ink-2": token("ink-2"),
                "ink-3": token("ink-3"),
                "ink-faint": token("ink-faint"),

                accent: token("accent"),
                "accent-hover": token("accent-hover"),
                "accent-bright": token("accent-bright"),
                "accent-soft": token("accent-soft"),
                lavender: token("lavender"),
                mint: token("mint"),
                "on-accent": token("on-accent"),

                success: token("success"),
                warn: token("warn"),
                danger: token("danger"),
                info: token("info"),

                /* ── LEGACY aliases → new tokens (removed in the cleanup pass) ── */
                bg: token("page"),
                "surface-elevated": token("card"),
                "accent-secondary": token("accent"),
                "text-primary": token("ink"),
                "text-secondary": token("ink-3"),
                "text-muted": token("ink-faint"),
                "border-subtle": token("line"),
                "border-hover": token("line-strong"),
                warning: token("warn"),
                primary: token("accent"),
                "primary-container": token("accent-soft"),
                "on-primary": token("on-accent"),
                "on-primary-container": token("accent"),
                secondary: token("accent"),
                "on-secondary": token("on-accent"),
                background: token("page"),
                "on-background": token("ink"),
                "on-surface": token("ink"),
                "on-surface-variant": token("ink-3"),
                "surface-container": token("surface"),
                "surface-container-high": token("surface-hover"),
                "surface-container-highest": token("line"),
                "surface-container-low": token("surface"),
                "surface-container-lowest": token("page"),
                outline: token("line-strong"),
                "outline-variant": token("line"),
                error: token("danger"),
                "surface-variant": token("surface"),
                "surface-dim": token("page"),
                "surface-bright": token("card"),
                "surface-tint": token("accent"),
                "background-light": token("page"),
                "background-dark": token("page"),
                "surface-dark": token("surface"),
                "surface-light": token("card"),
            },
            fontFamily: {
                sans: ["Figtree", "system-ui", "-apple-system", "sans-serif"],
                display: ["Figtree", "system-ui", "sans-serif"],
                arabic: ["'Noto Sans Arabic'", "Figtree", "system-ui", "sans-serif"],
                /* LEGACY aliases */
                "display-hero": ["Figtree", "sans-serif"],
                "headline-section": ["Figtree", "sans-serif"],
                "body-lg": ["Figtree", "sans-serif"],
                "body-base": ["Figtree", "sans-serif"],
                "label-bold": ["Figtree", "sans-serif"],
                "caption-xs": ["Figtree", "sans-serif"],
            },
            fontSize: {
                /* The design's exact steps, as named utilities so the odd sizes
                   (11.5px, 13px) are not retyped as arbitrary values per page. */
                micro: ["11.5px", { lineHeight: "1.4" }],
                nav: ["12px", { lineHeight: "1.4" }],
                "nav-lg": ["14px", { lineHeight: "1.4" }],
                "body-sm": ["13px", { lineHeight: "1.5" }],
                hero: ["1.5rem", { lineHeight: "1.15", letterSpacing: "-0.02em" }],
                "hero-lg": ["1.75rem", { lineHeight: "1.15", letterSpacing: "-0.02em" }],
                "hero-xl": ["2.25rem", { lineHeight: "1.1", letterSpacing: "-0.025em" }],

                /* LEGACY named steps */
                "display-hero": ["2.25rem", { lineHeight: "1.1", fontWeight: "600", letterSpacing: "-0.025em" }],
                "headline-section": ["1.5rem", { lineHeight: "1.2", fontWeight: "600", letterSpacing: "-0.02em" }],
                "body-lg": ["1.0625rem", { lineHeight: "1.6", fontWeight: "400" }],
                "body-base": ["0.9375rem", { lineHeight: "1.6", fontWeight: "400" }],
                "label-bold": ["0.8125rem", { lineHeight: "1.25rem", fontWeight: "600" }],
                "caption-xs": ["0.75rem", { lineHeight: "1rem", fontWeight: "500" }],
            },
            spacing: {
                "container-max": "1280px",
                gutter: "1.5rem",
                "section-gap": "2.5rem",
                "card-padding": "1.5rem",
                "element-gap": "1rem",
            },
            borderRadius: {
                DEFAULT: "0.5rem",
                lg: "0.75rem",
                xl: "1rem",
                "2xl": "1.25rem",
                "3xl": "1.5rem",
                full: "9999px",
            },
            boxShadow: {
                sm: "var(--shadow-sm)",
                DEFAULT: "var(--shadow-sm)",
                md: "var(--shadow-md)",
                lg: "var(--shadow-lg)",
                /* The large media panels on the hero and sign-in pages. */
                panel: "var(--shadow-panel)",
                /* LEGACY: the old purple glows become plain elevation — a flat
                   light theme has no glow, but the class names are still in use. */
                glow: "var(--shadow-sm)",
                "glow-lg": "var(--shadow-md)",
                "glow-accent": "var(--shadow-sm)",
                card: "var(--shadow-sm)",
                "card-hover": "var(--shadow-md)",
            },
            transitionDuration: {
                DEFAULT: "200ms",
            },
            transitionTimingFunction: {
                /* New keys rather than overriding `out`/`in-out`: those two are
                   referenced by thousands of lines of existing markup, and
                   silently changing every transition on the site is not a
                   dashboard change. `ease-soft` is the deceleration the entry
                   animations and the tile hovers share. */
                soft: "cubic-bezier(0.23, 1, 0.32, 1)",
                snap: "cubic-bezier(0.77, 0, 0.175, 1)",
            },
            animation: {
                "fade-in": "fade-in 0.4s ease-out both",
                "fade-in-scale": "fade-in-scale 0.3s ease-out both",
                "slide-up": "slide-up 0.5s ease-out both",
                shimmer: "shimmer 1.5s ease-in-out infinite",
                /* LEGACY */
                float: "fade-in 0.4s ease-out both",
                gradient: "fade-in 0.4s ease-out both",
            },
        },
    },
    plugins: [],
}
