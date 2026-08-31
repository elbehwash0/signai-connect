import { Videocam, RecordVoiceOver } from './icons';
import { SegmentedNav } from './Pill';

/**
 * The switch between the two translation directions.
 *
 * It lives here rather than in either page because both pages need it and neither
 * owns it: dropping it from one silently strands the other. The header bar now
 * treats both modes as one destination — `APP_LINKS` gives Translate `/translation`
 * as an `also` — so this control is what says *which* mode, and the bar says only
 * that the reader is translating.
 */
export default function TranslationModes({ className = '' }: { className?: string }) {
    return (
        <SegmentedNav
            label="Translation mode"
            className={className}
            segments={[
                { to: '/translation', label: <><Videocam size={16} aria-hidden="true" />Sign to text</> },
                { to: '/text-to-sign', label: <><RecordVoiceOver size={16} aria-hidden="true" />Text to sign</> },
            ]}
        />
    );
}
