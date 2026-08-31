import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import PageShell, { PageHeading } from '../components/ui/PageShell';
import Button, { Arrow, ButtonLink } from '../components/ui/Button';
import GlowCard from '../components/ui/GlowCard';
import { fetchDictionaryWords } from '../lib/signApi';
import { readUnits, nextUnit, signsReached, signsDone, UNIT_WORDS, type Unit } from '../lib/lessons';
import { spring, useMotion } from '../lib/motion';
import { useAuth } from '../lib/auth';
import {
    Translate,
    Videocam,
    VolumeUp,
    Gesture,
    School,
    Groups,
    LocalFireDepartment,
    CloudOff,
    CheckCircle,
    Check,
    Lock,
    type LucideIcon,
} from '../components/ui/icons';

/* ── Types ──
   Both translators already store their sentences under these shapes; the
   dashboard only reads them. Nothing on this page is seeded with example
   content — an empty account shows empty states, because that is the truth
   about an empty account. */
interface StoredSentence {
    id: string;
    text: string;
    timestamp: string;
}

interface Sentence extends StoredSentence {
    source: 'typed' | 'signed';
}

type Icon = LucideIcon;

/* ── Motion ──
   The one animation this page owns is the unit ring, which draws a real figure
   and so has to be its own thing. Everything else — every card, every band, the
   renders and the recent list — arrives from `lib/routeReveal`, which walks the
   page on arrival and on scroll. The three `useReveal` scroll wrappers and the
   variant propagation that ran through them are gone: they wrote inline
   `opacity` onto the cards, which made the engine skip those cards entirely, so
   the dashboard was the page where the blur was most conspicuously missing. */

/* ── Art ──────────────────────────────────────────────────────────────────────
   Cut by frontend/scripts/extract-mockup-art.py, which writes both a .png and a
   .webp of each object. The .webp is what almost everyone gets: these are smooth
   3D renders with large flat areas, so the five of them are a quarter of the PNGs'
   weight for no visible difference. The .png is the fallback for the small share
   of browsers without WebP, which is why both formats sit in the served directory.

   Four of the five are matted out of the 2K isolated source sheets at their native
   resolution and then downsampled to 720 on the long edge — that order is what
   keeps their edges clean, since a downsample averages where an upsample enlarges
   whatever the matte got wrong. The text-to-sign hand is the exception: it comes
   from art/source-sheet.png, which carries a real alpha channel, and is left alone
   as the quality reference.

   `w`/`h` are the files' real pixel sizes, passed to the <img> so the browser
   knows each one's aspect ratio before it has the bytes. */
const ART = {
    textToSign: { name: 'robotic-hand', w: 720, h: 380 },
    signToText: { name: 'signing-hand', w: 498, h: 720 },
    lessons: { name: 'lessons', w: 656, h: 720 },
    dictionary: { name: 'dictionary', w: 720, h: 444 },
    community: { name: 'community', w: 720, h: 662 },
} as const;

type Art = (typeof ART)[keyof typeof ART];

/**
 * One floating sphere: position as a percentage of the card, diameter in px.
 * Percentages rather than px because the cards are fluid — a sphere pinned at
 * 94% stays beside the render at every width, where one pinned 40px from the
 * right would drift across it.
 */
type Orb = { x: number; y: number; d: number; o?: number };

/* Positions read off the mockup, converted from its pixel coordinates to each
   card's own box. Kept as data next to the art they belong to, because that is
   the thing they have to stay in step with: move a render and these move with
   it. `o` dims a sphere that sits further back in the mockup's scene. */
const ORBS: Record<string, Orb[]> = {
    textToSign: [
        { x: 91, y: 18, d: 13 },
        { x: 63.5, y: 44.5, d: 10, o: 0.8 },
        { x: 89, y: 38, d: 7, o: 0.55 },
    ],
    signToText: [
        { x: 94.5, y: 12.5, d: 13 },
        { x: 49, y: 47, d: 11, o: 0.8 },
        { x: 93, y: 59.5, d: 12 },
        { x: 91.5, y: 67, d: 8, o: 0.6 },
    ],
    lessons: [
        { x: 11, y: 27, d: 8 },
        { x: 50, y: 52, d: 6, o: 0.7 },
    ],
    dictionary: [
        { x: 18, y: 38, d: 9 },
        { x: 73, y: 27, d: 8, o: 0.85 },
        { x: 76, y: 42, d: 6, o: 0.6 },
    ],
    community: [
        { x: 17, y: 38.5, d: 9 },
        { x: 20.5, y: 32.5, d: 6, o: 0.7 },
        { x: 81, y: 42, d: 8, o: 0.85 },
        { x: 85, y: 38, d: 6, o: 0.6 },
    ],
};

/** The spheres and dust behind a card's render. Decoration only — never focusable, never a hit target. */
function CardOrbs({ orbs, dust = false }: { orbs: Orb[]; dust?: boolean }) {
    return (
        <span aria-hidden="true" className="card-orbs pointer-events-none absolute inset-0 hidden sm:block">
            {dust && <span className="card-dust bottom-[14%] right-0 h-[38%] w-[52%]" />}
            {orbs.map((orb, i) => (
                <span
                    key={i}
                    /* Signature by index, cycling a/b/c. Three paths across a group
                       of three or four is enough that no two neighbours trace the
                       same shape, which is what a single shared keyframe gives away. */
                    className={`card-orb orb-${'abc'[i % 3]}`}
                    style={{
                        left: `${orb.x}%`,
                        top: `${orb.y}%`,
                        width: orb.d,
                        height: orb.d,
                        opacity: orb.o ?? 1,
                        /* Negative delays start each sphere partway through its
                           cycle, so the group is already out of phase on the
                           first frame instead of falling into step for one lap. */
                        animationDelay: `${-(i * 2.3 + 0.7).toFixed(1)}s`,
                        animationDuration: `${8 + (i % 3) * 2.5}s`,
                    }}
                />
            ))}
        </span>
    );
}

