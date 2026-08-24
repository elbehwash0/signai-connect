import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    drawSkeleton, drawStage, fitBox, idlePose, labelAtFrame, loadImage,
    createTrails, resetTrails, createPacer, type WordBoundary,
} from '../lib/skeleton';
import { requestSign, fetchDictionaryWords, absoluteSignUrl, type SignResponse } from '../lib/signApi';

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

const TIER_CLASS: Record<Tier, string> = {
    ready: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    fetch: 'bg-sky-500/10 text-sky-400 border-sky-500/20',
    unavailable: 'bg-white/[0.04] text-[#6b6b80] border-white/[0.06]',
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
    const navigate = useNavigate();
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

    return (
        <div className="bg-[#06060b] text-[#F0F0F8] min-h-screen flex flex-col antialiased animate-fade-in">
            {/* Header */}
            <header className="sticky top-0 z-40 bg-[#06060b]/80 backdrop-blur-xl border-b border-white/[0.06] w-full h-20 px-6 flex items-center justify-between">
                <div className="flex-1">
                    <button onClick={() => navigate('/dashboard')} className="inline-flex items-center gap-2 text-[#8888A0] hover:text-[#6C5CE7] transition-colors py-2 group">
                        <span className="material-symbols-outlined text-xl group-hover:-translate-x-1 transition-transform">arrow_back</span>
                        <span className="font-label-bold text-label-bold">Back to Dashboard</span>
                    </button>
                </div>
                
                <div className="flex-[2] max-w-xl mx-auto">
                    <div className="relative w-full">
                        <div className="absolute inset-y-0 flex items-center pointer-events-none text-[#8888A0] left-0 pl-4">
                            <span className="material-symbols-outlined">search</span>
                        </div>
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="block w-full py-2.5 bg-[#0d0d14] border border-white/[0.06] rounded-full text-white focus:ring-2 focus:ring-[#6C5CE7] focus:border-transparent transition-all placeholder:text-[#8888A0] pl-12 pr-4 text-sm"
                            placeholder="Search sign language dictionary..."
                        />
                    </div>
                </div>
                <div className="flex-1" />
            </header>

            {/* Main Stage */}
            <main className="flex-grow flex flex-col lg:flex-row p-6 w-full max-w-[1280px] mx-auto gap-6">
                
                {/* Dictionary Sidebar List */}
                <div className="w-full lg:w-1/3 bg-[#0d0d14] border border-white/[0.06] rounded-2xl p-4 flex flex-col h-[500px]">
                    <div className="flex items-baseline justify-between mb-3">
                        <h3 className="text-white font-bold">Words &amp; Gestures</h3>
                        <span className="text-[11px] text-[#6b6b80]">
                            {loading ? 'loading…' : `${filteredData.length} of ${entries.length}`}
                        </span>
                    </div>

                    {/* Availability filter. The counts are the honest ones from the
                        server: how many words can actually be signed, not how many
                        rows the dictionary file happens to have. "No sign" is hidden
                        when nothing falls in it, which is now the normal case. */}
                    <div className="flex gap-1.5 mb-3 flex-wrap">
                        {([
                            ['all', `All${entries.length ? ` (${entries.length})` : ''}`],
                            ['ready', `Instant${counts.ready ? ` (${counts.ready})` : ''}`],
                            ['fetch', `Downloads${counts.fetch ? ` (${counts.fetch})` : ''}`],
                            ...(counts.unavailable
                                ? [['unavailable', `No sign (${counts.unavailable})`]]
                                : []),
                        ] as [typeof tierFilter, string][]).map(([value, label]) => (
                            <button
                                key={value}
                                onClick={() => setTierFilter(value)}
                                className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                                    tierFilter === value
                                        ? 'bg-[#6C5CE7]/15 text-[#6C5CE7] border-[#6C5CE7]/30'
                                        : 'text-[#8888A0] border-white/[0.06] hover:text-[#F0F0F8] hover:bg-white/[0.04]'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    {loadError && (
                        <p className="text-amber-400/90 text-xs mb-2">{loadError}</p>
                    )}

                    <div className="flex-grow overflow-y-auto space-y-1 pr-1">
                        {loading ? (
                            <p className="text-[#8888A0] text-sm p-4 text-center">Loading dictionary…</p>
                        ) : visible.length > 0 ? (
                            <>
                                {visible.map((entry, i) => (
                                    <button
                                        key={`${entry.english}|${entry.word}|${i}`}
                                        onClick={() => selectEntry(entry)}
                                        className={`w-full flex items-center justify-between gap-2 px-4 py-3 rounded-xl transition-all ${selectedEntry && selectedEntry.word === entry.word && selectedEntry.english === entry.english ? 'bg-gradient-to-r from-[#6C5CE7] to-[#6C5CE7]/80 text-white' : 'text-[#8888A0] hover:bg-white/[0.04] hover:text-[#F0F0F8]'} ${entry.tier === 'unavailable' ? 'opacity-60' : ''}`}
                                    >
                                        <div className="text-left min-w-0">
                                            <span className="font-bold block truncate" dir="auto">{entry.word || entry.english}</span>
                                            <span className="text-xs opacity-80 block truncate">{entry.english}</span>
                                        </div>
                                        {pending && pending.word === entry.word && pending.english === entry.english ? (
                                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap bg-sky-500/10 text-sky-400 border-sky-500/20 inline-flex items-center gap-1">
                                                <span className="material-symbols-outlined animate-spin text-[12px] leading-none">progress_activity</span>
                                                {entry.tier === 'fetch' ? 'Fetching' : 'Loading'}
                                            </span>
                                        ) : (
                                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${TIER_CLASS[entry.tier]}`}>
                                                {TIER_LABEL[entry.tier]}
                                            </span>
                                        )}
                                    </button>
                                ))}
                                {filteredData.length > visible.length && (
                                    <button
                                        onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                                        className="w-full py-2.5 mt-1 text-xs font-semibold text-[#6C5CE7] hover:bg-white/[0.04] rounded-xl transition-colors"
                                    >
                                        Show {Math.min(PAGE_SIZE, filteredData.length - visible.length)} more
                                        <span className="text-[#6b6b80] ml-1">
                                            ({filteredData.length - visible.length} left)
                                        </span>
                                    </button>
                                )}
                            </>
                        ) : (
                            <p className="text-[#8888A0] text-sm p-4 text-center">No words match your search.</p>
                        )}
                    </div>
                </div>

                {/* Animation Stage */}
                <div className="flex-1 flex flex-col">
                    <div ref={stageRef} className="relative w-full aspect-video bg-[#06060b] border border-white/[0.06] rounded-2xl overflow-hidden shadow-lg flex flex-col items-center justify-center">
                        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
                        
                        {animState === 'generating' && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 backdrop-blur-sm z-30">
                                <span className="material-symbols-outlined animate-spin text-4xl text-transparent bg-clip-text bg-gradient-to-br from-[#6C5CE7] to-[#00CEC9] mb-3">progress_activity</span>
                                {pending?.tier === 'fetch' ? (
                                    <>
                                        <span className="text-white font-semibold">
                                            Downloading this sign{pending.source ? ` from ${pending.source}` : ''}…
                                        </span>
                                        <span className="text-[#8888A0] text-xs mt-1">
                                            About {FETCH_HINT} the first time. It is cached
                                            afterwards and plays instantly.
                                        </span>
                                    </>
                                ) : (
                                    <span className="text-white font-semibold">Building the animation…</span>
                                )}
                            </div>
                        )}
                        {animState === 'notfound' && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/50 backdrop-blur-sm z-30 px-8 text-center">
                                <span className="material-symbols-outlined text-4xl text-amber-500 mb-3">
                                    {failure?.tier === 'fetch' ? 'cloud_off' : 'info'}
                                </span>
                                {failure?.tier === 'fetch' ? (
                                    <>
                                        <span className="text-white font-semibold">
                                            Could not download this sign right now.
                                        </span>
                                        <span className="text-[#8888A0] text-xs mt-1">
                                            {failure.source
                                                ? `${failure.source} did not answer.`
                                                : 'The source host did not answer.'}{' '}
                                            Press replay to try again.
                                        </span>
                                    </>
                                ) : (
                                    <>
                                        <span className="text-white font-semibold">No sign recorded for this word yet.</span>
                                        <span className="text-[#8888A0] text-xs mt-1">
                                            This entry is not in the sign vocabulary, so there is no clip to
                                            download.
                                        </span>
                                    </>
                                )}
                            </div>
                        )}

                        {/* Arabic & English Overlay */}
                        <div className="absolute bottom-6 right-6 z-20 text-right">
                            <h2 className="text-4xl font-black text-white" dir="auto">
                                {selectedEntry ? (selectedEntry.word || selectedEntry.english) : ''}
                            </h2>
                            <p className="font-caption-xs text-xs text-[#8888A0] uppercase tracking-widest mt-1">
                                {selectedEntry?.english}
                                {/* A phrase expands to several signs; name the one on screen. */}
                                {currentLabel && animBoundaries.length > 1 && (
                                    <span className="ml-2 text-[#6C5CE7]">
                                        {currentLabel.word} {currentLabel.index + 1}/{animBoundaries.length}
                                    </span>
                                )}
                            </p>
                            {selectedEntry && (
                                <span className={`inline-block mt-2 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${TIER_CLASS[selectedEntry.tier]}`}>
                                    {TIER_LABEL[selectedEntry.tier]}
                                    {selectedEntry.source ? ` · ${selectedEntry.source}` : ''}
                                </span>
                            )}
                        </div>

                        {/* Playing State Badge */}
                        <div className="absolute top-4 left-4 z-10 flex items-center gap-2 glass px-3 py-1.5 rounded-full">
                            <div className={`status-dot ${isPlaying ? 'bg-[#6C5CE7] animate-ping' : 'bg-[#8888A0]'} `} />
                            <span className="text-[10px] font-bold text-[#F0F0F8] uppercase tracking-wider">{isPlaying ? 'Playing' : 'Paused'}</span>
                        </div>
                    </div>

                    {/* Controls Bar */}
                    <div className="w-full mt-4 bg-[#0d0d14] border border-white/[0.06] rounded-xl p-4 flex items-center justify-between shadow-sm">
                        <div className="flex items-center gap-4">
                            <button onClick={handlePlayPause} className="w-12 h-12 bg-gradient-to-r from-[#6C5CE7] to-[#00CEC9] shadow-[0_0_15px_rgba(108,92,231,0.5)] text-white rounded-full flex items-center justify-center hover:scale-105 transition-all">
                                <span className="material-symbols-outlined text-2xl">
                                    {isPlaying ? 'pause' : 'play_arrow'}
                                </span>
                            </button>
                            <button onClick={handleReplay} className="w-10 h-10 text-[#8888A0] hover:text-[#F0F0F8] hover:bg-white/[0.04] rounded-full flex items-center justify-center transition-colors" title="Replay">
                                <span className="material-symbols-outlined text-xl">replay</span>
                            </button>
                            <div className="w-px h-6 bg-white/[0.06] mx-2" />
                            <button
                                onClick={() => setIsLooping(!isLooping)}
                                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg transition-colors ${isLooping ? 'bg-[#6C5CE7]/15 text-[#6C5CE7]' : 'text-[#8888A0] hover:text-[#F0F0F8] hover:bg-white/[0.04]'} `}
                            >
                                <span className="material-symbols-outlined text-base">sync</span>
                                <span className="text-xs font-semibold">Loop</span>
                            </button>
                        </div>

                        <div className="flex items-center gap-3">
                            <select
                                value={speed}
                                onChange={(e) => {
                                    setSpeed(parseFloat(e.target.value));
                                    (window as any).dictionarySpeed = parseFloat(e.target.value);
                                }}
                                className="appearance-none bg-[#06060b] border border-white/[0.06] text-[#F0F0F8] text-xs font-semibold rounded-lg pl-3 pr-8 py-2 focus:ring-[#6C5CE7] focus:border-[#6C5CE7] cursor-pointer"
                            >
                                <option value="1.0">1.0x Speed</option>
                                <option value="0.75">0.75x Speed</option>
                                <option value="0.5">0.5x Speed</option>
                            </select>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
}
