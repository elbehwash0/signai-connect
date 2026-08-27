import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import HeroVideo from '../components/ui/HeroVideo';
import SiteFooter from '../components/ui/SiteFooter';
import Card from '../components/ui/Card';
import Badge, { BadgeLink } from '../components/ui/Badge';
import { ButtonLink } from '../components/ui/Button';
import SplitHeadline from '../components/ui/SplitHeadline';
import { useAuth } from '../lib/auth';
import { fetchAvailableWords } from '../lib/signApi';
import {
    Forum,
    Memory,
    MenuBook,
    Mic,
    School,
    Security,
    Translate,
    Videocam,
    WavingHand,
} from '../components/ui/icons';

/**
 * Public landing page.
 *
 * Two things it is careful about, because both were wrong before:
 *
 * 1. Every claim is something the app does. The old copy advertised "3D Avatar
 *    Generation" and "lifelike 3D avatars" — the renderer draws a 2D skeleton —
 *    plus "10,000+ translations daily" and "85% improved accuracy", neither of
 *    which is measured anywhere.
 * 2. Every link says where it actually goes. The translator, dictionary, lessons
 *    and feed are all behind `ProtectedRoute`, which sends a signed-out visitor
 *    to /login. So when there is no session the links point at /login and are
 *    labelled that way, rather than promising a translator and delivering a
 *    login form.
 */
