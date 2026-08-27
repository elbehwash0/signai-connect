import PageShell from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Prose, { Callout, ProseList, Section, Term, type ProseSection } from '../components/ui/Prose';
import { Videocam } from '../components/ui/icons';

const sections: ProseSection[] = [
    { id: 'introduction', label: 'Introduction' },
    { id: 'data-collection', label: 'What we collect' },
    { id: 'camera', label: 'Camera and video' },
    { id: 'data-security', label: 'Security' },
    { id: 'user-rights', label: 'Your rights' },
];

export default function PrivacyPolicyPage() {
    return (
        <PageShell contained background={<AuroraBackground />}>
            <Prose
                title="Privacy policy"
                updated="Last updated 26 August 2026"
                intro="SignAI translates between Arabic text and Arabic sign language. That means it handles two kinds of sensitive material — what you write, and what your camera sees. This page says what happens to each."
                sections={sections}
            >
                <Section id="introduction" n={1} title="Introduction">
                    <p>
                        This policy covers the SignAI web app: the translator, the dictionary, the
                        lessons, and the community feed. It describes the data those features need
                        in order to work, and what we do with it afterwards.
                    </p>
                    <p>
                        It is written against what the software actually does today. Where a
                        practice is still being built out, this page says so rather than promising
                        it.
                    </p>
                </Section>

                <Section id="data-collection" n={2} title="What we collect">
                    <ProseList>
                        <li>
                            <Term>Account details.</Term> Your name, email address and role, so that
                            your lessons, translation history and posts belong to you and not to
                            everyone sharing the browser.
                        </li>
                        <li>
                            <Term>Text you translate.</Term> Sentences you type into the translator
                            are sent to the sign-generation service so it can return an animation.
                        </li>
                        <li>
                            <Term>Community content.</Term> Posts, comments and reactions you
                            publish, which are visible to other signed-in users by design.
                        </li>
                        <li>
                            <Term>Lesson progress.</Term> Which units you have unlocked and
                            completed, and your practice streak. This is kept in your browser's
                            local storage on this device, not on our servers.
                        </li>
                    </ProseList>
                </Section>

                <Section id="camera" n={3} title="Camera and video">
                    <Callout icon={Videocam} title="Your camera feed leaves the browser" tone="warn">
                        <p>
                            Sign-to-text recognition needs a model that does not run in the browser.
                            When you start the camera, frames are streamed over a websocket to the
                            recognition service for as long as the camera is on, and predictions come
                            back the same way.
                        </p>
                        <p>
                            Frames are used to produce that prediction and are not written to disk or
                            kept after the session ends. The camera only starts when you press the
                            button, and stopping it closes the stream.
                        </p>
                    </Callout>
                    <p>
                        In the current deployment the recognition service runs alongside the app
                        rather than on a third-party platform, so the video is not shared with anyone
                        else. If you would rather not stream video at all, every other feature — the
                        translator, dictionary and lessons — works without the camera.
                    </p>
                </Section>

                <Section id="data-security" n={4} title="Security">
                    <p>
                        Sessions are authenticated with short-lived tokens, and requests to the API
                        carry that token rather than your password. Passwords are stored hashed and
                        are never readable, including by us.
                    </p>
                    <p>
                        Anything held in your browser's local storage — lesson progress, translation
                        history, your streak — is only as private as the device it sits on. On a
                        shared computer, sign out when you are done.
                    </p>
                </Section>

                <Section id="user-rights" n={5} title="Your rights">
                    <p>
                        You can edit your profile and change your name or picture from your profile
                        page, and delete any post or comment you have written. Lesson progress kept
                        on this device is cleared by signing out.
                    </p>
                    <p>
                        There is no self-service export or account-deletion button yet. Until there
                        is, email us and we will do it by hand — we would rather say that than show
                        you a control that does not work.
                    </p>
                </Section>
            </Prose>
        </PageShell>
    );
}
