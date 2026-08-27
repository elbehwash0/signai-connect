/** Types for the ogl-based Aurora next door, which is authored as JavaScript. */
export interface AuroraProps {
    /** Exactly three hex colours: left, middle, right of the ramp. */
    colorStops?: [string, string, string] | string[];
    /** How far the curtain's height wanders. 0.7–0.8 stays atmospheric. */
    amplitude?: number;
    /** Softness of the curtain's edge. Higher is more diffuse. */
    blend?: number;
    /** Clock multiplier. Around 0.2 reads as ambient light, not animation. */
    speed?: number;
    /** Lean the curtain toward the pointer. Off by default (upstream behaviour). */
    mouseInteraction?: boolean;
    /** Scales the lean. 1 is the tuned default; 0 is the same as off. */
    mouseStrength?: number;
    /**
     * Stop drawing without tearing the context down — for a route that covers
     * this layer completely. Read live each frame, so it is not part of the setup
     * key; the first frame always draws regardless.
     */
    paused?: boolean;
    className?: string;
}

export default function Aurora(props: AuroraProps): JSX.Element;
