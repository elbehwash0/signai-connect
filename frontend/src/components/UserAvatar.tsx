import { useId, useState } from 'react';

export interface UserAvatarProps {
    url?: string | null;
    name: string;
    userId?: number | string;
    className?: string;
    onClick?: () => void;
    title?: string;
}

/**
 * The avatar for someone who has not uploaded a photograph — which, on a fresh
 * install, is everyone.
 *
 * It used to be one capital letter on a flat `bg-red-500` / `bg-pink-500` /
 * `bg-amber-500` from Tailwind's stock palette. Two problems with that. The
 * palette is not this app's: the site resolves every colour through the tokens
 * in `index.css` (blue accent, lavender, mint), so a row of stock reds and
 * ambers read as belonging to a different product, and `bg-amber-500` under
 * white text is 1.9:1 — unreadable at the `size-8` the header and the comment
 * threads use. And a flat disc with a letter on it is the same thing every
 * avatar service draws, so it looked generated rather than designed.
 *
 * What replaces it is drawn here, as inline SVG:
 *
 *   - a 135° gradient disc from one of six jewel pairs, all of them in the
 *     brand's cool half of the wheel and all deep enough that white text on
 *     them clears 4.5:1 at 13px — which is what the smallest instance renders;
 *   - a soft top-left highlight, so the disc is lit the same way the site's
 *     `--shadow-panel` surfaces are rather than being a flat fill;
 *   - three quarter-arcs emanating from the bottom-right corner at low opacity.
 *     That is the motif: a signal leaving a source. A hand would have been the
 *     obvious mark for a sign-language app, but the same hand on every avatar
 *     carries no identity, and the arcs give the disc texture at `size-20`
 *     while disappearing into it at `size-8`;
 *   - one or two initials in Figtree 600, sized off the viewBox so a single
 *     component is correct at every diameter without a size prop.
 *
 * No network request, nothing to 404, and both themes get the same disc — the
 * pairs are saturated mid-tones, which sit correctly on the light page and on
 * the near-black dark one.
 */
/*
 * Six pairs, gradient start first. Every start colour was measured against white
 * and clears 5.1:1 — the first draft used teal-600 (#0D9488, 3.7:1) and sky-600
 * (#0284C7, 4.1:1), which fail at the 13px the `size-8` instances render, so
 * both families are one step deeper here. They have to be measured at the start
 * colour rather than the end because the gradient runs light-to-dark down the
 * diagonal and the highlight lifts the top-left further still.
 */
const PALETTES = [
    { from: '#2563EB', to: '#1D4ED8' }, // the accent itself
    { from: '#4F46E5', to: '#4338CA' },
    { from: '#7C3AED', to: '#6D28D9' },
    { from: '#A21CAF', to: '#86198F' },
    { from: '#0F766E', to: '#115E59' },
    { from: '#0369A1', to: '#075985' },
] as const;

/**
 * Which of the six a person gets.
 *
 * Keyed on the name first and the id only as a fallback, which is deliberate and
 * not the more obvious way round: two of the fourteen call sites (the mention
 * list and the notification rows) have a name but no id, so hashing the id first
 * would give the same person a different colour in those two places than in the
 * feed. A rename changing someone's colour is the cheaper defect.
 */
function paletteFor(key: string) {
    let hash = 0;
    for (let i = 0; i < key.length; i += 1) {
        hash = key.charCodeAt(i) + ((hash << 5) - hash);
        hash |= 0; // keep it in int32 so long names cannot drift into float space
    }
    return PALETTES[Math.abs(hash) % PALETTES.length];
}

/**
 * One or two letters.
 *
 * The cut at `@` is not cosmetic: several accounts in the database have an
 * e-mail address as their display name, and the last "word" of
 * `someone.else@gmail.com` is the domain — so the naive first-and-last rule
 * produced "SG" for a person called Someone Else. Spread rather than `charAt`
 * because a name can begin outside the BMP.
 */
function initialsOf(raw: string): string {
    const label = (raw || '').split('@')[0].replace(/[._\-+]+/g, ' ').trim();
    const words = label.split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    const first = [...words[0]][0] ?? '';
    const last = words.length > 1 ? ([...words[words.length - 1]][0] ?? '') : '';
    return (first + last).toLocaleUpperCase();
}

/* Quarter-arcs centred on the bottom-right corner of the viewBox. Radii chosen
   so the outermost still crosses the disc rather than grazing its edge. */
const ARC_RADII = [34, 52, 70];

