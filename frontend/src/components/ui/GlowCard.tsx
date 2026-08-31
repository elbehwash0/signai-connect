import type { CSSProperties, ReactNode } from 'react';
import BorderGlow from './BorderGlow';
import { useTheme } from '../../lib/theme';

/**
 * GlowCard — a card surface built on React Bits' BorderGlow.
 *
 * BorderGlow owns the surface it draws: background, 1px border, radius, shadow,
 * and the three glow layers. So it *replaces* `.glass-card` / `<Card>` at a call
 * site rather than decorating one — don't pass either alongside it.
 *
 * ── When to reach for this ──
 * Sparingly, and never as the default card. The effect draws the eye to whatever
 * it is on, so it only earns its place on a card the page actually wants looked
 * at first: the primary action, the hero panel, the one figure that matters. A
 * page where every card glows has told the reader nothing about where to start,
 * and the effect stops reading as intent and starts reading as a theme. Ordinary
 * content — list rows, policy prose, settings, tables — stays on `<Card>`.
 *
 * ── What this wrapper adds over upstream, and nothing else ──
 *  - The palette, per theme, so a toggle re-tints every glowing card on the site
 *    without the colours being retyped at each call site.
 *  - `backgroundColor` as the themed card colour *with its alpha*, so the card
 *    reads as glass over a live aurora. Upstream defaults to an opaque #120F17,
 *    which over the aurora would be a hole in the page.
 *  - Clipping and padding on the inner element, not on the card. The card has to
 *    stay `overflow: visible` or the outer glow — which hangs `glowRadius` px
 *    outside it — is cut off at the border. Putting the padding inside means the
 *    inner box spans the whole card, so art that bleeds past the padding is
 *    clipped by the card's own rounded edge and not by the padding's.
 *  - `decor` and `escape`, which split that one clip into two. See both props.
 */
export default function GlowCard({
    children,
    className = '',
    inner = '',
    radius = 24,
    decor,
    escape = false,
}: {
    children: ReactNode;
    className?: string;
    /** Padding and any layout the content needs, applied inside the card. */
    inner?: string;
    /** Matches whatever `rounded-*` the card would otherwise carry, in pixels. */
    radius?: number;
    /**
     * Decoration that must stay inside the card's edge, whatever `escape` says.
     *
     * This exists because the two are not the same request. A card's washes and
     * spheres are *of the card* — they are drawn oversized and cropped to it on
     * purpose, and a corner bloom that is 224px across inside a 96px corner is
     * only a corner bloom because the edge cuts it. The render in front of them
     * is not: it is an object sitting on the card, and an object that rises on
     * hover should rise past the frame.
     *
     * One `overflow: hidden` on the content box could not tell those apart —
     * it held the decoration in and sliced the render flat in the same
     * declaration. So the clip moves here, onto a layer of its own that spans
     * the card and carries nothing else, and the content box is free.
     */
    decor?: ReactNode;
    /**
     * Let the content box overflow the card.
     *
     * Opt-in, and deliberately so. Seven of the site's nine call sites hold copy,
     * fields and rows that have no business outside the border, and for those the
     * clip is a guard worth keeping — it is what stops a long unbroken string or a
     * mis-sized child from hanging over the page. Only the dashboard's two tile
     * families ask for this, because only they carry a render that lifts.
     *
     * Anything decorative in an escaping card belongs in `decor`.
     */
    escape?: boolean;
}) {
    const [theme] = useTheme();
    const dark = theme === 'dark';

    /* One trio, used twice: as upstream's `colors` (which drives the bloom's
       gradient stack) and as `--ring-a/b/c`, which index.css turns into the
       conic the travelling hairline is cut out of. Keeping them in one place is
       the point — the ring and the bloom have to agree.

       Light needs saturated mid-tones, not the tints the cards use elsewhere:
       `#3B82F6 / #8B7CF6 / #7DD3C7` read well against the dark card but vanish
       into a 78%-white one. These are the same three hues taken two steps
       deeper. Dark keeps the brighter set, where the card is what the ring has
       to out-read. */
    const ring = dark
        ? ['#60A5FA', '#A78BFA', '#22D3EE']
        : ['#1D4ED8', '#6D28D9', '#0E7490'];

    return (
        <BorderGlow
            className={className}
            style={
                { '--ring-a': ring[0], '--ring-b': ring[1], '--ring-c': ring[2] } as CSSProperties
            }
            /* `!overflow-*` beats upstream's `overflow: auto` on the inner
               element either way. Hidden is the default: left as `auto`, art that
               hangs past the right edge would each raise a horizontal scrollbar.
               Visible is `escape` — see the prop, and note that a card asking for
               it puts its decoration in `decor` rather than here. */
            innerClassName={`group ${escape ? '!overflow-visible' : '!overflow-hidden'} rounded-[inherit] ${inner}`.trim()}
            borderRadius={radius}
            backgroundColor={dark ? 'rgb(15 29 48 / 0.82)' : 'rgb(255 255 255 / 0.78)'}
            colors={ring}
            glowColor={dark ? '199 89 70' : '221 83 53'}
            /* Turned up well past upstream: the bloom spills further, the ring
               runs at full strength, and the lit arc is wider. `edgeSensitivity`
               only governs the non-hover state now — during hover the lap in
               index.css pins proximity at 100. */
            glowRadius={dark ? 76 : 62}
            glowIntensity={dark ? 2.6 : 2.2}
            coneSpread={32}
            edgeSensitivity={18}
            /* The interior wash is off. It is upstream's `::after` — the same mesh
               again, `soft-light`, filling the card inside the lit edge — and it
               assumes the opaque #120F17 card it ships with. Over a translucent
               card it comes out as a grey smear across the copy, which is not
               what the effect looks like on reactbits.dev. What that reference
               actually shows is the two edge layers: the coloured hairline on the
               border and the bloom outside it. Those are what is left here. */
            fillOpacity={0}
        >
            {/* The clipped layer, first so it sits under the content and under a
                stretched link. It spans the card rather than the padding box, and
                it inherits the radius, so what goes in here is cropped to exactly
                the edge the card draws — which is what it was cropped to before,
                when the clip was on the box around it. */}
            {decor && (
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
                >
                    {decor}
                </span>
            )}
            {children}
        </BorderGlow>
    );
}
