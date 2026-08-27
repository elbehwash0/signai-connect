import PageShell from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Prose, { Callout, ProseList, Section, Term, type ProseSection } from '../components/ui/Prose';
import { ButtonLink } from '../components/ui/Button';
import { Handshake } from '../components/ui/icons';

const sections: ProseSection[] = [
    { id: 'commitment', label: 'Our commitment' },
    { id: 'standards', label: 'Standards we target' },
    { id: 'what-works', label: 'What is in place' },
    { id: 'gaps', label: 'Known gaps' },
    { id: 'feedback', label: 'Telling us' },
];

export default function AccessibilityPage() {
    return (
        <PageShell contained background={<AuroraBackground />}>
            <Prose
                title="Accessibility"
                updated="Last updated 26 August 2026"
                intro="An app about sign language has no excuse for being hard to use. This page states what is actually true of the interface today, and what is not yet."
                sections={sections}
            >
                <Section id="commitment" n={1} title="Our commitment">
                    <Callout icon={Handshake} title="Written from the code, not from an aspiration" tone="accent">
                        <p>
                            Every claim below describes behaviour you can check in the interface right
                            now. Where something is planned but not built, it is in{' '}
                            <Term>Known gaps</Term> instead of being listed as a feature.
                        </p>
                    </Callout>
                    <p>
                        SignAI's audience includes deaf and hard-of-hearing users, learners with
                        limited Arabic literacy, and people using the app one-handed on a phone. Those
                        needs shape the interface rather than being layered on afterwards.
                    </p>
                </Section>

                <Section id="standards" n={2} title="Standards we target">
                    <p>
                        The interface is built against WCAG 2.2 Level AA. That is the target, not a
                        certification — no third-party audit has been carried out, and saying
                        otherwise would be a claim we cannot back.
                    </p>
                    <p>
                        Colour is defined once as a set of semantic tokens and reused everywhere,
                        which is why light and dark both hold their contrast instead of one being an
                        afterthought.
                    </p>
                </Section>

                <Section id="what-works" n={3} title="What is in place">
                    <ProseList>
                        <li>
                            <Term>Contrast in both themes.</Term> Body text and controls meet the AA
                            contrast ratio in light and dark alike, because both are generated from
                            the same token set rather than hand-picked per page.
                        </li>
                        <li>
                            <Term>Reduced motion is honoured.</Term> If your system asks for less
                            motion, the entry animations collapse to a plain fade and the hero video
                            does not autoplay. This is wired through every animated component, not
                            just the front page.
                        </li>
                        <li>
                            <Term>Touch targets.</Term> Buttons and inputs are at least 44px tall,
                            with icon-only buttons carrying a real accessible name rather than a
                            tooltip.
                        </li>
                        <li>
                            <Term>Keyboard reachable.</Term> Navigation, forms, the translator and the
                            dictionary filters all work from the keyboard, and focus rings are visible
                            rather than removed for neatness.
                        </li>
                        <li>
                            <Term>Form errors are announced.</Term> Validation messages sit next to
                            the field they belong to and are marked so a screen reader reads them when
                            they appear.
                        </li>
                        <li>
                            <Term>Status is never colour alone.</Term> Anything shown with a coloured
                            dot or badge also carries a text label.
                        </li>
                    </ProseList>
                </Section>

                <Section id="gaps" n={4} title="Known gaps">
                    <p>
                        These are real and outstanding. They are listed so that nobody discovers them
                        the hard way.
                    </p>
                    <ProseList>
                        <li>
                            <Term>No signed interface.</Term> The app teaches and translates sign
                            language, but its own navigation and instructions are text. Signed
                            walkthroughs of the core flows are not built.
                        </li>
                        <li>
                            <Term>The skeleton player has no captions.</Term> Generated animations
                            show the sign but do not display the gloss alongside it in every view.
                        </li>
                        <li>
                            <Term>Camera recognition needs good conditions.</Term> It expects
                            reasonable lighting and a clear view of both hands, which is an
                            accessibility limit as much as a technical one.
                        </li>
                        <li>
                            <Term>No independent audit.</Term> Testing so far is our own, with
                            keyboard, screen reader and reduced-motion checks — not an external
                            review.
                        </li>
                    </ProseList>
                </Section>

                <Section id="feedback" n={5} title="Telling us">
                    <p>
                        If something blocks you, the fastest fix starts with hearing about it. Tell us
                        what you were trying to do, what happened, and what you were using — browser,
                        screen reader, phone or desktop.
                    </p>
                    <div className="pt-1">
                        <ButtonLink to="/contact" variant="outline">
                            Report an accessibility problem
                        </ButtonLink>
                    </div>
                </Section>
            </Prose>
        </PageShell>
    );
}
