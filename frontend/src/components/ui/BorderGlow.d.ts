/** Types for the upstream BorderGlow next door, which is authored as JavaScript. */
import type { CSSProperties, ReactNode } from 'react';
export interface BorderGlowProps {
    children?: ReactNode;
    /** Classes for the card element itself (the `.border-glow-card` wrapper). */
    className?: string;
    /** How close the pointer must be to the edge for the glow to appear (0-100). */
    edgeSensitivity?: number;
    /** HSL values for the glow color, as "H S L" (e.g. "40 80 80"). */
    glowColor?: string;
    /** Background color of the card. Any CSS colour value, including var(). */
    backgroundColor?: string;
    /** Corner radius of the card in pixels. */
    borderRadius?: number;
    /** How far the outer glow extends beyond the card in pixels. */
    glowRadius?: number;
    /** Multiplier for glow opacity (0.1-3.0). */
    glowIntensity?: number;
    /** Width of the directional cone mask as a percentage (5-45). */
    coneSpread?: number;
    /** Play an intro sweep animation on mount. */
    animated?: boolean;
    /** Three hex colors for the mesh gradient border, distributed across positions. */
    colors?: string[];
    /** Opacity of the interior colour wash near the lit edge. */
    fillOpacity?: number;
    /** Classes for `.border-glow-inner`, which holds the children. */
    innerClassName?: string;
    /** Merged last over the computed custom properties. */
    style?: CSSProperties;
}

export default function BorderGlow(props: BorderGlowProps): JSX.Element;