export default function LandingPage() {
    const { isLoggedIn } = useAuth();
    const [wordCount, setWordCount] = useState<number | null>(null);

    // The vocabulary size is read from the service that owns it rather than
    // typed in, so the number here cannot drift from the number in the
    // dictionary. If the sign service is not running the copy simply omits it.
    useEffect(() => {
        const ac = new AbortController();
        fetchAvailableWords({ signal: ac.signal })
            .then((data) => {
                const total = data.counts?.total ?? data.words?.length;
                if (typeof total === 'number' && total > 0) setWordCount(total);
            })
            .catch(() => {});
        return () => ac.abort();
    }, []);

    // ContactUs, PrivacyPolicy and Team all navigate('/#features'), and the
    // route container's own scroll reset deliberately defers to this handler
    // when a hash is present.
    //
    // Instant, and before paint. This used to be a 150ms `setTimeout` running a
    // *smooth* `scrollIntoView`, which put a scroll animation on the main thread
    // in the middle of the 616ms route entrance — the container fading and
    // scaling, eleven blocks resolving out of a blur, and the document scrolling
    // a whole viewport underneath all of it. A deep link was the single most
    // expensive navigation in the app for exactly that reason. Arriving already
    // at the section costs one scroll offset write and lets the entrance play
    // where the reader is going to be looking. `useLayoutEffect` is what makes
    // it invisible: it runs before the browser paints the first frame, so there
    // is no frame in which the page is at the top. The hero is `min-h-[100svh]`,
    // a definite height that does not depend on the clip or any image loading,
    // so the offset is correct on first layout.
    useLayoutEffect(() => {
        const id = window.location.hash.replace('#', '');
        if (!id) return;
        document.getElementById(id)?.scrollIntoView({ behavior: 'instant', block: 'start' });
    }, []);

    const signs = wordCount ? wordCount.toLocaleString('en-US') : null;

    return (
        <div data-reveal-root="" className="relative flex-1 bg-page text-ink">
            {/* ── Hero ──
                The clip fills the viewport behind everything, navbar included: no
                frame, no border, no radius, and nothing drawn on top of it.

                The header is no longer a child of this stack — App.tsx renders it
                once for the whole app, above the route container — so the hero
                pulls itself up by the header's own measured height to get back
                underneath it, and pads its content down by the same amount so the
                copy still starts below the pills. Measured, not written down:
                `--header-h` comes from a ResizeObserver in SiteHeader, so this
                survives the `sm` breakpoint step and any future shrink-on-scroll.

                Nothing on top of the hand is the point. The faded hand was a
                bottom-up scrim of the page colour, added to keep this copy
                legible — but the hand is in the bottom half of the frame, so it
                dimmed the subject. A left-to-right version fails the same way:
                the hand starts 39% into the frame, so any wash wide enough to
                cover this column still lands on it. What the dark theme gets
                instead is a corner gradient too small to reach the hand, and the
                light theme gets none at all — there the clip's ground already is
                the page colour.

                No `overflow-hidden` here — it would clip the header's dropdown and
                mobile sheet. HeroVideo clips itself. */}
            <div className="relative min-h-[100svh] mt-[calc(var(--header-h)*-1)]">
                <HeroVideo scrim />

                <div className="relative z-10 flex flex-col min-h-[100svh] pt-[var(--header-h)]">
                    {/* The hero is what the route reveal walks into. `HeroVideo` is
                        a sibling above and marked `data-reveal="none"`: a blurred
                        clip costs a full-viewport composited layer per frame, and
                        it is the one element on the page that must never pay for
                        the entrance. */}
                    <section
                        id="main"
                        /* Skip-link target — see the note in PageShell for why it
                           is focusable and why the outline is off. */
                        tabIndex={-1}
                        className="flex-1 flex items-end pb-10 sm:pb-16 lg:pb-20 px-6 sm:px-12 md:px-20 lg:px-28 outline-none"
                    >
                        <div className="max-w-xs">
                            <div data-reveal="kicker" className="mb-3">
                                <BadgeLink to={isLoggedIn ? '/dictionary' : '/signup'}>
                                    {signs ? `${signs} signs in the dictionary` : 'Arabic and English sign language'}
                                </BadgeLink>
                            </div>

                            <SplitHeadline className="text-hero sm:text-hero-lg font-medium tracking-tight text-ink mb-3">
                                Type Arabic or English. Watch it signed.
                            </SplitHeadline>

                            <p className="text-body-sm text-ink-3 mb-4">
                                Every word becomes a recorded sign, played back as one animation.
                            </p>

                            <div>
                                {isLoggedIn ? (
                                    <ButtonLink to="/text-to-sign" variant="outline" withArrow>
                                        Open the translator
                                    </ButtonLink>
                                ) : (
                                    <ButtonLink to="/login" variant="outline" withArrow>
                                        Sign in to translate
                                    </ButtonLink>
                                )}
                            </div>
                        </div>
                    </section>
                </div>
            </div>

            {/* ── What it does ── */}
            <Section
                id="features"
                title="Two directions, one app"
                lead={
                    isLoggedIn
                        ? 'Text becomes signs, and signs become text.'
                        : 'Text becomes signs, and signs become text. Both live behind a free account, which is what lets your history and lesson progress stick.'
                }
            >
                <div className="grid gap-4 md:grid-cols-3">
                    <Feature
                        icon={<Translate size={20} aria-hidden="true" />}
                        title="Text to sign"
                        body="Type or paste Arabic or English. Each word is matched to a recorded clip and the sentence plays back as one continuous animation, with the current word captioned as it signs."
                        to="/text-to-sign"
                        cta="Open the translator"
                        unlocked={isLoggedIn}
                    />
                    <Feature
                        icon={<Videocam size={20} aria-hidden="true" />}
                        title="Sign to text"
                        body="Sign in front of your webcam. Landmarks are streamed to a recogniser running on your own machine and the word it reads is written out — and can be spoken aloud."
                        to="/translation"
                        cta="Open the camera"
                        unlocked={isLoggedIn}
                    />
                    <Feature
                        icon={<MenuBook size={20} aria-hidden="true" />}
                        title="Sign dictionary"
                        body={
                            signs
                                ? `Search ${signs} words by Arabic or English spelling, then play any one of them on its own — frame by frame, at whatever speed you need.`
                                : 'Search the vocabulary by Arabic or English spelling, then play any word on its own — frame by frame, at whatever speed you need.'
                        }
                        to="/dictionary"
                        cta="Browse the dictionary"
                        unlocked={isLoggedIn}
                    />
                </div>
            </Section>

            {/* ── How it works ── */}
            <Section
                title="How a sentence becomes an animation"
                lead="There is no cloud round trip for the signing itself — the clips, the recogniser and the renderer all run locally."
            >
                <ol className="grid gap-4 md:grid-cols-3">
                    <Step
                        n={1}
                        icon={<Mic size={18} aria-hidden="true" />}
                        title="Say it or type it"
                        body="Arabic and English both work, and where the browser supports dictation you can speak instead of typing."
                    />
                    <Step
                        n={2}
                        icon={<Memory size={18} aria-hidden="true" />}
                        title="Words are matched to clips"
                        body="Each token is resolved to a recorded sign. A word with no sign yet is reported by name rather than silently dropped."
                    />
                    <Step
                        n={3}
                        icon={<WavingHand size={18} aria-hidden="true" />}
                        title="The skeleton signs it"
                        body="Joint positions are drawn in the browser at the clip's own frame rate, so playback runs at the speed it was recorded."
                    />
                </ol>
            </Section>

            {/* ── About ── */}
            <Section
                id="about"
                title="Why we built it"
                lead="Arabic sign language has far less tooling than spoken Arabic, and almost none of what exists runs without a server call."
            >
                <div className="grid gap-4 md:grid-cols-2">
                    <Card>
                        <AboutTitle>Bilingual from the start</AboutTitle>
                        <p className="text-body-sm text-ink-2">
                            The vocabulary is indexed by both Arabic and English spelling, so a word can
                            be found from either side. Arabic input is normalised before lookup —
                            diacritics, alef variants and attached prefixes are handled instead of being
                            treated as different words.
                        </p>
                        <div className="mt-4 flex gap-2">
                            <Badge>العربية</Badge>
                            <Badge>English</Badge>
                        </div>
                    </Card>

                    <Card>
                        <AboutTitle icon={<Security size={18} aria-hidden="true" className="text-accent" />}>
                            Your camera stays on your machine
                        </AboutTitle>
                        <p className="text-body-sm text-ink-2">
                            Recognition runs against a model process on localhost. Video frames are not
                            uploaded anywhere — what leaves the browser is landmark coordinates, and only
                            to a program on your own computer.
                        </p>
                    </Card>

                    <Card className="flex flex-col">
                        <AboutTitle icon={<School size={18} aria-hidden="true" className="text-accent" />}>
                            Practice, not just translation
                        </AboutTitle>
                        <p className="text-body-sm text-ink-2 flex-1">
                            Lessons play real clips from the same vocabulary and remember how far you got.
                            Nothing is simulated — a unit you finish is a set of signs you actually
                            watched.
                        </p>
                        <TextLink
                            to={isLoggedIn ? '/lessons' : '/login'}
                            label={isLoggedIn ? 'Start a lesson' : 'Sign in to start a lesson'}
                        />
                    </Card>

                    <Card className="flex flex-col">
                        <AboutTitle icon={<Forum size={18} aria-hidden="true" className="text-accent" />}>
                            A place to compare notes
                        </AboutTitle>
                        <p className="text-body-sm text-ink-2 flex-1">
                            Signs vary by region, and the dataset behind this app does not cover every
                            variant. The community feed is where people post what a sign looks like where
                            they are.
                        </p>
                        <TextLink
                            to={isLoggedIn ? '/community' : '/login'}
                            label={isLoggedIn ? 'Open the feed' : 'Sign in to open the feed'}
                        />
                    </Card>
                </div>
            </Section>

            {/* ── CTA ── */}
            {/* The reveal is `lib/routeReveal`'s scroll observer, like every other
                block below the fold — see the note above `Section`. */}
            <section className="px-6 sm:px-12 lg:px-20 pb-6">
                <div className="mx-auto max-w-container-max rounded-3xl bg-surface border border-line px-6 sm:px-12 py-14 text-center">
                    <h2 className="text-hero sm:text-hero-lg font-semibold text-ink">
                        {isLoggedIn ? 'Translate your next sentence' : 'Translate your first sentence'}
                    </h2>
                    <p className="mt-3 text-body-sm text-ink-2 max-w-md mx-auto">
                        {isLoggedIn
                            ? 'Pick up where you left off, or look a single sign up in the dictionary.'
                            : 'An account takes a moment and keeps your translation history and lesson progress between visits.'}
                    </p>
                    <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                        {isLoggedIn ? (
                            <>
                                <ButtonLink to="/text-to-sign" withArrow>Try the translator</ButtonLink>
                                <ButtonLink to="/dictionary" variant="subtle">Browse the dictionary</ButtonLink>
                            </>
                        ) : (
                            <>
                                <ButtonLink to="/signup" withArrow>Create an account</ButtonLink>
                                <ButtonLink to="/login" variant="subtle">Sign in</ButtonLink>
                            </>
                        )}
                    </div>
                </div>
            </section>

            <SiteFooter />
        </div>
    );
}

