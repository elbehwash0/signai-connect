interface LogoProps {
    /** Rendered size in px. The design uses 18 inside a 40–44px circular pill. */
    size?: number;
    className?: string;
}

/**
 * The SignAI mark.
 *
 * Painted with `currentColor` rather than a fixed grey so it follows the text
 * colour of whatever pill it sits in and survives the dark toggle without a
 * second copy of the path.
 */
export default function Logo({ size = 18, className = '' }: LogoProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 256 256"
            fill="none"
            className={className}
            aria-hidden="true"
            focusable="false"
        >
            <path
                fill="currentColor"
                d="M 160 88 L 194 34 L 216 0 L 256 0 L 256 40 L 221.5 93.5 L 200 128 L 256 128 L 256 256 L 96 256 L 96 168 L 64.246 220 L 40 256 L 0 256 L 0 216 L 34 162 L 56 128 L 0 128 L 0 0 L 160 0 Z"
            />
        </svg>
    );
}
