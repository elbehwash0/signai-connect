import { useState, useEffect, useRef, useMemo } from 'react';
import PageShell from '../components/ui/PageShell';
import { IconButton } from '../components/ui/Button';
import {
    drawSkeleton, drawStage, fitBox, idlePose, labelAtFrame, loadImage,
    createTrails, resetTrails, createPacer, STAGE_BG, type WordBoundary,
} from '../lib/skeleton';
import { requestSign, fetchDictionaryWords, absoluteSignUrl, type SignResponse } from '../lib/signApi';
import {
    CloudOff, Info, Pause, PlayArrow, ProgressActivity, Replay, Search, Sync, Warning,
} from '../components/ui/icons';

type Tier = 'ready' | 'fetch' | 'unavailable';

interface DictEntry {
    word: string;            // Arabic
    english: string;
    category: string;
    /** ready = plays instantly · fetch = downloads on first play · unavailable = no clip */
    tier: Tier;
    source?: string | null;
}

const TIER_LABEL: Record<Tier, string> = {
    ready: 'Instant',
    fetch: 'Downloads',
    unavailable: 'No sign yet',
};

/**
 * How long a first play of a `fetch` word takes: the server downloads the clip
 * from its source host and runs pose extraction over it. Measured 1.8 s on
 * spreadthesign up to 7 s on aslbricks, which serves multi-megabyte clips — so
 * the copy gives the range rather than a single number it would often miss.
 */
const FETCH_HINT = '2-7 seconds';

/**
 * Tier badges, on page tokens rather than fixed dark-theme values.
 *
 * These were `text-emerald-400` / `text-sky-400` on 10% tints, which are legible
 * on a near-black panel and about 2:1 on a white card. Emerald/sky 700 clear 4.5:1
 * on the light card and the `dark:` values restore the bright pair.
 */
const TIER_CLASS: Record<Tier, string> = {
    ready: 'bg-emerald-500/10 text-emerald-700 border-emerald-600/25 dark:text-emerald-300 dark:border-emerald-400/25',
    fetch: 'bg-sky-500/10 text-sky-700 border-sky-600/25 dark:text-sky-300 dark:border-sky-400/25',
    unavailable: 'bg-surface text-ink-3 border-line',
};

/**
 * Rows put into the DOM at a time. The joined dictionary is ~2200 entries; the
 * browser handles that list fine, but not as 2200 mounted buttons.
 */
const PAGE_SIZE = 200;

// ─── Idle resting pose ────────────────────────────────────────────────────────
// Built as landmarks and drawn by the shared renderer, so the figure at rest is
// the same mannequin that performs the signs. This page used to hand-draw its own
// stick figure from fractions of the canvas height — with different proportions
// from the other page and from the avatar — which is why the canvas visibly
// changed style the moment playback started.
function drawIdlePose(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    drawStage(ctx, w, h);
    drawSkeleton(ctx, w, h, idlePose(t), { time: t / 1000 });
}