function readList(key: string): StoredSentence[] {
    try {
        const parsed = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

/**
 * Both translators' saved sentences, newest first.
 *
 * Extracted from the focus effect below so the *first* render can have it, which
 * is a transition fix rather than a tidy-up. `localStorage` is synchronous, but
 * an effect is not: it runs after the commit, so the route reveal — which walks
 * the page during that commit — saw the "Nothing saved yet" placeholder and
 * nothing else. The list then replaced it a frame later, unanimated, and the
 * recent-sentences card was the one block on the dashboard that popped in flat
 * while every other card resolved out of a blur. Read in the `useState`
 * initialiser it is simply there, the way `units` and `streak` already are.
 */
function readSentences(myId: string): Sentence[] {
    const typed = readList(myId ? `signai_text_convs_user_${myId}` : 'signai_text_convs');
    const signed = readList(
        myId ? `signai_translation_history_user_${myId}` : 'signai_translation_history',
    );
    return [
        ...typed.map((s): Sentence => ({ ...s, source: 'typed' })),
        ...signed.map((s): Sentence => ({ ...s, source: 'signed' })),
    ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "just now" / "8 minutes ago" / "yesterday" / a date, from an ISO timestamp. */
function relativeTime(iso: string): string {
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return '';
    const secs = Math.round((then - Date.now()) / 1000);
    const abs = Math.abs(secs);
    if (abs < 45) return 'just now';
    if (abs < 3600) return RELATIVE.format(Math.round(secs / 60), 'minute');
    if (abs < 86_400) return RELATIVE.format(Math.round(secs / 3600), 'hour');
    if (abs < 2_592_000) return RELATIVE.format(Math.round(secs / 86_400), 'day');
    return new Date(then).toLocaleDateString();
}

/** Hand a sentence to the translator with the box already filled. */
function translatorLink(text: string) {
    return `/text-to-sign?q=${encodeURIComponent(text)}`;
}

/**
 * Signed-in home.
 *
 * Three bands, largest first, all built from one card:
 *
 *  1. The two things the app does, as the two biggest objects on the page. The
 *     text-to-sign card holds the actual input rather than a button pointing at
 *     one — the primary card on a translation app's home should be the place you
 *     start translating. It hands the sentence to /text-to-sign through ?q=,
 *     which that page reads at mount.
 *  2. The three places to go, in the same card at a smaller size. Each carries
 *     one true figure instead of a separate strip of numbers: the course count
 *     and streak sit on Lessons, the live vocabulary count sits on Dictionary.
 *  3. What you made, and what you are in the middle of.
 *
 * Every figure comes from something real — the profile endpoint, the streak
 * keys, what the lesson player wrote, both translators' saved lists, and the
 * sign service's own vocabulary count. There is no sample data anywhere on this
 * page, so an untouched account reads as untouched.
 */
export default function UserDashboard() {
    // The aurora and its per-theme ramp are no longer this page's business at
    // all: `App` mounts one `AuroraBackground` for the session. This page grew
    // both inline first, which is why the note is still here — do not add a
    // second copy.

    const myId = localStorage.getItem('user_id') || '';

    /* The greeting's name comes from the session hook, which already re-reads the
       profile from the database and keeps localStorage honest for the whole app.
       This page used to hold its own `name`/`avatar` state and make the same
       `/users/:id/profile/` request beside it — a second source of truth for the
       same two strings, and the pair that fed the duplicate profile pill this
       heading used to carry. */
    const { name } = useAuth();

    /* ── Streak ──
       Real: written by the sign-in page and rolled over here, because the
       dashboard is often the first page open after a browser restart, when no
       sign-in has happened. */
    const [streak, setStreak] = useState(() => readStreak(myId));

    const [units, setUnits] = useState<Unit[]>(() => readUnits(myId));
    const [sentences, setSentences] = useState<Sentence[]>(() => readSentences(myId));
    const [dict, setDict] = useState<{ total: number; ready: number } | null>(null);
    const [dictDown, setDictDown] = useState(false);

    useEffect(() => {
        if (!myId) return;
        const today = new Date().toDateString();
        const lastKey = `signai_last_login_user_${myId}`;
        const countKey = `signai_streak_count_user_${myId}`;
        const last = localStorage.getItem(lastKey);

        if (!last) {
            localStorage.setItem(lastKey, today);
            localStorage.setItem(countKey, String(readStreak(myId)));
            return;
        }
        if (last === today) return;

        const days = Math.floor(
            (new Date(today).getTime() - new Date(last).getTime()) / 86_400_000,
        );
        const next = days === 1 ? readStreak(myId) + 1 : 1;
        setStreak(next);
        localStorage.setItem(countKey, String(next));
        localStorage.setItem(lastKey, today);
    }, [myId]);

    // Re-read whenever the tab regains focus, so finishing a lesson or saving a
    // sentence in another tab is not shown as stale. The first values come from
    // the `useState` initialisers above, not from here — see `readSentences`.
    useEffect(() => {
        const read = () => {
            setUnits(readUnits(myId));
            setSentences(readSentences(myId));
        };
        read();
        window.addEventListener('focus', read);
        return () => window.removeEventListener('focus', read);
    }, [myId]);

    // The one number on this page that is not local: how much vocabulary the
    // sign service actually holds. If it is not running, the card says so
    // instead of showing a figure from the last time it was.
    useEffect(() => {
        const ac = new AbortController();
        fetchDictionaryWords({ signal: ac.signal })
            .then((res) => setDict({ total: res.total, ready: res.counts.ready ?? 0 }))
            .catch((err) => {
                if (err?.name !== 'AbortError') setDictDown(true);
            });
        return () => ac.abort();
    }, []);

    const finished = units.filter((u) => u.isFinished).length;
    const next = nextUnit(units);
    const firstName = name.trim().split(/\s+/)[0] || '';
    const recent = sentences.slice(0, 7);

    return (
        <PageShell>
            <PageHeading
                title={firstName ? `Welcome back, ${firstName}` : 'Welcome back'}
                subtitle="Type a sentence and watch it signed, sign to your camera and read it back, or carry on with the unit you are in."
            />

            <div className="space-y-4 sm:space-y-5">
                {/* ── Band 1: the two directions ──
                    Two columns from 1280 rather than 1024. At 1024 a half-width
                    card is 425px, and a 208px render plus its gutter leaves 160px
                    of copy — a five-line body in a card whose neighbour has the
                    same. Below 1280 the two cards are full width instead, which
                    gives the render its full size *and* a two-line body. The
                    render is what moved this breakpoint; before it, 1024 was
                    comfortable. */}
                <section
                    aria-labelledby="do-h"
                    className="grid gap-4 sm:gap-5 xl:grid-cols-2"
                >
                    <h2 id="do-h" className="sr-only">
                        Translate
                    </h2>

                    <FeatureCard
                        icon={Translate}
                        art={ART.textToSign}
                        eyebrow="Text → sign"
                        title="Text to sign"
                        titleId="t2s-h"
                        to="/text-to-sign"
                        toLabel="Open text to sign"
                        body="Type Arabic or English. Each word becomes a recorded sign, played back in order as one sentence."
                        orbs={ORBS.textToSign}
                        dust
                    >
                        <Composer />
                    </FeatureCard>

                    <FeatureCard
                        icon={Videocam}
                        art={ART.signToText}
                        eyebrow="Sign → text"
                        title="Sign to text"
                        titleId="s2t-h"
                        to="/translation"
                        toLabel="Open sign to text"
                        body="Sign to your camera and the words appear as you go, building a sentence you can read or hear aloud."
                        halo
                        orbs={ORBS.signToText}
                        /* Landscape now — the sign-to-text hand is the clean
                           right-hand render supplied by the user — a tall portrait
                           (498x720), so it takes the portrait slot with a negative
                           vertical margin to fill the card's height like the old
                           top-down render did, sized to the 0.69 aspect so it never
                           stretches. */
                        artClass="-mr-2 -my-8 hidden h-[300px] w-[208px] sm:block sm:-mr-4"
                    >
                        <div className="flex flex-wrap gap-2">
                            <Fact icon={Videocam}>Asks for your camera</Fact>
                            <Fact icon={VolumeUp}>Can speak the result</Fact>
                        </div>
                        <ButtonLink to="/translation" size="lg" className="mt-4 w-full sm:w-auto">
                            Open the camera
                        </ButtonLink>
                    </FeatureCard>
                </section>

                {/* ── Band 2: the three places to go ──
                    Same card, one size down. Each one carries a figure that
                    belongs to it rather than a separate row of statistics. */}
                <section
                    aria-labelledby="go-h"
                    className="grid gap-4 sm:gap-5 sm:grid-cols-2 lg:grid-cols-3"
                >
                    <h2 id="go-h" className="sr-only">
                        Where to go next
                    </h2>

                    <DestinationCard
                        to="/lessons"
                        icon={School}
                        art={ART.lessons}
                        title="Lessons"
                        body="Short units, a few signs each, unlocked in order as you finish them."
                        orbs={ORBS.lessons}
                        aside
                        meta={
                            <>
                                <span className="nums">
                                    {finished}/{units.length} units finished
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <LocalFireDepartment size={13} aria-hidden="true" className="text-warn" />
                                    <span className="nums">{streak}</span>
                                    {streak === 1 ? 'day so far' : 'days in a row'}
                                </span>
                            </>
                        }
                    />

                    <DestinationCard
                        to="/dictionary"
                        icon={Gesture}
                        art={ART.dictionary}
                        title="Dictionary"
                        body="Search one word and watch its sign on its own, as slowly as you like."
                        orbs={ORBS.dictionary}
                        meta={
                            dictDown ? (
                                <span className="inline-flex items-center gap-1.5 text-warn">
                                    <CloudOff size={13} aria-hidden="true" />
                                    Sign service not answering
                                </span>
                            ) : dict ? (
                                <>
                                    <span className="nums">{dict.total.toLocaleString()} signs</span>
                                    <span className="nums">{dict.ready.toLocaleString()} play instantly</span>
                                </>
                            ) : (
                                <span>Counting the vocabulary…</span>
                            )
                        }
                    />

                    <DestinationCard
                        to="/community"
                        icon={Groups}
                        art={ART.community}
                        title="Community"
                        body="Ask about a sign, post what you are working on, answer someone else."
                        meta={<span>Open to everyone signed in</span>}
                        orbs={ORBS.community}
                        /* Between the two-column and three-column breakpoints the
                           last of three cards would sit alone with half a row of
                           nothing beside it. Spanning it there turns an orphan into
                           a deliberate wide card. */
                        wide
                    />
                </section>

                {/* ── Band 3: what you made, and what you are in the middle of ── */}
                <div className="grid gap-4 sm:gap-5 lg:grid-cols-[1.6fr_1fr] items-start">
                    <section aria-labelledby="recent-h" className="flex">
                        <GlowCard className="w-full">
                            <header className="flex items-center justify-between gap-4 border-b border-line px-4 sm:px-5 py-3.5">
                            <h2 id="recent-h" className="text-nav-lg font-semibold tracking-tight text-ink">
                                Recent sentences
                            </h2>
                            {sentences.length > 0 && (
                                <span className="shrink-0 text-micro text-ink-3 nums">
                                    {sentences.length} saved
                                </span>
                            )}
                        </header>

                        {recent.length === 0 ? (
                            <div className="px-4 sm:px-5 py-12 text-center">
                                <p className="text-body-sm text-ink-2">Nothing saved yet.</p>
                                <p className="mx-auto mt-1.5 max-w-xs text-micro text-ink-3">
                                    Sentences you keep in either translator land here, newest first,
                                    one press from playing again.
                                </p>
                            </div>
                        ) : (
                            <>
                                <ul className="divide-y divide-line">
                                    {recent.map((s) => (
                                        <SentenceRow key={`${s.source}-${s.id}`} sentence={s} />
                                    ))}
                                </ul>
                                {sentences.length > recent.length && (
                                    <p className="border-t border-line px-4 sm:px-5 py-3 text-micro text-ink-3">
                                        {sentences.length - recent.length} older{' '}
                                        {sentences.length - recent.length === 1 ? 'sentence' : 'sentences'}{' '}
                                        are in the translator&rsquo;s history.
                                    </p>
                                )}
                            </>
                        )}
                        </GlowCard>
                    </section>

                    {next ? (
                        <UnitPanel
                            unit={next}
                            reached={signsReached(next, myId)}
                            done={signsDone(next, myId)}
                        />
                    ) : (
                        <section className="flex">
                            <GlowCard className="w-full" inner="p-5 sm:p-6">
                                <p className="inline-flex items-center gap-2 text-body-sm font-medium text-success">
                                    <CheckCircle size={16} aria-hidden="true" />
                                    {units.length === finished
                                        ? `All ${units.length} units finished`
                                        : 'Nothing open right now'}
                                </p>
                                <p className="mt-1.5 text-micro text-ink-3">
                                    {units.length === finished
                                        ? 'You can replay any unit from the lessons page.'
                                        : 'Finish an open unit to unlock the next one.'}
                                </p>
                                <ButtonLink to="/lessons" variant="subtle" size="sm" className="mt-4" withArrow>
                                    All units
                                </ButtonLink>
                            </GlowCard>
                        </section>
                    )}
                </div>
            </div>
        </PageShell>
    );
}

function readStreak(myId: string): number {
    const key = myId ? `signai_streak_count_user_${myId}` : 'signai_streak_count';
    const stored = parseInt(localStorage.getItem(key) || '', 10);
    return Number.isFinite(stored) && stored > 0 ? stored : 1;
}

/* ── The card, at two sizes ───────────────────────────────────────────────────
   The reference this was built from used a different treatment for its top row
   than for its bottom row, which is what made the bottom look bolted on. Both
   sizes here are the same object: one radius, one hairline, one render, one
   wash. The large one is bigger and holds a control; the small one is a link
   with a figure. Nothing else differs.

   Both carry a render from the asset sheet, and both fall back to an icon in a
   tinted medallion below `sm`. That is not a compromise — a 3D render shown at
   44px is mud, and it costs a reader on a phone 30-50 KB to receive mud. The
   render's box is a fixed height at every size it appears, identical in both
   cards of a row, so a taller asset can't push one card's controls out of line
   with its neighbour's. */

/** 1x1 transparent GIF. See CardArt for why this exists. */
const BLANK =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * A render from the sheet, in a box every render shares.
 *
 * Fixed *box* rather than fixed width or fixed height, because the five assets
 * have five aspect ratios. Give them equal widths and the tall ones tower over
 * the wide ones; give them equal heights and the wide ones run twice as far
 * across the card. One box plus `object-contain` makes each one as large as its
 * own proportions allow inside the same footprint, so a row of cards keeps its
 * copy on the same line and its controls on the same baseline whichever render
 * it holds. `object-right` is what makes them lean into the card's edge.
 *
 * Watch the box's *aspect* when changing these numbers. An asset wider than the
 * box is width-limited and paints short of the box's height; one narrower is
 * height-limited and fills it. The first version of this box was 184x136 (1.35)
 * against a 1.9 hand, so the hand painted 39% shorter than the lens beside it,
 * for no reason a reader could name. At 208x120 (1.73) the hand is still the one
 * wide asset, but the gap is down to 10px of a 120px box — close enough that the
 * two read as two objects rather than as one mistake. Pushing the box past 1.9
 * would equalise them exactly, at the cost of 13% off the lens; the residual
 * 10px is the cheaper of the two.
 *
 * The <picture> is not art direction — it is the only way to stop the download.
 * Hiding an <img> with `display: none` hides it and fetches it anyway, so the
 * `hidden sm:block` wrapper alone had a phone paying 148 KB for five renders it
 * would never draw. A <source> that does not match is never fetched, and the
 * <img>'s own `src` is only reached when no source matches — so below 640px the
 * request is a 43-byte inline GIF and the network stays untouched.
 *
 * Both sources carry the same media query, so the pair reads as one decision:
 * above 640px take the WebP, or the PNG if this browser has no WebP; below it,
 * take nothing. The PNG line is why the .png files are in the served directory
 * at all — without it they would be 810 KB of dead weight in every build.
 *
 * The <img> is wrapped rather than animated directly: the wrapper is the box the
 * reveal engine's transform lands on, CSS owns the image's own transform for the
 * hover lift, and neither can overwrite the other.
 */

function CardArt({
    art,
    className,
    grounded = false,
    halo = false,
    align = 'right',
    float = 'a',
}: {
    art: Art;
    className: string;
    /** Casts a silhouette shadow beneath the render, for the large feature cards. */
    grounded?: boolean;
    /**
     * Concentric rings behind the render. Purely a backdrop — it reads as the
     * camera's field of view behind the hand, which is why only the sign-to-text
     * card asks for it.
     */
    halo?: boolean;
    /** Where the render sits in its box when its aspect ratio does not fill it. */
    align?: 'right' | 'center';
    /**
     * Which idle-drift signature this render uses. `a` travels and rotates, `b`
     * rises and scales for the tall render, `c` is mostly a tilt for the small
     * boxes. See the `.art-float` block in index.css — the point of having three is
     * that five renders on one screen must not move as one.
     */
    float?: 'a' | 'b' | 'c';
}) {
    return (
        <span
            aria-hidden="true"
            className={`pointer-events-none shrink-0 ${className}`}
        >
            {/* ── Grounding ──
                Two independent layers, because they fail in different ways. The
                `drop-shadow` filter on the <img> follows the silhouette, which is
                the convincing one — but only if the render is genuinely
                transparent; a file exported onto opaque white gets an offset
                rectangle instead, or nothing you can see. `.art-shadow` is a
                blurred ellipse in the DOM: it does not care what the alpha channel
                holds, so something is always under the object. `.art-glow` is the
                faint accent bloom the spec asks for behind the illustration. */}
            <span className="relative block size-full">
                {halo && <span className="art-halo" />}
                {grounded && (
                    <>
                        <span className="art-glow absolute inset-x-4 inset-y-0" />
                        <span className="art-shadow absolute bottom-0 left-[18%] right-[8%] h-4" />
                    </>
                )}
                {/* Two nested spans, not one. `.art-lift` carries the hover
                    transition and `.art-float` the idle keyframes; on a single
                    element the animation would win and hover would do nothing. The
                    entrance transform lives a level further out again, on the
                    wrapper span, for the same reason. */}
                <span className="art-lift relative block size-full">
                    <span className={`art-float art-float-${float} relative block size-full`}>
                        <picture className="relative block size-full">
                            <source
                                media="(min-width: 640px)"
                                srcSet={`/assets/${art.name}.webp`}
                                type="image/webp"
                            />
                            <source
                                media="(min-width: 640px)"
                                srcSet={`/assets/${art.name}.png`}
                                type="image/png"
                            />
                            <img
                                src={BLANK}
                                width={art.w}
                                height={art.h}
                                alt=""
                                decoding="async"
                                className={`tile-art size-full object-contain ${align === 'center' ? 'object-center' : 'object-right'} ${grounded ? 'tile-art-grounded' : ''}`}
                            />
                        </picture>
                    </span>
                </span>
            </span>
        </span>
    );
}

function FeatureCard({
    icon: Icon,
    art,
    eyebrow,
    title,
    titleId,
    body,
    to,
    toLabel,
    halo = false,
    orbs,
    dust = false,
    artClass = '-mr-4 mt-1 hidden h-[168px] w-[268px] sm:block sm:-mr-7',
    children,
}: {
    icon: Icon;
    art: Art;
    eyebrow: string;
    title: string;
    titleId: string;
    body: string;
    /**
     * Where the card itself goes. These two cards hold live controls (a composer, a
     * button), so the whole card cannot be a `<Link>` the way a destination card is
     * — a link wrapping a text input swallows the input. Instead the link is a
     * stretched overlay *behind* the content: blank space anywhere on the card
     * navigates, and every real control sits above it and keeps working.
     */
    to: string;
    /** Accessible name for that overlay link. */
    toLabel: string;
    /** Rings behind the render. See `CardArt`. */
    halo?: boolean;
    /** The render's floating spheres. See `ORBS`. */
    orbs: Orb[];
    /** The diagonal dust trail, which only the text-to-sign scene has. */
    dust?: boolean;
    /**
     * The render's box. The two feature cards carry renders of opposite
     * orientation — one hand lies along the card, the other stands up it — so a
     * single box would letterbox one of them into a strip. Negative vertical
     * margins are how the tall one exceeds its flex row without making the card
     * taller than its neighbour.
     *
     * The negative right margins pull each render most of the way into the
     * card's padding, so it reaches for the edge the way the mockup's do without
     * the cuff actually touching it. Both renders are whole — nothing here is
     * relying on a clip to hide a cut.
     *
     * Which is what lets the card stop clipping. At rest the tall render's box
     * starts 20px below the card's top edge; on hover the three transform layers
     * compound to 1.125 and translate up 26px, so its top reaches about 25px
     * *above* that edge. The card used to cut it there — a hand sliced flat along
     * a horizontal line, on the one card whose render is tall enough to reach.
     * With `escape` it crosses the border instead, carrying its own silhouette
     * shadow with it, and the wash and spheres behind it stay cropped to the card
     * because they are passed as `decor`.
     */
    artClass?: string;
    children: ReactNode;
}) {
    return (
        <section aria-labelledby={titleId} className="flex">
            {/* `tile` belongs on the card, not on the padded box inside it — the
                lift has to move the border, the background and the glow with the
                content, and only this element carries all four. See the `.tile`
                block in index.css. */}
            <GlowCard
                className="tile w-full"
                inner="flex flex-col p-6 sm:p-9"
                /* The render leaves this card on hover — see the note on `escape`
                   in `GlowCard`, and `artClass` below for how far. */
                escape
                decor={
                    <>
                        {/* The only decoration on the page: a soft bloom of the
                            accent in the corner the eye lands on first. It is a
                            wash, not a picture, so it cannot claim anything the app
                            does not do.

                            224px across, hung 64px right and 96px above the card's
                            corner: it is a corner bloom *because* it is cropped,
                            and uncropped it is a blue disc floating off the card.
                            Hence `decor` rather than a child. */}
                        <span className="absolute -right-16 -top-24 h-56 w-56 rounded-full bg-accent/[0.07] blur-2xl" />

                        {/* Clipped for a second reason as well as the first: hover
                            scales the whole group 1.14 about its centre, which
                            carries the outermost spheres past the card's edge. */}
                        <CardOrbs orbs={orbs} dust={dust} />
                    </>
                }
            >
            {/* The stretched link. First child of the content, so it sits under
                everything that follows and never intercepts a control's click. */}
            <Link
                to={to}
                aria-label={toLabel}
                className="absolute inset-0 z-0 rounded-[inherit] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />

            {/* Below `sm` the emblem sits here and the eyebrow is pushed right, as
                before. From `sm` the emblem is gone and a lone flex child with
                justify-between falls to the start, so the eyebrow simply becomes
                the first line of the copy column. */}
            <div className="relative z-10 flex items-center justify-between gap-4">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent sm:hidden">
                    <Icon size={22} aria-hidden="true" />
                </span>
                <span className="text-micro font-semibold uppercase tracking-wider text-ink-3">
                    {eyebrow}
                </span>
            </div>

            <div className="pointer-events-none relative z-10 flex items-start justify-between gap-4 sm:gap-6">
                <div className="min-w-0">
                    <h2
                        id={titleId}
                        className="mt-5 text-hero-lg font-semibold tracking-tight text-ink"
                    >
                        {title}
                    </h2>
                    <p className="mt-3 max-w-[40ch] text-body-base text-ink-3">{body}</p>
                </div>
                {/* Grounded here and nowhere else: these two are the only renders
                    large enough for a silhouette shadow to read as contact rather
                    than as a smudge. */}
                <CardArt
                    art={art}
                    grounded
                    halo={halo}
                    /* The tall render gets the rising signature, the wide one the
                       travelling signature — matching each drift to the axis the
                       render actually has room on. */
                    float={halo ? 'b' : 'a'}
                    className={artClass}
                />
            </div>

            {/* mt-auto is what keeps the two cards' actions on one line however
                differently their copy wraps. */}
            <div className="relative z-10 mt-auto pt-6">{children}</div>
            </GlowCard>
        </section>
    );
}

function DestinationCard({
    to,
    icon: Icon,
    art,
    title,
    body,
    meta,
    orbs,
    wide = false,
    aside = false,
}: {
    to: string;
    icon: Icon;
    art: Art;
    title: string;
    body: string;
    meta: ReactNode;
    /** The render's floating spheres. See `ORBS`. */
    orbs: Orb[];
    wide?: boolean;
    /**
     * Render beside the copy instead of above it. One card in the row is laid out
     * this way on purpose: three identical stacks read as a template, and giving
     * the first one a horizontal axis is what stops the row from looking generated.
     * Below `sm` there is no room for two columns, so it falls back to the stack
     * every other card uses.
     */
    aside?: boolean;
}) {
    return (
        <article className={`flex ${wide ? 'sm:col-span-2 lg:col-span-1' : ''}`}>
            <Link to={to} className="flex w-full">
                <GlowCard
                    className="tile w-full"
                    inner="flex flex-col p-5 sm:p-6"
                    /* Same as the feature cards, and for the same render. These
                       three sit in tighter boxes, so the lift only just clears the
                       24px of padding above them — which is exactly the case the
                       clip handled worst: a graze reads as a render with a flat top
                       edge, where a clean break reads as a lift. */
                    escape
                    decor={<CardOrbs orbs={orbs} />}
                >
                {/* The render leans on the right edge, so the arrow moves down to
                    the readings row rather than fighting it for the corner. The
                    copy below stays full width, which is why swapping a medallion
                    for a render did not re-wrap a single line of it. */}
                <div className={`flex items-start ${aside ? 'gap-4 sm:items-center' : 'justify-end'}`}>
                    <span className="tile-medal mr-auto flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent sm:hidden">
                        <Icon size={20} aria-hidden="true" />
                    </span>
                    <CardArt
                        art={art}
                        align={aside ? 'right' : 'center'}
                        /* The tilt signature. These three sit in boxes barely wider
                           than the render, so a travelling drift would carry them
                           into their own heading. */
                        float="c"
                        className={
                            aside
                                ? '-ml-1 hidden h-[148px] w-[142px] shrink-0 sm:block'
                                : '-mr-2 hidden h-[128px] w-full max-w-[212px] sm:mx-auto sm:block'
                        }
                    />
                    {/* In the horizontal layout the heading is the render's
                        neighbour rather than the thing under it, so it moves up
                        here and the paragraph follows it. `mt-5`/`mt-1.5` below
                        would open a gap in the middle of a row, hence the reset. */}
                    {aside && (
                        <div className="hidden min-w-0 sm:block">
                            <h3 className="text-nav-lg font-semibold tracking-tight text-ink">
                                {title}
                            </h3>
                            <p className="mt-1.5 text-micro text-ink-3">{body}</p>
                        </div>
                    )}
                </div>

                {/* The stacked copy. In the horizontal layout the same two lines
                    are already rendered above, so this pair only carries the
                    sub-`sm` case — one source of truth for the strings either way. */}
                <div className={aside ? 'mb-5 sm:hidden' : 'mb-5'}>
                    <h3 className="mt-5 text-nav-lg font-semibold tracking-tight text-ink">
                        {title}
                    </h3>
                    <p className="mt-1.5 text-micro text-ink-3">{body}</p>
                </div>

                {/* Divided from the copy, because these are readings rather than
                    description — and they update under you while the page is open.
                    `mt-auto` is what lines the three rules up across the row when
                    the three bodies wrap to different heights. */}
                <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-4 text-micro font-medium text-ink-2">
                    {meta}
                    <span className="tile-arrow ml-auto shrink-0 text-ink-faint">
                        <Arrow />
                    </span>
                </div>
                </GlowCard>
            </Link>
        </article>
    );
}

/** One true thing about a screen, stated next to the button that opens it. */
function Fact({ icon: Icon, children }: { icon: Icon; children: ReactNode }) {
    return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-micro font-medium text-ink-2">
            <Icon size={12} aria-hidden="true" className="text-ink-3" />
            {children}
        </span>
    );
}

/**
 * The one control on the page, and the reason it opens with something to do
 * rather than something to read.
 *
 * It does not translate here — it hands the sentence to the translator, which
 * owns the engine, the canvas and the history. A second renderer on the
 * dashboard would be a second thing to keep in sync with the first.
 */
function Composer() {
    const navigate = useNavigate();
    const [text, setText] = useState('');
    const ready = text.trim().length > 0;

    return (
        <form
            onSubmit={(e) => {
                e.preventDefault();
                if (!ready) return;
                navigate(translatorLink(text.trim()));
            }}
        >
            <label
                htmlFor="dash-compose"
                className="block text-micro font-semibold uppercase tracking-wider text-ink-3"
            >
                Your sentence
            </label>

            {/* Above the field rather than below it, for two reasons: a screen
                reader meets the description on the way in instead of after the
                fact, and it leaves the input row as the last thing in the card,
                which is what puts this button and the camera button on one line. */}
            <p id="dash-compose-hint" className="mt-1.5 text-micro text-ink-3">
                Opens the translator with this sentence already in the box — nothing is
                sent until you play it.
            </p>

            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
                <input
                    id="dash-compose"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    dir="auto"
                    autoComplete="off"
                    maxLength={500}
                    placeholder="مرحباً، كيف حالك؟"
                    aria-describedby="dash-compose-hint"
                    className="min-w-0 flex-1 rounded-xl border border-line bg-page px-4 py-3 min-h-11 text-body-sm text-ink placeholder:text-ink-3 transition-[border-color,box-shadow] duration-200 ease-soft hover:border-line-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/40"
                />
                <Button type="submit" disabled={!ready} className="shrink-0">
                    Sign it
                </Button>
            </div>
        </form>
    );
}

/** A sentence you kept, and one press away from playing again. */
function SentenceRow({ sentence }: { sentence: Sentence }) {
    const SourceIcon = sentence.source === 'typed' ? Translate : Videocam;
    return (
        <li>
            <Link
                to={translatorLink(sentence.text)}
                className="group flex items-center gap-3 px-4 sm:px-5 py-3 transition-colors duration-200 ease-soft hover:bg-surface"
            >
                <SourceIcon size={15} aria-hidden="true" className="shrink-0 text-ink-faint" />
                <span
                    dir="auto"
                    className="min-w-0 flex-1 truncate text-body-sm text-ink-2 transition-colors duration-200 group-hover:text-ink"
                >
                    {sentence.text}
                </span>
                <span className="shrink-0 text-micro text-ink-3 nums">
                    {/* The source is stated, not left to the icon — an icon alone
                        does not say which page a sentence came from. */}
                    <span className="hidden sm:inline">
                        {sentence.source === 'typed' ? 'Typed' : 'Signed'} ·{' '}
                    </span>
                    {relativeTime(sentence.timestamp)}
                </span>
                <span className="tile-arrow shrink-0 text-accent opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
                    <Arrow />
                </span>
            </Link>
        </li>
    );
}

const RING = 2 * Math.PI * 30;

/**
 * The unit you are in the middle of: how far through it you are, which signs
 * those were, and one button into the player.
 *
 * The ring is the only shape on the page that is not a rectangle, which is the
 * point — this is the one panel that has to be found without reading. It is
 * decorative on its own, so the figure lives in the middle of it as text and
 * the whole thing carries `role="progressbar"`. It animates `stroke-dashoffset`,
 * which the compositor can handle and which cannot trigger a layout pass; it is
 * animated rather than drawn at rest so the fill reads as *your* progress
 * arriving, and it waits out the card's own entry before it starts.
 */
function UnitPanel({
    unit,
    reached,
    done,
}: {
    unit: Unit;
    reached: number;
    done: number;
}) {
    const m = useMotion();
    /* The ring fills to what is behind you, not to where you are standing: a
       unit nobody has opened yet is on sign 1 of 4 and is still 0% done. */
    const fraction = unit.totalLessons > 0 ? done / unit.totalLessons : 0;
    const words = UNIT_WORDS[unit.id] ?? [];

    return (
        <section aria-labelledby="unit-h" className="flex">
            <GlowCard className="w-full">
            <div className="flex items-center gap-4 p-5 sm:p-6">
                <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={unit.totalLessons}
                    aria-valuenow={done}
                    aria-valuetext={`${done} of ${unit.totalLessons} signs done`}
                    className="relative size-[68px] shrink-0"
                >
                    <svg viewBox="0 0 68 68" className="size-full -rotate-90" aria-hidden="true">
                        <circle
                            cx="34"
                            cy="34"
                            r="30"
                            fill="none"
                            strokeWidth="5"
                            className="stroke-surface-hover"
                        />
                        <motion.circle
                            cx="34"
                            cy="34"
                            r="30"
                            fill="none"
                            strokeWidth="5"
                            strokeLinecap="round"
                            strokeDasharray={RING}
                            initial={{ strokeDashoffset: RING }}
                            animate={{ strokeDashoffset: RING * (1 - fraction) }}
                            transition={m.reduced ? { duration: 0 } : { ...spring('ui'), delay: 0.25 }}
                            className="stroke-accent"
                        />
                    </svg>
                    <span
                        aria-hidden="true"
                        className="absolute inset-0 flex items-center justify-center text-body-sm font-semibold tracking-tight text-ink nums"
                    >
                        {done}/{unit.totalLessons}
                    </span>
                </div>

                <div className="min-w-0">
                    <p className="text-micro font-semibold uppercase tracking-wider text-ink-3">
                        {reached >= unit.totalLessons && done < unit.totalLessons
                            ? 'Last sign'
                            : done === 0
                              ? 'Up next'
                              : 'In progress'}
                    </p>
                    <h2 id="unit-h" className="mt-1 text-nav-lg font-semibold tracking-tight text-ink">
                        {unit.title}
                    </h2>
                    <p className="mt-1 text-micro text-ink-3">{unit.description}</p>
                </div>
            </div>

            {words.length > 0 && (
                /* The signs themselves, ticked off in order — the player unlocks
                   them sequentially, so the first `done` of them are the ones
                   already watched. A bar cannot say which signs those were.

                   This list used to stagger its own items through variant
                   propagation from the reveal wrapper three levels up. The panel
                   now arrives as one block from `lib/routeReveal`, and a second
                   stagger inside a block that is itself blurring in is motion
                   nobody can read. */
                <ul className="space-y-2 px-5 pb-1 sm:px-6">
                    {words.map((w, i) => {
                        const complete = i < done;
                        const current = i === done;
                        return (
                            <li key={w.english} className="flex items-center gap-2.5">
                                <span
                                    aria-hidden="true"
                                    className={[
                                        'flex size-4 shrink-0 items-center justify-center rounded-full border',
                                        complete
                                            ? 'border-accent bg-accent text-on-accent'
                                            : current
                                              ? 'border-accent text-accent'
                                              : 'border-line text-transparent',
                                    ].join(' ')}
                                >
                                    {complete ? (
                                        <Check size={10} strokeWidth={3} />
                                    ) : current ? (
                                        <span className="size-1.5 rounded-full bg-accent" />
                                    ) : (
                                        <Lock size={9} />
                                    )}
                                </span>
                                <span
                                    dir="auto"
                                    className={`text-body-sm ${complete ? 'text-ink-3' : current ? 'font-medium text-ink' : 'text-ink-3'}`}
                                >
                                    {w.word}
                                </span>
                                <span className="truncate text-micro text-ink-faint">{w.english}</span>
                                {complete && <span className="sr-only">— done</span>}
                            </li>
                        );
                    })}
                </ul>
            )}

            <div className="p-5 sm:p-6">
                <ButtonLink to={`/lesson-play?unit=${unit.id}`} className="w-full">
                    {done > 0 ? `Continue · sign ${reached}` : 'Start the unit'}
                </ButtonLink>
                <Link
                    to="/lessons"
                    className="group mt-3 inline-flex items-center gap-1.5 text-micro font-medium text-ink-3 transition-colors duration-200 ease-soft hover:text-ink"
                >
                    All units
                    <Arrow />
                </Link>
            </div>
            </GlowCard>
        </section>
    );
}
