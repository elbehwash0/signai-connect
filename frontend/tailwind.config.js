/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    darkMode: "class",
    theme: {
        extend: {
            colors: {
                /* ── SignAI v2 Palette ── */
                "bg": "#06060b",
                "surface": "#0d0d14",
                "surface-elevated": "#14141f",
                "surface-hover": "#1a1a28",
                
                /* Accents */
                "accent": "#6C5CE7",
                "accent-secondary": "#00CEC9",
                "accent-soft": "rgba(108, 92, 231, 0.15)",
                
                /* Text */
                "text-primary": "#F0F0F8",
                "text-secondary": "#8888A0",
                "text-muted": "#555568",
                
                /* Borders */
                "border-subtle": "rgba(255, 255, 255, 0.06)",
                "border-hover": "rgba(255, 255, 255, 0.12)",

                /* Semantic */
                "success": "#34D399",
                "warning": "#FBBF24",
                "danger": "#F87171",
                "info": "#60A5FA",
                
                /* ── Legacy tokens (for backward compatibility) ── */
                "primary": "#6C5CE7",
                "primary-container": "#6C5CE7",
                "on-primary": "#ffffff",
                "on-primary-container": "#ffffff",
                "secondary": "#00CEC9",
                "on-secondary": "#003913",
                "background": "#06060b",
                "on-background": "#F0F0F8",
                "on-surface": "#F0F0F8",
                "on-surface-variant": "#8888A0",
                "surface-container": "#14141f",
                "surface-container-high": "#1a1a28",
                "surface-container-highest": "#222230",
                "surface-container-low": "#0d0d14",
                "surface-container-lowest": "#06060b",
                "outline": "#555568",
                "outline-variant": "rgba(255, 255, 255, 0.08)",
                "error": "#F87171",
                "surface-variant": "#1a1a28",
                "surface-dim": "#06060b",
                "surface-bright": "#2a2a3a",
                "surface-tint": "#6C5CE7",
                "background-light": "#f6f6f8",
                "background-dark": "#06060b",
                "surface-dark": "#0d0d14",
                "surface-light": "#ffffff",
            },
            fontFamily: {
                "sans": ["Inter", "system-ui", "-apple-system", "sans-serif"],
                "display": ["Inter", "sans-serif"],
                "display-hero": ["Inter"],
                "headline-section": ["Inter"],
                "body-lg": ["Inter"],
                "body-base": ["Inter"],
                "label-bold": ["Inter"],
                "caption-xs": ["Inter"],
            },
            fontSize: {
                "display-hero": ["2.5rem", { lineHeight: "3rem", fontWeight: "800", letterSpacing: "-0.025em" }],
                "headline-section": ["1.5rem", { lineHeight: "2rem", fontWeight: "700", letterSpacing: "-0.01em" }],
                "body-lg": ["1.125rem", { lineHeight: "1.75rem", fontWeight: "400" }],
                "body-base": ["0.9375rem", { lineHeight: "1.5rem", fontWeight: "400" }],
                "label-bold": ["0.8125rem", { lineHeight: "1.25rem", fontWeight: "600" }],
                "caption-xs": ["0.75rem", { lineHeight: "1rem", fontWeight: "500" }],
            },
            spacing: {
                "container-max": "1280px",
                "gutter": "1.5rem",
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
                'glow': '0 0 30px rgba(108, 92, 231, 0.15)',
                'glow-lg': '0 0 60px rgba(108, 92, 231, 0.25)',
                'glow-accent': '0 0 20px rgba(108, 92, 231, 0.3)',
                'card': '0 4px 12px rgba(0, 0, 0, 0.4)',
                'card-hover': '0 8px 30px rgba(0, 0, 0, 0.5)',
            },
            animation: {
                'float': 'float 3s ease-in-out infinite',
                'fade-in': 'fade-in 0.4s ease-out both',
                'fade-in-scale': 'fade-in-scale 0.3s ease-out both',
                'slide-up': 'slide-up 0.5s ease-out both',
                'gradient': 'gradient-shift 3s ease infinite',
                'shimmer': 'shimmer 1.5s ease-in-out infinite',
            },
        },
    },
    plugins: [],
}
