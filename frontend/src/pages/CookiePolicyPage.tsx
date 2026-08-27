import { useState } from 'react';
import PageShell from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Prose, { Callout, ProseList, Section, Term, type ProseSection } from '../components/ui/Prose';
import Button from '../components/ui/Button';
import { Cookie } from '../components/ui/icons';

const sections: ProseSection[] = [
    { id: 'what', label: 'What we store' },
    { id: 'why', label: 'Why we store it' },
    { id: 'no-tracking', label: 'What we do not use' },
    { id: 'managing', label: 'Clearing it' },
];

/* The keys the app writes for its own features, as opposed to the two that keep
   you signed in. Listed here rather than matched by prefix so that clearing
   "your data" cannot quietly take your session with it. */
const LOCAL_PREFIXES = ['signai_'];
const KEEP = ['access_token', 'refresh_token', 'user_id', 'user_name', 'user_role'];

function localKeys(): string[] {
    const out: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key || KEEP.includes(key)) continue;
        if (LOCAL_PREFIXES.some((p) => key.startsWith(p)) || key === 'theme') out.push(key);
    }
    return out;
}

export default function CookiePolicyPage() {
    const [cleared, setCleared] = useState(false);

    const clear = () => {
        localKeys().forEach((k) => localStorage.removeItem(k));
        setCleared(true);
    };

    return (
        <PageShell contained background={<AuroraBackground />}>
            <Prose
                title="Cookies and local storage"
                updated="Last updated 26 August 2026"
                intro="SignAI keeps a small amount of data in your browser so that you stay signed in and your progress survives a refresh. This page lists all of it."
                sections={sections}
            >
                <Section id="what" n={1} title="What we store">
                    <Callout icon={Cookie} title="No advertising or analytics cookies" tone="success">
                        <p>
                            The app sets no third-party cookies and runs no advertising or analytics
                            trackers. Everything below is first-party data held in your browser's
                            own local storage, readable only by this site.
                        </p>
                    </Callout>
                    <ProseList>
                        <li>
                            <Term>Session tokens.</Term> Two tokens that prove you are signed in.
                            Removing them signs you out.
                        </li>
                        <li>
                            <Term>Your identity for display.</Term> Your user id, name, role and
                            profile picture, so the header can greet you without a round trip.
                        </li>
                        <li>
                            <Term>Lesson progress.</Term> Which units you have unlocked and
                            completed, and your practice streak, per account.
                        </li>
                        <li>
                            <Term>Translation history.</Term> The recent sentences you translated, so
                            the dashboard can offer them again.
                        </li>
                        <li>
                            <Term>Theme.</Term> Whether you chose light or dark.
                        </li>
                    </ProseList>
                </Section>

                <Section id="why" n={2} title="Why we store it">
                    <p>
                        Each item exists because a feature would otherwise break. Without the tokens
                        you would sign in on every page load; without the progress keys a lesson you
                        finished would lock itself again; without the theme key the site would flash
                        back to its default on every visit.
                    </p>
                    <p>
                        Lesson progress and history are held on the device rather than on our servers,
                        which means they do not follow you to another browser — and also that they
                        are not sitting in a database we could lose.
                    </p>
                </Section>

                <Section id="no-tracking" n={3} title="What we do not use">
                    <p>
                        There is no consent banner on this site because there is nothing to consent
                        to: no marketing pixels, no cross-site identifiers, no fingerprinting, and no
                        cookie that follows you off the site. If that changes, this page changes
                        first and you will be asked.
                    </p>
                </Section>

                <Section id="managing" n={4} title="Clearing it">
                    <p>
                        The button below removes the app's own stored data on this device — lesson
                        progress, translation history, your streak and your theme choice. It leaves
                        your session alone, so you stay signed in.
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                        <Button variant="outline" onClick={clear} disabled={cleared}>
                            {cleared ? 'Cleared' : 'Clear stored data on this device'}
                        </Button>
                        {cleared && (
                            <span role="status" className="text-body-sm text-ink-3">
                                Progress and history removed. You are still signed in.
                            </span>
                        )}
                    </div>
                    <p>
                        Your browser can also block or delete site data for any site, including this
                        one, from its own settings:{' '}
                        <BrowserLink href="https://support.google.com/chrome/answer/95647">
                            Chrome
                        </BrowserLink>
                        ,{' '}
                        <BrowserLink href="https://support.apple.com/guide/safari/sfri11471/mac">
                            Safari
                        </BrowserLink>
                        ,{' '}
                        <BrowserLink href="https://support.mozilla.org/en-US/kb/enhanced-tracking-protection-firefox-desktop">
                            Firefox
                        </BrowserLink>
                        ,{' '}
                        <BrowserLink href="https://support.microsoft.com/en-us/microsoft-edge/delete-and-manage-cookies-in-microsoft-edge-168dab11-0753-043d-7c16-ede5947fc64d">
                            Edge
                        </BrowserLink>
                        .
                    </p>
                </Section>
            </Prose>
        </PageShell>
    );
}

function BrowserLink({ href, children }: { href: string; children: string }) {
    return (
        <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-accent underline decoration-accent/30 underline-offset-2 transition-colors duration-200 hover:decoration-accent"
        >
            {children}
        </a>
    );
}