export default function DictionaryPage() {
    const [searchQuery, setSearchQuery] = useState('');
    const [entries, setEntries] = useState<DictEntry[]>([]);
    const [counts, setCounts] = useState<Partial<Record<Tier, number>>>({});
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    // Show everything by default. When only 220 of 2001 words had a local clip,
    // defaulting to "Instant" was the only way to keep the list useful; now every
    // word in the vocabulary plays, so hiding 1781 of them behind a filter is the
    // thing that makes them look broken.
    const [tierFilter, setTierFilter] = useState<'all' | Tier>('all');
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
    const [selectedEntry, setSelectedEntry] = useState<DictEntry | null>(null);

    // Animation state
    const [animState, setAnimState] = useState<'idle' | 'generating' | 'animating' | 'notfound'>('idle');
    // The entry currently being generated, so the overlay can say whether it is
    // replaying a local clip or downloading one — a 3 s wait with no explanation
    // reads as a hang.
    const [pending, setPending] = useState<DictEntry | null>(null);
    const [failure, setFailure] = useState<{ tier: Tier; source?: string | null } | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [speed, setSpeed] = useState(1.0);
    const [isLooping, setIsLooping] = useState(false);
    const [animBoundaries, setAnimBoundaries] = useState<WordBoundary[]>([]);
    const [animFrame, setAnimFrame] = useState(0);

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const tRef = useRef(0);

    // Playback state ref
    const playStateRef = useRef<any>(null);
    // Which request the UI is currently interested in. A `fetch` word takes a few
    // seconds, so clicking down the list reliably leaves earlier requests in
    // flight; without this the slower one lands last and plays the wrong word.
    const reqIdRef = useRef(0);
    // Which rAF loop owns the canvas. Pause-then-play, replay and clicking a new
    // word each called startPlaybackLoop again while the previous loop was still
    // scheduled, so two or three loops advanced the same clip on every tick — the
    // clip ran at 2-3x speed and looked like it was skipping frames. A loop whose
    // token is stale returns instead of rescheduling.
    const loopTokenRef = useRef(0);

    // ── Load the dictionary, joined against the words that can actually render ──
    useEffect(() => {
        const ac = new AbortController();
        fetchDictionaryWords({ signal: ac.signal })
            .then(data => {
                if (data.status !== 'ok' || !Array.isArray(data.words)) {
                    setLoadError('The dictionary service returned no words.');
                    return;
                }
                const rows: DictEntry[] = data.words.map(w => ({
                    word: (w.word || '').trim(),
                    english: (w.english || '').trim(),
                    category: w.category || 'Vocabulary',
                    tier: (w.tier as Tier) || 'unavailable',
                    source: w.source,
                })).filter(e => e.word || e.english);

                // Playable first, then alphabetically. Scrolling past hundreds of
                // "no sign yet" rows to reach a working one is the whole complaint.
                const rank: Record<Tier, number> = { ready: 0, fetch: 1, unavailable: 2 };
                rows.sort((a, b) =>
                    rank[a.tier] - rank[b.tier] || a.english.localeCompare(b.english));

                setEntries(rows);
                setCounts(data.counts || {});
            })
            .catch(err => {
                if (err.name === 'AbortError') return;
                console.error('Failed to fetch dictionary', err);
                setLoadError('Could not reach the dictionary service on port 3001.');
            })
            .finally(() => setLoading(false));
        return () => ac.abort();
    }, []);

    // ── Filtering ──
    // An empty search shows the whole list. It used to fall back to seven
    // hardcoded words, so the dictionary looked nearly empty until you typed.
    const searchTrimmed = searchQuery.trim();
    const filteredData = useMemo(() => {
        const needle = searchTrimmed.toLowerCase();
        return entries.filter(e => {
            if (tierFilter !== 'all' && e.tier !== tierFilter) return false;
            if (!needle) return true;
            return e.word.includes(searchTrimmed) ||
                e.english.toLowerCase().includes(needle);
        });
    }, [entries, searchTrimmed, tierFilter]);

    // A new filter or query starts the list from the top again.
    useEffect(() => { setVisibleCount(PAGE_SIZE); }, [searchTrimmed, tierFilter]);

    // Select the first playable word once the list arrives.
    useEffect(() => {
        if (selectedEntry || entries.length === 0) return;
        setSelectedEntry(entries.find(e => e.tier === 'ready') || entries[0]);
    }, [entries, selectedEntry]);

    // Resize canvas to match stage container
    useEffect(() => {
        const stage = stageRef.current;
        const canvas = canvasRef.current;
        if (!stage || !canvas) return;

        const resizeCanvas = () => {
            const containerW = stage.clientWidth;
            const containerH = stage.clientHeight;
            if (containerW <= 0 || containerH <= 0) return;
            canvas.width = containerW;
            canvas.height = containerH;
        };

        resizeCanvas();
        const observer = new ResizeObserver(resizeCanvas);
        observer.observe(stage);
        return () => observer.disconnect();
    }, []);

    // Idle pose rendering loop
    useEffect(() => {
        let raf: number;
        const loop = () => {
            tRef.current = Date.now();
            if (animState === 'idle' || animState === 'generating' || animState === 'notfound') {
                const canvas = canvasRef.current;
                if (canvas) {
                    const ctx = canvas.getContext('2d');
                    if (ctx) drawIdlePose(ctx, canvas.width, canvas.height, tRef.current);
                }
            }
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
    }, [animState]);

    const animateWord = async (entry: DictEntry) => {
        const query = (entry.word || entry.english || '').trim();
        if (!query) return;

        const reqId = ++reqIdRef.current;
        setAnimState('generating');
        setPending(entry);
        setFailure(null);
        setIsPlaying(false);
        setAnimBoundaries([]);
        setAnimFrame(0);
        loopTokenRef.current++;          // stop whatever is drawing right now
        if (playStateRef.current) playStateRef.current.playing = false;
        playStateRef.current = null;

        let data: SignResponse;
        try {
            // Landmarks mode: joints over the wire, drawn here. Sprite mode had
            // Python render 800x600 OpenCV frames into a JPEG grid first, which is
            // several seconds of work for a picture this canvas already draws.
            //
            // literal: a dictionary lookup is one word the user picked from a list,
            // so it is signed as itself. The sentence translator reads the same
            // tokens in context — dropping "a" as an article, expanding "u" to
            // "you" — which is the wrong answer to "show me this entry".
            data = await requestSign(query, { mode: 'landmarks', literal: true });
        } catch (err: any) {
            if (reqId !== reqIdRef.current) return;
            if (!err?.payload) console.error('Error fetching animation:', err);
            setFailure({ tier: entry.tier, source: entry.source });
            setAnimState('notfound');
            setPending(null);
            return;
        }
        // A word the user has already navigated away from. Its clip is cached
        // server-side now, so the work was not wasted — but it must not play.
        if (reqId !== reqIdRef.current) return;
        setPending(null);

        setAnimBoundaries(data.word_boundaries || []);
        // The loop reads these synchronously to decide when the caption changes,
        // so they travel on the ref rather than through React state.
        const boundaries = data.word_boundaries || [];

        if (data.frames && data.frames.length > 0) {
            playStateRef.current = {
                frames: data.frames,
                totalFrames: Math.min(data.frames.length, data.totalFrames || data.frames.length),
                fps: data.fps || 30,
                playing: true,
                boundaries,
            };
        } else if (data.spriteUrl) {
            const sprite = await loadImage(absoluteSignUrl(data.spriteUrl)!);
            playStateRef.current = {
                sprite,
                frameWidth: data.frameWidth || 800,
                frameHeight: data.frameHeight || 600,
                spriteCols: data.spriteCols || 6,
                totalFrames: data.totalFrames,
                fps: data.fps || 30,
                playing: true,
                boundaries,
            };
        } else if (data.totalFrames > 0 && data.frameBaseUrl) {
            // Loose per-frame JPEGs: no longer produced, but old cached sessions have them.
            const base = absoluteSignUrl(data.frameBaseUrl)!;
            const images = await Promise.all(
                Array.from({ length: data.totalFrames }, (_, i) =>
                    loadImage(`${base}${String(i).padStart(4, '0')}.jpg`)),
            );
            playStateRef.current = {
                images,
                totalFrames: images.length,
                fps: data.fps || 30,
                playing: true,
                boundaries,
            };
        } else {
            setFailure({ tier: entry.tier, source: entry.source });
            setAnimState('notfound');
            return;
        }

        // Sprite and per-frame paths await image loads above, so re-check.
        if (reqId !== reqIdRef.current) return;
        setAnimState('animating');
        setIsPlaying(true);
        startPlaybackLoop();
    };

    const startPlaybackLoop = (fromFrame = 0) => {
        const state = playStateRef.current;
        if (!state) return;

        state.playing = true;
        const myToken = ++loopTokenRef.current;
        setIsPlaying(true);
        let frameIdx = fromFrame;
        // Wrist-trail history for the avatar's hands; cleared when the clip loops
        // so the trail does not streak from the last frame back to the first.
        const trails = createTrails();

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const totalFrames = state.totalFrames || 0;
        const boundaries: WordBoundary[] = state.boundaries || [];
        // Only the caption reads animFrame, and a caption changes at a word
        // boundary — once or twice in a sentence, never in a one-word dictionary
        // entry. Calling setAnimFrame every frame re-rendered the whole page, list
        // and all, 30 times a second; that was the stutter.
        let labelIdx = -1;
        const pacer = createPacer(state.fps);

        const loop = (now: number) => {
            const st = playStateRef.current;
            if (!st || !st.playing || myToken !== loopTokenRef.current) return;
            requestAnimationFrame(loop);

            const steps = pacer.tick(now, (window as any).dictionarySpeed || 1.0);
            if (steps === 0) return;

            const cw = canvas.width;
            const ch = canvas.height;

            // Draw, then advance. Incrementing first left the canvas showing a
            // frame past the end of the clip for one tick.
            if (state.sprite) {
                const box = fitBox(cw, ch, state.frameWidth, state.frameHeight);
                ctx.clearRect(0, 0, cw, ch);
                ctx.drawImage(
                    state.sprite,
                    (frameIdx % state.spriteCols) * state.frameWidth,
                    Math.floor(frameIdx / state.spriteCols) * state.frameHeight,
                    state.frameWidth, state.frameHeight,
                    box.x, box.y, box.w, box.h,
                );
            } else if (state.frames && state.frames[frameIdx]) {
                drawStage(ctx, cw, ch);
                drawSkeleton(ctx, cw, ch, state.frames[frameIdx], { trails });
            } else if (state.images && state.images[frameIdx]?.complete) {
                const img = state.images[frameIdx];
                if (img.naturalWidth) {
                    const box = fitBox(cw, ch, img.naturalWidth, img.naturalHeight);
                    ctx.clearRect(0, 0, cw, ch);
                    ctx.drawImage(img, box.x, box.y, box.w, box.h);
                }
            }

            const label = labelAtFrame(boundaries, frameIdx, Math.max(labelIdx, 0));
            if (label && label.index !== labelIdx) {
                labelIdx = label.index;
                setAnimFrame(frameIdx);
            }
            state.frameIdx = frameIdx;

            for (let s = 0; s < steps; s++) {
                frameIdx++;
                if (frameIdx < totalFrames) continue;
                if ((window as any).dictionaryIsLooping) {
                    frameIdx = 0;
                    labelIdx = -1;
                    resetTrails(trails);
                } else {
                    st.playing = false;
                    st.frameIdx = 0;
                    setIsPlaying(false);
                    setAnimState('idle');
                    return;
                }
            }
        };
        requestAnimationFrame(loop);
    };

    // Keep global state for loop and speed so rAF sees it easily
    useEffect(() => {
        (window as any).dictionaryIsLooping = isLooping;
        (window as any).dictionarySpeed = speed;
    }, [isLooping, speed]);

    const handlePlayPause = () => {
        if (!selectedEntry) return;

        if (!playStateRef.current && !isPlaying) {
            animateWord(selectedEntry);
            return;
        }

        if (isPlaying) {
            setIsPlaying(false);
            loopTokenRef.current++;
            if (playStateRef.current) playStateRef.current.playing = false;
        } else {
            if (playStateRef.current) {
                setAnimState('animating');
                // Resume where it stopped. Passing no frame restarted the clip
                // from zero, so pause/play was indistinguishable from replay.
                startPlaybackLoop(playStateRef.current.frameIdx || 0);
            } else {
                animateWord(selectedEntry);
            }
        }
    };

    const handleReplay = () => {
        if (!selectedEntry) return;
        loopTokenRef.current++;
        if (playStateRef.current) {
            playStateRef.current.playing = false;
        }
        animateWord(selectedEntry);
    };

    const selectEntry = (entry: DictEntry) => {
        setSelectedEntry(entry);
        loopTokenRef.current++;
        if (playStateRef.current) playStateRef.current.playing = false;
        playStateRef.current = null;
        setAnimState('idle');
        setFailure(null);
        setIsPlaying(false);
        // Every tier is attempted, including `fetch`: the server downloads that
        // clip from its source host on first play and caches it, so refusing to
        // try is the bug, not the safeguard. Only an entry that joined to no gloss
        // at all has nothing to attempt.
        if (entry.tier === 'unavailable') {
            reqIdRef.current++;      // discard anything still in flight
            setPending(null);
            setFailure({ tier: entry.tier, source: entry.source });
            setAnimState('notfound');
            return;
        }
        animateWord(entry);
    };

    const visible = filteredData.slice(0, visibleCount);
    // The sign on screen right now — a phrase can expand to several signs.
    const currentLabel = animState === 'animating'
        ? labelAtFrame(animBoundaries, animFrame)
        : null;

    const isSelected = (e: DictEntry) =>
        !!selectedEntry && selectedEntry.word === e.word && selectedEntry.english === e.english;

    const filters: [typeof tierFilter, string][] = [
        ['all', `All${entries.length ? ` (${entries.length})` : ''}`],
        ['ready', `Instant${counts.ready ? ` (${counts.ready})` : ''}`],
        ['fetch', `Downloads${counts.fetch ? ` (${counts.fetch})` : ''}`],
        // "No sign" is hidden when nothing falls in it, which is now the normal case.
        ...(counts.unavailable
            ? [['unavailable', `No sign (${counts.unavailable})`] as [typeof tierFilter, string]]
            : []),
    ];

    return (
        <PageShell
            fullHeight
            footer={false}
            contained={false}
            className="flex flex-col lg:flex-row gap-4 px-4 sm:px-6 lg:px-8 pt-3 pb-4 sm:pb-6"
        >
            {/* ── Word list ── */}
            <aside className="flex flex-col shrink-0 w-full lg:w-80 xl:w-96 max-h-[42vh] lg:max-h-none rounded-2xl bg-card border border-line overflow-hidden">
                <div className="p-3 border-b border-line">
                    <h1 className="sr-only">Sign dictionary</h1>
                    <label htmlFor="dict-search" className="sr-only">Search the dictionary</label>
                    <div className="relative">
                        <Search
                            size={16}
                            aria-hidden="true"
                            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none"
                        />
                        <input
                            id="dict-search"
                            type="search"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            /* text-base, not the 13px body step: iOS Safari zooms the
                               page when a focused input is under 16px. */
                            className="w-full rounded-full bg-surface border border-line pl-10 pr-4 min-h-11 text-base text-ink placeholder:text-ink-3 focus:outline-none focus:border-accent/60 transition-colors duration-200"
                            placeholder="Arabic or English…"
                            dir="auto"
                        />
                    </div>

                    {/* Availability filter. The counts are the honest ones from the
                        server: how many words can actually be signed, not how many
                        rows the dictionary file happens to have. */}
                    <div role="group" aria-label="Filter by availability" className="flex flex-wrap gap-1.5 mt-2.5">
                        {filters.map(([value, label]) => (
                            <button
                                key={value}
                                type="button"
                                onClick={() => setTierFilter(value)}
                                aria-pressed={tierFilter === value}
                                className={`rounded-full border px-3.5 min-h-11 text-micro font-semibold transition-colors duration-200 cursor-pointer ${
                                    tierFilter === value
                                        ? 'bg-accent text-on-accent border-accent'
                                        : 'bg-surface text-ink-2 border-line hover:text-ink hover:border-line-strong'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    <p className="mt-2 text-micro text-ink-3 nums" aria-live="polite">
                        {loading
                            ? 'Loading the dictionary…'
                            : `${filteredData.length.toLocaleString('en-US')} of ${entries.length.toLocaleString('en-US')} words`}
                    </p>
                </div>

                {loadError && (
                    <div
                        role="status"
                        className="flex items-start gap-2 m-3 rounded-xl border border-warn/30 bg-warn/10 px-3 py-2.5 text-body-sm text-warn"
                    >
                        <Warning size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span>{loadError}</span>
                    </div>
                )}

                <div className="flex-1 min-h-0 overflow-y-auto p-2">
                    {loading ? (
                        <p className="p-4 text-center text-body-sm text-ink-3">Loading dictionary…</p>
                    ) : visible.length > 0 ? (
                        <>
                            <ul className="space-y-0.5">
                                {visible.map((entry, i) => (
                                    <li key={`${entry.english}|${entry.word}|${i}`}>
                                        <button
                                            type="button"
                                            onClick={() => selectEntry(entry)}
                                            aria-current={isSelected(entry) ? 'true' : undefined}
                                            className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 min-h-11 text-left transition-colors duration-200 cursor-pointer ${
                                                isSelected(entry)
                                                    ? 'bg-accent text-on-accent'
                                                    : 'text-ink-2 hover:bg-surface hover:text-ink'
                                            }`}
                                        >
                                            <span className="min-w-0">
                                                <span className="block truncate font-medium text-nav-lg" dir="auto">
                                                    {entry.word || entry.english}
                                                </span>
                                                <span className={`block truncate text-micro ${isSelected(entry) ? 'opacity-80' : 'text-ink-3'}`}>
                                                    {entry.english}
                                                </span>
                                            </span>

                                            {pending && pending.word === entry.word && pending.english === entry.english ? (
                                                <span className="inline-flex items-center gap-1 shrink-0 rounded-full border px-2 py-0.5 text-micro font-semibold whitespace-nowrap bg-sky-500/10 text-sky-700 border-sky-600/25 dark:text-sky-300 dark:border-sky-400/25">
                                                    <ProgressActivity size={11} aria-hidden="true" className="animate-spin" />
                                                    {entry.tier === 'fetch' ? 'Fetching' : 'Loading'}
                                                </span>
                                            ) : (
                                                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-micro font-semibold whitespace-nowrap ${
                                                    isSelected(entry)
                                                        ? 'bg-white/15 text-on-accent border-white/25'
                                                        : TIER_CLASS[entry.tier]
                                                }`}>
                                                    {TIER_LABEL[entry.tier]}
                                                </span>
                                            )}
                                        </button>
                                    </li>
                                ))}
                            </ul>

                            {filteredData.length > visible.length && (
                                <button
                                    type="button"
                                    onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                                    className="w-full mt-1.5 rounded-xl min-h-11 text-body-sm font-semibold text-accent hover:bg-accent/10 transition-colors duration-200 cursor-pointer"
                                >
                                    Show {Math.min(PAGE_SIZE, filteredData.length - visible.length)} more
                                    <span className="ml-1 font-normal text-ink-3 nums">
                                        ({(filteredData.length - visible.length).toLocaleString('en-US')} left)
                                    </span>
                                </button>
                            )}
                        </>
                    ) : (
                        <p className="p-4 text-center text-body-sm text-ink-3">
                            No words match “{searchTrimmed}”.
                        </p>
                    )}
                </div>
            </aside>

            {/* ── Stage + controls ── */}
            <div className="flex-1 flex flex-col gap-3 min-h-0 min-w-0">
                {/* Dark on purpose, and taking its colour from the renderer: the
                    sprite-sheet path draws frames Python rendered against STAGE_BG,
                    so a light canvas would make the two paths look unrelated. */}
                <div
                    ref={stageRef}
                    className="relative flex-1 min-h-0 rounded-2xl border border-line overflow-hidden"
                    style={{ backgroundColor: STAGE_BG }}
                >
                    <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

                    {animState === 'generating' && (
                        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/45 backdrop-blur-sm px-8 text-center">
                            <ProgressActivity size={32} aria-hidden="true" className="animate-spin text-white/80" />
                            {pending?.tier === 'fetch' ? (
                                <>
                                    <p className="text-body-sm font-semibold text-white">
                                        Downloading this sign{pending.source ? ` from ${pending.source}` : ''}…
                                    </p>
                                    <p className="text-micro text-white/70 max-w-xs">
                                        About {FETCH_HINT} the first time. It is cached afterwards and
                                        plays instantly.
                                    </p>
                                </>
                            ) : (
                                <p className="text-body-sm font-semibold text-white">Building the animation…</p>
                            )}
                        </div>
                    )}

                    {animState === 'notfound' && (
                        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/55 backdrop-blur-sm px-8 text-center">
                            {failure?.tier === 'fetch' ? (
                                <>
                                    <CloudOff size={30} aria-hidden="true" className="text-amber-300" />
                                    <p className="text-body-sm font-semibold text-white">
                                        Could not download this sign right now.
                                    </p>
                                    <p className="text-micro text-white/70 max-w-xs">
                                        {failure.source
                                            ? `${failure.source} did not answer.`
                                            : 'The source host did not answer.'}{' '}
                                        Press replay to try again.
                                    </p>
                                </>
                            ) : (
                                <>
                                    <Info size={30} aria-hidden="true" className="text-amber-300" />
                                    <p className="text-body-sm font-semibold text-white">
                                        No sign recorded for this word yet.
                                    </p>
                                    <p className="text-micro text-white/70 max-w-xs">
                                        This entry is not in the sign vocabulary, so there is no clip to
                                        download.
                                    </p>
                                </>
                            )}
                        </div>
                    )}

                    {/* Word overlay. Fixed light values, not page tokens: this sits on
                        the canvas, which is the same dark surface in both themes. */}
                    <div className="absolute bottom-5 right-5 z-20 text-right max-w-[70%]">
                        <p className="text-3xl sm:text-4xl font-semibold text-white" dir="auto">
                            {selectedEntry ? (selectedEntry.word || selectedEntry.english) : ''}
                        </p>
                        <p className="mt-1 text-micro font-semibold uppercase tracking-wider text-white/65">
                            {selectedEntry?.english}
                            {/* A phrase expands to several signs; name the one on screen. */}
                            {currentLabel && animBoundaries.length > 1 && (
                                <span className="ml-2 text-white nums">
                                    {currentLabel.word} {currentLabel.index + 1}/{animBoundaries.length}
                                </span>
                            )}
                        </p>
                        {selectedEntry && (
                            <span className="inline-block mt-2 rounded-full bg-black/50 px-2.5 py-0.5 text-micro font-semibold text-white/85">
                                {TIER_LABEL[selectedEntry.tier]}
                                {selectedEntry.source ? ` · ${selectedEntry.source}` : ''}
                            </span>
                        )}
                    </div>

                    <div className="absolute top-3 left-3 z-10 flex items-center gap-2 rounded-full bg-black/45 backdrop-blur-sm px-3 py-1.5">
                        <span
                            aria-hidden="true"
                            className={`w-1.5 h-1.5 rounded-full ${isPlaying ? 'bg-emerald-400' : 'bg-white/40'}`}
                        />
                        <span className="text-micro font-semibold uppercase tracking-wider text-white/85">
                            {isPlaying ? 'Playing' : 'Paused'}
                        </span>
                    </div>
                </div>

                {/* ── Controls ── */}
                <div className="shrink-0 flex items-center justify-between gap-3 rounded-2xl bg-card border border-line p-2.5">
                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={handlePlayPause}
                            aria-label={isPlaying ? 'Pause' : 'Play'}
                            className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-accent text-on-accent hover:bg-accent-hover transition-colors duration-200 cursor-pointer"
                        >
                            {isPlaying
                                ? <Pause size={20} aria-hidden="true" />
                                : <PlayArrow size={20} aria-hidden="true" />}
                        </button>

                        <IconButton label="Replay from the start" onClick={handleReplay}>
                            <Replay size={18} aria-hidden="true" />
                        </IconButton>

                        <span aria-hidden="true" className="w-px h-6 bg-line mx-1" />

                        <button
                            type="button"
                            onClick={() => setIsLooping(!isLooping)}
                            aria-pressed={isLooping}
                            className={`inline-flex items-center gap-2 rounded-full px-3.5 min-h-11 text-body-sm font-medium transition-colors duration-200 cursor-pointer ${
                                isLooping
                                    ? 'bg-accent/10 text-accent'
                                    : 'text-ink-2 hover:bg-surface hover:text-ink'
                            }`}
                        >
                            <Sync size={16} aria-hidden="true" />
                            Loop
                        </button>
                    </div>

                    <div className="flex items-center gap-2">
                        <label htmlFor="speed" className="sr-only">Playback speed</label>
                        <select
                            id="speed"
                            value={speed}
                            onChange={(e) => {
                                setSpeed(parseFloat(e.target.value));
                                (window as any).dictionarySpeed = parseFloat(e.target.value);
                            }}
                            className="rounded-full bg-surface border border-line px-3.5 min-h-11 text-body-sm font-medium text-ink focus:outline-none focus:border-accent/60 transition-colors duration-200 cursor-pointer"
                        >
                            <option value="1.0">1.0× speed</option>
                            <option value="0.75">0.75× speed</option>
                            <option value="0.5">0.5× speed</option>
                        </select>
                    </div>
                </div>
            </div>
        </PageShell>
    );
}
