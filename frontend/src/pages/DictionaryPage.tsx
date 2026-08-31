import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react';
import PageShell from '../components/ui/PageShell';
import Button, { IconButton } from '../components/ui/Button';
import Drawer from '../components/ui/Drawer';
import { Segmented } from '../components/ui/Pill';
import {
    drawSkeleton, drawStage, fitBox, idlePose, labelAtFrame, loadImage,
    createTrails, resetTrails, createPacer, createLandmarkSampler, STAGE_BG, type WordBoundary,
} from '../lib/skeleton';
import {
    requestSign, fetchDictionaryWords, absoluteSignUrl, startAcquire, pollAcquire,
    triedHosts, acquireStageLabel, acquireElapsedSeconds, resetAcquireClock,
    type SignResponse, type AcquireResponse,
} from '../lib/signApi';
import {
    CloudOff, Info, MenuBook, Pause, PlayArrow, ProgressActivity, Replay, Search, Sync, Warning,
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
 * How long a first play of a `fetch` word takes.
 *
 * The server no longer walks the candidate list one host at a time with a
 * twenty-second timeout on each: it asks four at once with a 2 KB range request,
 * spends the real download only on one that answered, and runs the pose extraction
 * in the same job — so a word whose first-ranked host is quiet costs one probe round
 * rather than a minute of timeouts.
 *
 * Measured over eighteen words against the live hosts: median 2.9 s, twelve of them
 * under 5 s, and a tail at 13-21 s where the host serves an unexpectedly large clip.
 * The copy gives a range rather than a single number it would often miss, and the
 * scrim shows a running seconds counter past three, so the tail reads as a slow
 * download rather than as this text being wrong.
 */
const FETCH_HINT = '3-10 seconds';

/**
 * Downloading a word the machine does not have, and how long the page waits.
 *
 * A `fetch`-tier word used to be unplayable from here, and the reason was
 * structural rather than a bug in this file: the dictionary plays a word through
 * `/api/text-to-sign`, and that endpoint deliberately never touches the network,
 * because a translation has to answer in about a second. So the page asked for a
 * word that was not on disk, got nothing back, and reported that the word's
 * listed source host "did not answer" — a host nothing had contacted.
 *
 * Now a miss starts a real download through `/api/acquire-word` and this page
 * watches it. The wait is a few seconds rather than a minute — the server asks
 * several sites at once instead of walking them — and the scrim reports the step it
 * is on, the hosts that were actually asked and the seconds elapsed, so a long one
 * reads as work. POLL_MS is loose on purpose: the server caches its snapshot for
 * about 400ms and every poll is a round trip down a pipe shared with translation.
 *
 * Reaching ACQUIRE_TIMEOUT_MS is not a failure of the download — the queue keeps
 * going, and the word usually appears a little later — so the copy says so and
 * offers replay rather than calling the word missing. It is set above the queue's
 * own per-word budget for a clicked word (30 s) plus its landmark pass, with room
 * for a word that had to wait behind one, and no higher: a page still spinning long
 * after the queue has given up is a page lying about what is happening.
 */
const POLL_MS = 1200;
const ACQUIRE_TIMEOUT_MS = 60_000;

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
// Device px reserved at the bottom of the skeleton canvas so the figure's feet
// clear the floating transport bar (bottom-3 + its ~76px height) instead of being
// drawn behind it.
const SKELETON_INSET = 104;

// Letterbox scale multiplier — see TextToSignPage. Grows the figure into the dead
// band above its crown without pushing anything off-canvas or under the transport.
const SKELETON_ZOOM = 1.14;

function drawIdlePose(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    drawStage(ctx, w, h);
    drawSkeleton(ctx, w, h, idlePose(t), {
        time: t / 1000,
        bottomInset: SKELETON_INSET,
        zoom: SKELETON_ZOOM,
    });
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
    // Below `lg` the word list is a slide-over. It used to be a 42vh block above
    // the stage, which on a phone left the figure about 200px tall — the list was
    // taking most of the screen away from the thing it exists to point at.
    const [listOpen, setListOpen] = useState(false);

    // Animation state
    const [animState, setAnimState] = useState<'idle' | 'generating' | 'downloading' | 'animating' | 'notfound'>('idle');
    // The entry currently being generated, so the overlay can say whether it is
    // replaying a local clip or downloading one — a 3 s wait with no explanation
    // reads as a hang.
    const [pending, setPending] = useState<DictEntry | null>(null);
    /**
     * The download in flight, as the server reports it.
     *
     * `tried` is the load-bearing field: hosts that were actually contacted, in
     * order. Everything the page used to say about sources came from the static
     * `source` label in renderable-words.json, which describes where a clip could
     * come from, not where anyone looked.
     */
    const [download, setDownload] = useState<{
        word: string;
        state: AcquireResponse['state'];
        tried: string[];
        source: string | null;
        /** Words ahead of this one in the queue. */
        pending: number;
        /**
         * What the queue is doing right now, worded for the reader, and how long it
         * has been going. Both exist for the same reason `tried` does: the three
         * timestamps and the stage were already being recorded and reaching the
         * browser, and nothing read them — so a twelve-second wait looked exactly
         * like a hang.
         */
        stage: string;
        seconds: number;
    } | null>(null);
    const [failure, setFailure] = useState<{
        tier: Tier;
        /** Hosts asked before giving up. Empty means nothing was asked. */
        tried?: string[];
        /** `no-source` · `out-of-time` · `error` · `still-working` · `no-gloss` */
        reason?: string | null;
        /** A service-level refusal, already worded for the reader. */
        message?: string;
    } | null>(null);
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
    // Cancels the poll loop watching a download. A download the user has navigated
    // away from must stop being reported, but the server-side hunt is deliberately
    // left running: the clip lands anyway and the word is playable next time.
    const acquireAbortRef = useRef<AbortController | null>(null);
    useEffect(() => () => acquireAbortRef.current?.abort(), []);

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
            if (animState === 'idle' || animState === 'generating' ||
                animState === 'downloading' || animState === 'notfound') {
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

    /**
     * Go and get a word this machine does not have, then play it.
     *
     * Reached from a play that found nothing, and from clicking a word the
     * vocabulary does not list at all. The second case is the one worth naming:
     * `unavailable` used to be a wall — "not in the sign vocabulary, so there is
     * no clip to download" — but the vocabulary is a 2001-word index of one site,
     * not a list of the signs that exist. The acquirer searches by word across
     * every source it knows plus a video search, so a word missing from the index
     * is a word to look for, not a word to refuse.
     *
     * `reqId` is the caller's, so this whole sequence is discarded the moment the
     * user picks something else — including the replay at the end of it.
     */
    const downloadWord = async (entry: DictEntry, reqId: number) => {
        // The English gloss, because that is what the sites are indexed by. An
        // entry with an Arabic word and no English one has nothing to search for.
        const gloss = (entry.english || '').trim().toLowerCase();
        if (!gloss) {
            setPending(null);
            setFailure({ tier: entry.tier, reason: 'no-gloss' });
            setAnimState('notfound');
            return;
        }

        acquireAbortRef.current?.abort();
        const ac = new AbortController();
        acquireAbortRef.current = ac;

        setPending(null);
        setAnimState('downloading');
        resetAcquireClock(gloss);
        setDownload({
            word: gloss, state: 'queued', tried: [], source: null, pending: 0,
            stage: 'Waiting its turn', seconds: 0,
        });

        const read = (snap: AcquireResponse) => {
            setDownload({
                word: gloss,
                state: snap.state,
                tried: triedHosts(snap.job),
                source: snap.job?.source ?? null,
                pending: snap.pending ?? 0,
                stage: acquireStageLabel(snap.job),
                seconds: acquireElapsedSeconds(snap.job),
            });
        };

        let started: AcquireResponse;
        try {
            started = await startAcquire(gloss, { signal: ac.signal });
        } catch (err: any) {
            if (ac.signal.aborted || reqId !== reqIdRef.current) return;
            setFailure({
                tier: entry.tier,
                message: 'Could not reach the sign service to start the download.',
            });
            setAnimState('notfound');
            return;
        }
        if (ac.signal.aborted || reqId !== reqIdRef.current) return;
        if (started.status !== 'ok') {
            // The service being down, or too many downloads at once, are states
            // that pass — worth wording differently from "this word does not
            // exist", which is what one shared failure message made them look like.
            setFailure({ tier: entry.tier, message: started.message });
            setAnimState('notfound');
            return;
        }
        read(started);

        const deadline = Date.now() + ACQUIRE_TIMEOUT_MS;
        while (Date.now() < deadline) {
            await new Promise(r => setTimeout(r, POLL_MS));
            if (ac.signal.aborted || reqId !== reqIdRef.current) return;

            let snap: AcquireResponse;
            try {
                snap = await pollAcquire(gloss, { signal: ac.signal });
            } catch {
                // One dropped poll is not a failed download. The queue is still
                // working; the next poll picks the story back up.
                continue;
            }
            if (ac.signal.aborted || reqId !== reqIdRef.current) return;
            read(snap);

            // Either signal is enough. `done` is the queue's word; `ready` is the
            // server having flipped the tier after the clip landed, which is what
            // a page that started polling after a restart would see instead.
            if (snap.state === 'done' || snap.tier === 'ready') {
                // No second download from here, whatever happens: the clip is on
                // disk, so a failure now is a rendering problem and asking for the
                // same file again would loop.
                animateWord(entry, false);
                return;
            }
            if (snap.state === 'failed') {
                setFailure({
                    tier: entry.tier,
                    tried: triedHosts(snap.job),
                    reason: snap.job?.reason ?? 'no-source',
                });
                setAnimState('notfound');
                return;
            }
        }

        setFailure({ tier: entry.tier, reason: 'still-working' });
        setAnimState('notfound');
    };

    /**
     * A play that produced nothing: download the word, or explain why not.
     *
     * `allowDownload` is false on the replay that follows a successful download,
     * which is the whole loop guard — see downloadWord.
     */
    const failOrDownload = (entry: DictEntry, reqId: number, allowDownload: boolean) => {
        setPending(null);
        if (allowDownload) {
            void downloadWord(entry, reqId);
            return;
        }
        setFailure({ tier: entry.tier, reason: 'error' });
        setAnimState('notfound');
    };

    const animateWord = async (entry: DictEntry, allowDownload = true) => {
        const query = (entry.word || entry.english || '').trim();
        if (!query) return;

        const reqId = ++reqIdRef.current;
        setAnimState('generating');
        setPending(entry);
        setFailure(null);
        setDownload(null);
        setIsPlaying(false);
        setAnimBoundaries([]);
        setAnimFrame(0);
        loopTokenRef.current++;          // stop whatever is drawing right now
        // A poll loop still watching an earlier word would keep writing its own
        // state into this one's scrim. Harmless on the reqId check alone, but this
        // also drops the request that is on the wire.
        acquireAbortRef.current?.abort();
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
            failOrDownload(entry, reqId, allowDownload);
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
            // The server answered, and there was nothing to play: the word came
            // back as a caption-only skip. For a word with no local clip that is
            // the normal miss, and the download is the answer to it. For a `ready`
            // word it means the clip it holds could not be built into a sign —
            // usually one it shares with several other words, i.e. a lesson video
            // rather than the sign — and the acquirer is asked with `force` for
            // exactly that case, so the same path is right.
            failOrDownload(entry, reqId, allowDownload);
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
        // The integer frame the playhead has reached; the draw position is this
        // plus the pacer's sub-frame phase. Landmark clips are read at that
        // fractional position and blended, which lifts playback to the display's
        // refresh rate without adding a frame to the payload.
        let shown = fromFrame;
        const sample = state.frames ? createLandmarkSampler(state.frames) : null;

        const loop = (now: number) => {
            const st = playStateRef.current;
            if (!st || !st.playing || myToken !== loopTokenRef.current) return;
            requestAnimationFrame(loop);

            const steps = pacer.tick(now, (window as any).dictionarySpeed || 1.0);
            if (steps > 0) shown = frameIdx;

            const cw = canvas.width;
            const ch = canvas.height;

            // Draw, then advance. Incrementing first left the canvas showing a
            // frame past the end of the clip for one tick.
            if (state.sprite) {
                if (steps === 0) return;
                const box = fitBox(cw, Math.max(ch - SKELETON_INSET, 1), state.frameWidth, state.frameHeight);
                ctx.clearRect(0, 0, cw, ch);
                ctx.drawImage(
                    state.sprite,
                    (frameIdx % state.spriteCols) * state.frameWidth,
                    Math.floor(frameIdx / state.spriteCols) * state.frameHeight,
                    state.frameWidth, state.frameHeight,
                    box.x, box.y, box.w, box.h,
                );
            } else if (sample) {
                const lm = sample(shown + pacer.phase());
                if (lm) {
                    drawStage(ctx, cw, ch);
                    drawSkeleton(ctx, cw, ch, lm, {
                        trails,
                        bottomInset: SKELETON_INSET,
                        zoom: SKELETON_ZOOM,
                        // Several draws share one recorded frame; only the first
                        // of them extends the wrist trail, so the streak keeps
                        // its duration at any refresh rate.
                        advanceTrail: steps > 0,
                    });
                }
            } else if (state.images && state.images[frameIdx]?.complete) {
                if (steps === 0) return;
                const img = state.images[frameIdx];
                if (img.naturalWidth) {
                    const box = fitBox(cw, Math.max(ch - SKELETON_INSET, 1), img.naturalWidth, img.naturalHeight);
                    ctx.clearRect(0, 0, cw, ch);
                    ctx.drawImage(img, box.x, box.y, box.w, box.h);
                }
            }

            if (steps === 0) return;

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
        // Picking a word is the point of opening the list, and the animation plays
        // on the stage behind it — leaving the slide-over up would hide the answer.
        setListOpen(false);
        loopTokenRef.current++;
        if (playStateRef.current) playStateRef.current.playing = false;
        playStateRef.current = null;
        setAnimState('idle');
        setFailure(null);
        setDownload(null);
        setIsPlaying(false);
        // Stop reporting the previous word's download. The hunt itself is left
        // running server-side; only this page's interest in it ends here.
        acquireAbortRef.current?.abort();
        // `unavailable` means this entry's gloss is not in the exported vocabulary,
        // which is an index of one site's 2001 words — not a list of the signs that
        // exist. Asking the translator for it would only confirm what the tier
        // already says, so the download starts straight away and searches every
        // source by word. The wall this replaces read "not in the sign vocabulary,
        // so there is no clip to download".
        if (entry.tier === 'unavailable') {
            const reqId = ++reqIdRef.current;   // discard anything still in flight
            setPending(null);
            void downloadWord(entry, reqId);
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

    /**
     * What a row should say while its word is being worked on, or null.
     *
     * Two different waits, and the second is the long one: `pending` is the local
     * lookup, over in about a second, while `download` is a walk across video
     * sites. The row used to say "Fetching" during the lookup — which never
     * fetched anything — and then went quiet for the minute that actually mattered.
     */
    const busyLabel = (e: DictEntry): string | null => {
        if (pending && pending.word === e.word && pending.english === e.english) {
            return e.tier === 'ready' ? 'Loading' : 'Checking';
        }
        if (animState === 'downloading' && download &&
            download.word === (e.english || '').trim().toLowerCase()) {
            return download.state === 'queued' ? 'Queued' : 'Downloading';
        }
        return null;
    };

    // The segmented control carries names only. Four labels with a number attached
    // to each one overflow a 320px column, and the numbers read better as one
    // summary of what the vocabulary can do than as decoration on a filter.
    const filterOptions: { value: typeof tierFilter; label: ReactNode }[] = [
        { value: 'all', label: 'All' },
        { value: 'ready', label: 'Instant' },
        { value: 'fetch', label: 'Downloads' },
        // "No sign" is hidden when nothing falls in it, which is now the normal case.
        ...(counts.unavailable ? [{ value: 'unavailable' as const, label: 'No sign' }] : []),
    ];

    // Server counts, not row counts: how many words can actually be signed, rather
    // than how many lines the dictionary file happens to have.
    const tierSummary = [
        counts.ready ? `${counts.ready.toLocaleString('en-US')} instant` : '',
        counts.fetch ? `${counts.fetch.toLocaleString('en-US')} download on first play` : '',
        counts.unavailable ? `${counts.unavailable.toLocaleString('en-US')} with no sign yet` : '',
    ].filter(Boolean).join(' · ');

    /* The list, mounted in the left column above `lg` and inside the slide-over
       below it — one source of markup for both, so a fix to a row cannot land in
       only one of them. The search field is deliberately not in here: there is one
       of it, in the toolbar, so its `id` stays unique however often this mounts.

       `head` is the column's title, and it is a parameter because the two hosts
       differ on exactly this: `Drawer` already draws a titled bar, so passing one
       there would title the same list twice. Above `lg` there is no such bar, and
       the answer is not to add a second one — see the band below. */
    const listPanel = (head?: ReactNode) => (
        <>
            {/* One band, and that is the fix for "an empty lil area above the All /
                Instant / Downloads".

                It used to be two. The card had a `<header>` of its own — `px-4 py-3`
                with a bottom rule — and then this band opened with `py-2`, and the
                segmented group adds `p-1` inside that. So between the title's
                baseline and the first pill there were twelve pixels of bare card, a
                hairline, and twelve more, none of which belonged to anything. The
                gap was not a missing element; it was two heads stacked, each
                correctly padded for being the only one.

                Now the title, the count and the filter are one object with one rule
                under it, and the whole of it is what sticks — so the thing that
                stays put while four hundred rows go past is the panel's head rather
                than a detached strip of controls.

                The negative margins are still doing the same job: both hosts are
                `bg-card` and pad by 8px, so `-mx-2 -mt-2` lets the band reach the
                edges of the scrollport in either one. */}
            <div className="sticky top-0 z-10 -mx-2 -mt-2 px-2 pt-2 pb-2 bg-card border-b border-line">
                {head}

                {/* Availability filter. Scrolls sideways rather than wrapping: a
                    fourth segment appears only when some word has no sign at all. */}
                <div className="flex -mx-1 px-1 overflow-x-auto">
                    <Segmented
                        label="Filter by availability"
                        value={tierFilter}
                        onChange={setTierFilter}
                        options={filterOptions}
                    />
                </div>

                {/* Under the pills rather than beside the title, in both hosts: it is
                    the number the filter directly above it changes, and a count that
                    moves when you press something two pixels away from it is the one
                    piece of feedback this control has. */}
                <p className="mt-2 text-micro text-ink-3 nums" aria-live="polite">
                    {loading
                        ? 'Loading the dictionary…'
                        : `${filteredData.length.toLocaleString('en-US')} of ${entries.length.toLocaleString('en-US')} words`}
                </p>
                {/* ink-3, not ink-faint: this line states what the vocabulary can
                    actually do, and `--ink-faint` is 2.5:1 on a card — decorative
                    only, by its own definition in index.css. */}
                {tierSummary && <p className="text-micro text-ink-3 nums">{tierSummary}</p>}
            </div>

            {loading ? (
                    <p className="p-4 text-center text-body-sm text-ink-3">Loading dictionary…</p>
                ) : visible.length > 0 ? (
                    <>
                        {/* `data-reveal-watch`: the rows arrive from a fetch and grow
                            again on "load more", and they scroll inside the panel
                            rather than inside the document. Both are things the route
                            reveal's one-shot walk cannot see — see `lib/routeReveal`,
                            which observes this list against its own scrollport. */}
                        <ul data-reveal-watch className="space-y-0.5">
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

                                        {busyLabel(entry) ? (
                                            <span className="inline-flex items-center gap-1 shrink-0 rounded-full border px-2 py-0.5 text-micro font-semibold whitespace-nowrap bg-sky-500/10 text-sky-700 border-sky-600/25 dark:text-sky-300 dark:border-sky-400/25">
                                                <ProgressActivity size={11} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                                                {busyLabel(entry)}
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
                            /* Not the swept pill. This is the last row of the list, and
                               it belongs to the list: same width, same corner radius,
                               same left edge as the rows above it. A pill here would
                               read as a separate control that happens to sit nearby,
                               and it would compete with the accent fill on the
                               selected word two rows up. */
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
                    /* The empty state used to be one sentence and no way out — it
                       named the search that failed and left you to clear the field
                       yourself, with the tier filter that may actually be what hid
                       the word still set. The recovery is now the action, and it
                       resets both: `tierFilter` is included because "no words match"
                       is often "no *downloadable* words match". */
                    <div className="flex flex-col items-center gap-3 p-6 text-center">
                        <p className="text-body-sm text-ink-3">
                            No words match “{searchTrimmed}”.
                        </p>
                        <Button
                            variant="sweep"
                            /* Default `md`, not `sm`: `sm` is 36px tall, under the
                               44px minimum, and this is the only way out of a dead
                               end on a page people reach on a phone. (The seed
                               position is no longer a reason — `--sweep-seed` is
                               half the padding of whichever size is used, so the
                               dot clears the first letter at all three.) */
                            onClick={() => {
                                setSearchQuery('');
                                setTierFilter('all');
                            }}
                        >
                            Show every word
                        </Button>
                    </div>
                )}
        </>
    );

    return (
        <PageShell
            fullHeight
            footer={false}
            contained={false}
            className="flex flex-col gap-3 px-3 sm:px-6 lg:px-8 pt-2 pb-3 sm:pb-5"
        >
            <h1 className="sr-only">Sign dictionary</h1>

            {/* ── Toolbar ──
                One search field at every width, and below `lg` the button that says
                where its matches went. The count sits on that button rather than in
                a sentence somewhere else, because it is the thing that tells you
                typing did something. */}
            <div className="shrink-0 flex items-center gap-2">
                <label htmlFor="dict-search" className="sr-only">Search the dictionary</label>
                <div className="relative flex-1 max-w-md">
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
                        className="w-full rounded-full bg-card border border-line shadow-sm pl-10 pr-4 min-h-11 text-base text-ink placeholder:text-ink-3 hover:border-line-strong focus:outline-none focus:border-accent/60 transition-colors duration-200"
                        placeholder="Search Arabic or English…"
                        dir="auto"
                    />
                </div>

                {/* `subtle`, matching the two other drawer-openers on the site: it
                    sits beside a search field, and a control that floods next to the
                    thing you are actually meant to type in points at the wrong one. */}
                <Button
                    variant="subtle"
                    onClick={() => setListOpen(true)}
                    aria-haspopup="dialog"
                    aria-expanded={listOpen}
                    className="lg:hidden shrink-0"
                >
                    <MenuBook size={16} aria-hidden="true" />
                    <span className="hidden sm:inline">{searchTrimmed ? 'Matches' : 'Words'}</span>
                    <span className="nums text-ink-3">{filteredData.length.toLocaleString('en-US')}</span>
                </Button>
            </div>

            {/* Outside the list panel, which is hidden below `lg` — a dictionary
                that could not load is exactly when a phone needs to be told. */}
            {loadError && (
                <div
                    role="status"
                    className="shrink-0 flex items-start gap-2 rounded-xl border border-warn/30 bg-warn/10 px-3 py-2.5 text-body-sm text-warn"
                >
                    <Warning size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                    <span>{loadError}</span>
                </div>
            )}

            <div className="flex-1 min-h-0 flex gap-3 lg:gap-4">
                {/* ── Word list, above `lg` ── */}
                <aside
                    aria-labelledby="wordlist-h"
                    className="hidden lg:flex flex-col shrink-0 w-80 xl:w-96 rounded-3xl bg-card border border-line shadow-panel overflow-hidden"
                >
                    {/* Watched as well as the `<ul>` inside it, because the `<ul>` does
                        not exist yet while the vocabulary loads — this is the element
                        that survives the swap, so it is the one the route reveal can
                        find. It hands the list down when the list appears.

                        The card's title goes *into* the list's sticky band rather than
                        into a header of its own here — see the note on that band for
                        why the two heads had to become one. Which is also why this
                        element is now the aside's only child: nothing sits between the
                        rounded corner and the scrollport. */}
                    <div data-reveal-watch className="flex-1 min-h-0 overflow-y-auto p-2">
                        {listPanel(
                            <h2
                                id="wordlist-h"
                                className="mb-2 text-nav-lg font-semibold tracking-tight text-ink"
                            >
                                {searchTrimmed ? 'Matches' : 'Words'}
                            </h2>,
                        )}
                    </div>
                </aside>

                {/* ── Stage ──
                    Dark on purpose, and taking its colour from the renderer: the
                    sprite-sheet path draws frames Python rendered against STAGE_BG,
                    so a light canvas would make the two paths look unrelated.

                    Everything the player does happens inside this frame now — the
                    transport, the word, the status — so the figure keeps all the
                    width and height that is left over instead of handing a fixed
                    slice of it to a control bar underneath. */}
                <div
                    ref={stageRef}
                    className="relative flex-1 min-h-0 min-w-0 rounded-3xl border border-line shadow-panel overflow-hidden"
                    style={{ backgroundColor: STAGE_BG }}
                >
                    <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

                    {/* pb-24 on both scrims clears the floating transport, so their
                        copy stays centred in the space that is actually free rather
                        than sitting behind the controls. */}
                    {animState === 'generating' && (
                        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/45 backdrop-blur-sm px-8 pb-24 text-center">
                            <ProgressActivity size={32} aria-hidden="true" className="animate-spin motion-reduce:animate-none text-white/80" />
                            {pending && pending.tier !== 'ready' ? (
                                <>
                                    {/* Not "downloading" — this step never downloads
                                        anything. It asks whether the clip is already
                                        on the machine; the download is the next
                                        scrim, and it only starts if this comes back
                                        empty. The old copy here named the word's
                                        listed source host as though it had been
                                        contacted. */}
                                    <p className="text-body-sm font-semibold text-white">
                                        Looking for this sign…
                                    </p>
                                    <p className="text-micro text-white/70 max-w-xs">
                                        If it is not on this machine yet, the download starts next.
                                    </p>
                                </>
                            ) : (
                                <p className="text-body-sm font-semibold text-white">Building the animation…</p>
                            )}
                        </div>
                    )}

                    {animState === 'downloading' && (
                        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/45 backdrop-blur-sm px-8 pb-24 text-center">
                            <ProgressActivity size={32} aria-hidden="true" className="animate-spin motion-reduce:animate-none text-white/80" />
                            {/* The stage, not a fixed sentence. The queue reports which
                                step it is on and the page says it, so the reader can see
                                the work move: asking several sites, pulling the winner,
                                then reading the hands out of it. The seconds beside it
                                are the honest part — a counter that keeps going reads as
                                progress where a still spinner reads as a hang. */}
                            <p className="text-body-sm font-semibold text-white">
                                {download?.state === 'queued'
                                    ? 'Queued for download…'
                                    : `${download?.stage ?? 'Downloading this sign'}…`}
                                {download && download.seconds >= 3 ? (
                                    <span className="ms-1 font-normal text-white/60 tabular-nums" dir="ltr">
                                        {download.seconds}s
                                    </span>
                                ) : null}
                            </p>
                            {/* Hosts that were actually opened, newest last. This is
                                the whole reason the server keeps a per-word job
                                record, so the page never again names a site nothing
                                asked. */}
                            {download && download.tried.length > 0 ? (
                                <p className="text-micro text-white/70 max-w-xs" dir="ltr">
                                    Asked {download.tried.join(', ')}
                                    {download.tried.length > 1 ? ' — still looking.' : '…'}
                                </p>
                            ) : (
                                <p className="text-micro text-white/70 max-w-xs">
                                    {download && download.pending > 1
                                        ? `${download.pending} words ahead of this one. `
                                        : ''}
                                    Usually {FETCH_HINT}, longer if none of the first few sites
                                    have it. It is cached afterwards and plays instantly.
                                </p>
                            )}
                        </div>
                    )}

                    {animState === 'notfound' && (
                        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/55 backdrop-blur-sm px-8 pb-24 text-center">
                            {failure?.reason === 'no-gloss' ? (
                                <>
                                    <Info size={30} aria-hidden="true" className="text-amber-300" />
                                    <p className="text-body-sm font-semibold text-white">
                                        No English word for this entry.
                                    </p>
                                    <p className="text-micro text-white/70 max-w-xs">
                                        The sign sites are indexed in English, so there is nothing
                                        to search for yet.
                                    </p>
                                </>
                            ) : failure?.reason === 'still-working' ? (
                                <>
                                    <Sync size={30} aria-hidden="true" className="text-sky-300" />
                                    <p className="text-body-sm font-semibold text-white">
                                        Still downloading in the background.
                                    </p>
                                    <p className="text-micro text-white/70 max-w-xs">
                                        This one is taking longer than usual, but the search has not
                                        stopped. Press replay in a moment.
                                    </p>
                                </>
                            ) : (
                                <>
                                    <CloudOff size={30} aria-hidden="true" className="text-amber-300" />
                                    <p className="text-body-sm font-semibold text-white">
                                        {failure?.reason === 'no-source'
                                            ? 'No sign found for this word.'
                                            : 'Could not download this sign right now.'}
                                    </p>
                                    <p className="text-micro text-white/70 max-w-xs" dir="auto">
                                        {/* In order of how much it tells the reader: a
                                            service-level message, then the hosts that
                                            were actually asked, then a plain
                                            statement. Never a host from the word's
                                            static source label — that is the sentence
                                            "signstock did not answer" about a request
                                            that was never made. */}
                                        {failure?.message
                                            ? failure.message
                                            : failure?.tried && failure.tried.length > 0
                                                ? `${failure.tried.join(', ')} ${failure.tried.length > 1 ? 'do not' : 'does not'} have it.`
                                                : 'Every source was asked and none of them had it.'}{' '}
                                        Press replay to try again.
                                    </p>
                                </>
                            )}
                        </div>
                    )}

                    {/* Word overlay. Fixed light values, not page tokens: this sits on
                        the canvas, which is the same dark surface in both themes.

                        bottom-24 rather than bottom-5, so the word clears the floating
                        transport below it — and click-through, so a big block of text
                        cannot swallow a press meant for the stage. */}
                    <div className="absolute bottom-24 right-5 z-20 text-right max-w-[70%] pointer-events-none">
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
                                {/* Where the clip came from, once something has
                                    actually gone and got it. `entry.source` is the
                                    exported label — where a clip *could* come from —
                                    and it is wrong the moment a word is found
                                    somewhere else, which is most of them. */}
                                {download?.source
                                    ? ` · ${download.source}`
                                    : selectedEntry.source ? ` · ${selectedEntry.source}` : ''}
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
                    {/* ── Transport ──
                        On the stage rather than under it. A bar in the column below
                        took a fixed ~68px of height away from the figure at every
                        screen size; over the stage it takes none, and it sits beside
                        the thing it controls.

                        z-40 keeps it above the generating and not-found scrims — the
                        not-found copy says "press replay to try again", which is only
                        true while replay is still reachable. */}
                    <div className="absolute bottom-3 left-3 right-3 z-40 flex justify-center">
                        <div className="flex items-center justify-between gap-2 w-full max-w-3xl rounded-2xl bg-card border border-line shadow-lg p-2">
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={handlePlayPause}
                                    aria-label={isPlaying ? 'Pause' : 'Play'}
                                    className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-accent text-on-accent shadow-sm hover:bg-accent-hover hover:-translate-y-0.5 active:translate-y-0 transition-[transform,background-color,box-shadow] duration-200 motion-reduce:transform-none cursor-pointer"
                                >
                                    {isPlaying
                                        ? <Pause size={20} aria-hidden="true" />
                                        : <PlayArrow size={20} aria-hidden="true" />}
                                </button>

                                <IconButton label="Replay from the start" onClick={handleReplay}>
                                    <Replay size={18} aria-hidden="true" />
                                </IconButton>

                                <span aria-hidden="true" className="w-px h-6 bg-line mx-1" />

                                {/* The word is a label only above `sm`: at 375px this row
                                    has about 310px to fit four controls into. aria-label
                                    and aria-pressed carry it at every width.

                                    A toggle, so not the swept pill: the sweep spends its
                                    whole vocabulary on hover, leaving nothing to say
                                    "this is currently on". The accent tint is that
                                    state, and it has to be the resting appearance. */}
                                <button
                                    type="button"
                                    onClick={() => setIsLooping(!isLooping)}
                                    aria-pressed={isLooping}
                                    aria-label="Loop"
                                    className={`inline-flex items-center justify-center gap-2 rounded-full px-3.5 min-h-11 text-body-sm font-medium transition-colors duration-200 cursor-pointer ${
                                        isLooping
                                            ? 'bg-accent/10 text-accent'
                                            : 'text-ink-2 hover:bg-surface hover:text-ink'
                                    }`}
                                >
                                    <Sync size={16} aria-hidden="true" />
                                    <span className="hidden sm:inline">Loop</span>
                                </button>
                            </div>

                            <div className="flex items-center gap-2">
                                <label htmlFor="speed" className="sr-only">Playback speed</label>
                                {/* The option values are what `String(speed)` produces,
                                    not what reads nicely: "1.0" never matched a state of
                                    1, so the control rendered blank until it was
                                    touched. The sr-only label carries the meaning the
                                    shortened labels drop. */}
                                <select
                                    id="speed"
                                    value={speed}
                                    onChange={(e) => {
                                        setSpeed(parseFloat(e.target.value));
                                        (window as any).dictionarySpeed = parseFloat(e.target.value);
                                    }}
                                    className="rounded-full bg-surface border border-line px-3 sm:px-3.5 min-h-11 text-body-sm font-medium text-ink hover:border-line-strong focus:outline-none focus:border-accent/60 transition-colors duration-200 cursor-pointer"
                                >
                                    <option value="1">1×</option>
                                    <option value="0.75">0.75×</option>
                                    <option value="0.5">0.5×</option>
                                </select>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* ── Word list, below `lg` ── */}
            <Drawer
                open={listOpen}
                onClose={() => setListOpen(false)}
                title="Browse the dictionary"
            >
                {listPanel()}
            </Drawer>
        </PageShell>
    );
}
