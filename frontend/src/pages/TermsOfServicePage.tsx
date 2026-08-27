import PageShell from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Prose, { Callout, ProseList, Section, Term, type ProseSection } from '../components/ui/Prose';
import { Warning } from '../components/ui/icons';

const sections: ProseSection[] = [
    { id: 'introduction', label: 'The agreement' },
    { id: 'accuracy', label: 'Accuracy of translations' },
    { id: 'user-conduct', label: 'Acceptable use' },
    { id: 'content', label: 'Your content' },
    { id: 'intellectual-property', label: 'Intellectual property' },
    { id: 'liability', label: 'Liability' },
];

export default function TermsOfServicePage() {
    return (
        <PageShell contained background={<AuroraBackground />}>
            <Prose
                title="Terms of service"
                updated="Last updated 26 August 2026"
                intro="These terms cover the SignAI web app — the translator, the dictionary, the lessons and the community feed. Using any of them means agreeing to what is below."
                sections={sections}
            >
                <Section id="introduction" n={1} title="The agreement">
                    <p>
                        By creating an account or using SignAI you accept these terms. If you are
                        using it on behalf of a school or organisation, you confirm you are allowed
                        to accept them for that organisation.
                    </p>
                    <p>
                        SignAI is a web application. There is no mobile app, and anything presenting
                        itself as one is not ours.
                    </p>
                </Section>

                <Section id="accuracy" n={2} title="Accuracy of translations">
                    <Callout icon={Warning} title="Do not rely on this in an emergency" tone="warn">
                        <p>
                            Translation and recognition are produced by machine-learning models. They
                            miss words that are not in the vocabulary, they flatten regional
                            variation, and sign-to-text recognition depends heavily on lighting and
                            camera angle.
                        </p>
                        <p>
                            SignAI is built for learning and everyday communication. It is{' '}
                            <Term>not</Term> a substitute for a qualified interpreter in medical,
                            legal, or emergency situations.
                        </p>
                    </Callout>
                    <p>
                        Where a word is outside the dictionary the app tells you rather than guessing
                        silently. If you see a translation that looks wrong, it probably is — report
                        it and it can be corrected in the dataset.
                    </p>
                </Section>

                <Section id="user-conduct" n={3} title="Acceptable use">
                    <p>Using SignAI, you agree not to:</p>
                    <ProseList>
                        <li>
                            <Term>Attack the platform.</Term> No attempting to break, overload, or
                            gain unauthorised access to the app, the models, or the accounts of
                            others.
                        </li>
                        <li>
                            <Term>Post harmful content.</Term> The community feed is shared with
                            learners, including children. Harassment, hate speech and obscene
                            material get posts and accounts removed.
                        </li>
                        <li>
                            <Term>Scrape at scale.</Term> The dictionary and sign data are here to be
                            used by people learning, not harvested by automated clients.
                        </li>
                        <li>
                            <Term>Impersonate.</Term> Do not present yourself as another user, as a
                            certified interpreter you are not, or as SignAI itself.
                        </li>
                    </ProseList>
                </Section>

                <Section id="content" n={4} title="Your content">
                    <p>
                        Posts and comments you write stay yours. Publishing them here grants us only
                        what is needed to show them to other users of the app — nothing more, and
                        nothing that survives you deleting them.
                    </p>
                    <p>
                        You can delete your own posts and comments at any time from the feed or your
                        profile. Moderators may also remove content that breaks the rules above.
                    </p>
                </Section>

                <Section id="intellectual-property" n={5} title="Intellectual property">
                    <p>
                        The app's code, interface, models and dictionary compilation belong to their
                        respective owners and are licensed to you for personal use of the service.
                        You get a personal, non-transferable, revocable licence to use SignAI; you do
                        not acquire any ownership in it.
                    </p>
                    <p>
                        The sign language itself belongs to the communities that use it. Nothing here
                        claims ownership over a sign.
                    </p>
                </Section>

                <Section id="liability" n={6} title="Liability">
                    <p>
                        The service is provided as it is. To the extent the law allows, we are not
                        liable for indirect or consequential losses arising from using it or from
                        being unable to use it — including loss of data held only in your browser.
                    </p>
                    <p>
                        Nothing in this section limits any liability that cannot legally be limited.
                    </p>
                </Section>
            </Prose>
        </PageShell>
    );
}