/* ─────────────────────────── section scaffolding ───────────────────────────
 *
 * No reveal wiring in here. `lib/routeReveal` walks the page and reveals what it
 * finds — the hero on arrival, everything below the fold as it scrolls in — so a
 * section that also declared its own `whileInView` stagger was a second driver
 * on the same elements, and the inline `opacity` Motion wrote made the walk skip
 * them, which is why they were the blocks that never blurred.
 */

function Section({
    id,
    title,
    lead,
    children,
}: {
    id?: string;
    title: string;
    lead: string;
    children: ReactNode;
}) {
    return (
        /* scroll-mt clears the floating nav pill, so a /#features deep link does
           not land with the heading hidden underneath it. */
        <section id={id} className="px-6 sm:px-12 lg:px-20 py-16 sm:py-20 scroll-mt-28">
            <div className="mx-auto max-w-container-max">
                <h2 className="text-hero sm:text-hero-lg font-semibold text-ink max-w-2xl">
                    {title}
                </h2>
                <p className="mt-3 mb-10 text-body-sm text-ink-2 max-w-2xl">{lead}</p>
                <div>{children}</div>
            </div>
        </section>
    );
}

/** The design's accent text link with the 2px hover nudge. */
function TextLink({ to, label }: { to: string; label: string }) {
    return (
        <Link
            to={to}
            className="group inline-flex items-center gap-1.5 mt-5 min-h-9 text-body-sm font-medium text-accent hover:text-accent-hover transition-colors duration-200"
        >
            {label}
            <span
                aria-hidden="true"
                className="inline-block transition-transform duration-200 motion-reduce:transform-none group-hover:translate-x-0.5"
            >
                →
            </span>
        </Link>
    );
}