function GeneratedAvatar({ name, userId }: { name: string; userId?: number | string }) {
    /* React's generated ids contain colons, which are legal in an XML id but not
       in the `url(#...)` reference once a bundler or a sanitiser touches it. */
    const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const { from, to } = paletteFor(String(name || userId || 'User'));
    const initials = initialsOf(String(name || userId || ''));

    return (
        <svg
            viewBox="0 0 100 100"
            /* Percentages rather than relying on `size-full` alone. An <svg> with
               no sizing falls back to its spec default of 300x300, so a caller
               who passes a className with no size in it got a 300px avatar that
               shoved the row it was in off the page. Collapsing is the better
               failure. */
            width="100%"
            height="100%"
            aria-hidden="true"
            className="block size-full"
            /* Not inherited: the avatar is rendered inside `.nums` columns and
               inside Arabic-font blocks, and the initials must be the display
               face in both. */
            style={{ fontFamily: 'Figtree, system-ui, sans-serif' }}
        >
            <defs>
                <linearGradient id={`g${uid}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor={from} />
                    <stop offset="1" stopColor={to} />
                </linearGradient>
                {/* The lit corner. Offset up and left so it reads as one light
                    source shared with the site's panel shadows — and so it has
                    decayed by the time it reaches the initials, which is what
                    keeps the measured contrast above honest. */}
                <radialGradient id={`h${uid}`} cx="0.28" cy="0.2" r="0.7">
                    <stop offset="0" stopColor="#fff" stopOpacity="0.18" />
                    <stop offset="1" stopColor="#fff" stopOpacity="0" />
                </radialGradient>
                <clipPath id={`c${uid}`}>
                    <circle cx="50" cy="50" r="50" />
                </clipPath>
            </defs>

            <g clipPath={`url(#c${uid})`}>
                <rect width="100" height="100" fill={`url(#g${uid})`} />
                {ARC_RADII.map((r) => (
                    <path
                        key={r}
                        d={`M ${100 - r} 100 A ${r} ${r} 0 0 1 100 ${100 - r}`}
                        fill="none"
                        stroke="#fff"
                        strokeOpacity="0.14"
                        strokeWidth="5"
                    />
                ))}
                <rect width="100" height="100" fill={`url(#h${uid})`} />
            </g>

            <text
                x="50"
                y="51"
                textAnchor="middle"
                dominantBaseline="central"
                fill="#fff"
                fontSize={initials.length > 1 ? 39 : 46}
                fontWeight="600"
                letterSpacing="-0.02em"
            >
                {initials}
            </text>
        </svg>
    );
}

export default function UserAvatar({
    url,
    name,
    userId,
    className = 'size-10',
    onClick,
    title,
}: UserAvatarProps) {
    /* Which url failed, rather than a boolean: a boolean latches, so once one
       photo 404'd the next person rendered by the same list slot would keep the
       fallback even though their photo is fine. */
    const [failedUrl, setFailedUrl] = useState<string | null>(null);

    const isClickable = !!onClick;
    const clickClasses = isClickable
        ? 'cursor-pointer transition-[transform,opacity] duration-200 motion-reduce:transform-none motion-reduce:transition-none active:scale-95 hover:opacity-90'
        : '';
    // A div with an onClick cannot be reached by Tab and does not fire on Enter.
    // Where the avatar is the control, make it behave like one.
    const a11y = isClickable
        ? {
            role: 'button' as const,
            tabIndex: 0,
            onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onClick?.();
                }
            },
        }
        : {};

    const showPhoto = !!url && failedUrl !== url;

    return (
        <div
            onClick={onClick}
            title={title}
            aria-label={isClickable ? title || name : undefined}
            {...a11y}
            className={`${className} ${clickClasses} relative overflow-hidden rounded-full border border-line flex-shrink-0`}
        >
            {showPhoto ? (
                /* An <img> rather than the `backgroundImage` this used to set.
                   A CSS url() cannot report a failure, and it will: profile
                   photos live in `backend/media/`, which is gitignored and so is
                   not part of a deployment — every row that points at one from
                   before the deploy resolves to a 404, and the old version drew
                   an empty circle for it with no way to notice. It also had to
                   interpolate the url into a CSS string, which a filename
                   containing a quote or a bracket breaks outright. */
                <img
                    src={url!}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailedUrl(url!)}
                    className="size-full object-cover"
                />
            ) : (
                <GeneratedAvatar name={name} userId={userId} />
            )}
        </div>
    );
}