function AboutTitle({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
    return (
        <h3 className="text-nav-lg font-semibold text-ink mb-2">
            <span className="inline-flex items-center gap-2">
                {icon}
                {children}
            </span>
        </h3>
    );
}

function Feature({
    icon,
    title,
    body,
    to,
    cta,
    unlocked,
}: {
    icon: ReactNode;
    title: string;
    body: string;
    to: string;
    cta: string;
    /** False when there is no session: the route would bounce to /login. */
    unlocked: boolean;
}) {
    return (
        <Card className="flex flex-col">
            <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-accent-soft text-accent mb-4">
                {icon}
            </span>
            <h3 className="text-nav-lg font-semibold text-ink mb-2">{title}</h3>
            <p className="text-body-sm text-ink-2 flex-1">{body}</p>
            <TextLink to={unlocked ? to : '/login'} label={unlocked ? cta : 'Sign in to open'} />
        </Card>
    );
}

function Step({
    n,
    icon,
    title,
    body,
}: {
    n: number;
    icon: ReactNode;
    title: string;
    body: string;
}) {
    return (
        <li className="rounded-2xl bg-card border border-line p-5 sm:p-6">
            <div className="flex items-center gap-3 mb-3">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface border border-line text-ink-2">
                    {icon}
                </span>
                <span className="text-micro font-semibold uppercase tracking-wider text-ink-3 nums">
                    Step {n}
                </span>
            </div>
            <h3 className="text-nav-lg font-semibold text-ink mb-2">{title}</h3>
            <p className="text-body-sm text-ink-2">{body}</p>
        </li>
    );
}
