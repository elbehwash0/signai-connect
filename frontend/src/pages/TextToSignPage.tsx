import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import PageShell from '../components/ui/PageShell';
import AuroraBackground from '../components/ui/AuroraBackground';
import Button, { IconButton } from '../components/ui/Button';
import Drawer from '../components/ui/Drawer';
import {
    drawSkeleton, drawStage, fitBox, idlePose, labelAtFrame,
    createPacer, STAGE_BG,
    type LandmarkSet, type WordBoundary, type WordMapping,
} from '../lib/skeleton';
import { buildDrawer, type FrameDrawer } from '../lib/signPlayback';
import { requestSign, fetchAvailableWords, type SignResponse } from '../lib/signApi';
import {
    Backspace, ChatBubbleOutline, Close, Delete, HistoryIcon, Mic, Send, Warning,
} from '../components/ui/icons';
import TranslationModes from '../components/ui/TranslationModes';

// ─── Types ─────────────────────────────────────────────────────────────────────
interface Conversation { id: string; text: string; timestamp: string; }

/** What the sign service is doing, so the stage can say so instead of guessing. */
type EngineState = 'checking' | 'ready' | 'down';

// Skeleton topology and drawSkeleton now live in ../lib/skeleton so this page and
// the dictionary render identically.

// ─── Idle resting pose ────────────────────────────────────────────────────────
// Built as landmarks and drawn by the shared renderer, so the figure at rest is
// the same mannequin that performs the signs. This page used to hand-draw its own
// stick figure from fractions of the canvas height — with different proportions
// from the other page and from the avatar — which is why the canvas visibly
// changed style the moment playback started.
// Device px reserved at the bottom of the skeleton canvas so the figure's feet
// clear the floating composer + caption band. With the suggestion chips removed
// the band is just the composer (bottom-3 + ~72px) plus the hint line, so the
// reserve is smaller than before — which also lets the figure sit a little larger.
const SKELETON_INSET = 104;

// Letterbox scale multiplier. `idlePose` leaves ~15% of the virtual stage empty
// above the crown, so 1.14 grows the figure into that dead band and no further —
// nothing of the body leaves the canvas and nothing of it goes under the composer.
const SKELETON_ZOOM = 1.14;

function drawIdlePose(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    drawStage(ctx, w, h);
    drawSkeleton(ctx, w, h, idlePose(t), {
        time: t / 1000,
        bottomInset: SKELETON_INSET,
        zoom: SKELETON_ZOOM,
    });
}

// ─── Playback ──────────────────────────────────────────────────────────────────
// `buildDrawer` and `FrameDrawer` live in ../lib/signPlayback so the lesson
// player understands the same three payload shapes this page does.

/** Input words with no sign behind them, for the "not signed" notice. */

/** Input words with no sign behind them, for the "not signed" notice. */
function unsignedWords(mappings: WordMapping[]) {
    return mappings.filter(m => !m.english && m.status !== 'stop')
        .concat(mappings.filter(m => m.status === 'no_animation'));
}

// ─── Component ─────────────────────────────────────────────────────────────────
export default function TextToSignPage() {
    const myId = localStorage.getItem('user_id') || '';
    const recognitionRef = useRef<any>(null);

    /* ?q= prefills the box, so another page can hand a sentence over — the
       dashboard's composer and its history rows both do. Read once, at mount:
       it seeds the field and then the field is the user's, so a later edit is
       never overwritten by a stale URL. Deliberately prefill only, not
       auto-translate — at mount the sign service has not been reached yet, and
       firing a request into an engine still reporting `checking` would fail for
       a reason that has nothing to do with the sentence. */
    const [searchParams] = useSearchParams();

    // Input & animation
    const [inputText,   setInputText]   = useState(() => (searchParams.get('q') || '').slice(0, 500));
    const [isListening, setIsListening] = useState(false);

    // Skeleton animation
    const [animState,    setAnimState]    = useState<'idle' | 'generating' | 'animating' | 'notfound'>('idle');
    const [animWord,     setAnimWord]     = useState('');
    const [animFrame,    setAnimFrame]    = useState(0);
    const [animArabicWords, setAnimArabicWords] = useState<string[]>([]);
    const [animEnglishWords, setAnimEnglishWords] = useState<string[]>([]);
    const [animTotal,    setAnimTotal]    = useState(0);
    // The frame->word map the server sends. The caption used to be guessed by
    // dividing the elapsed frames by the word count, which only lines up if every
    // sign is the same length. None of them are.
    const [animBoundaries, setAnimBoundaries] = useState<WordBoundary[]>([]);
    // What happened to each word the user typed, including the ones with no sign.
    const [animMappings, setAnimMappings] = useState<WordMapping[]>([]);
    const framePlayRef = useRef<{ images?: HTMLImageElement[]; frames?: LandmarkSet[]; fps: number; playing: boolean } | null>(null);
    const [availWords,  setAvailWords]  = useState<string[]>([]);
    const [statusMsg,   setStatusMsg]   = useState('');
    const [engine, setEngine] = useState<EngineState>('checking');

    // History
    const convsKey = myId ? `signai_text_convs_user_${myId}` : 'signai_text_convs';
    const [conversations, setConversations] = useState<Conversation[]>(() => {
        try { return JSON.parse(localStorage.getItem(convsKey) || '[]'); } catch { return []; }
    });
    // The history is a slide-over at every width rather than a permanent column.
    // A 288px sidebar next to the stage is the widest thing on the page competing
    // with the thing the page exists to show, and it used to be written twice —
    // once as a column above lg, once as a disclosure below it.
    const [historyOpen, setHistoryOpen] = useState(false);

    // Refs
    const canvasRef  = useRef<HTMLCanvasElement>(null);
    const stageRef   = useRef<HTMLDivElement>(null);
    const idleTimer    = useRef<ReturnType<typeof setTimeout> | null>(null);
    const tRef         = useRef(0); // time for idle animation

    // ── Dynamically resize canvas to fill container while maintaining aspect ratio ──
    useEffect(() => {
        const stage = stageRef.current;
        const canvas = canvasRef.current;
        if (!stage || !canvas) return;

        const resizeCanvas = () => {
            const containerW = stage.clientWidth;
            const containerH = stage.clientHeight;
            if (containerW <= 0 || containerH <= 0) return;

            // The canvas internal resolution matches the container exactly
            // so it fills 100% without stretching
            canvas.width = containerW;
            canvas.height = containerH;
        };

        resizeCanvas();
        const observer = new ResizeObserver(resizeCanvas);
        observer.observe(stage);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        localStorage.setItem(convsKey, JSON.stringify(conversations));
    }, [conversations, convsKey]);

    // ── Idle pose animation loop ───────────────────────────────────────────────
    useEffect(() => {
        let raf: number;
        const loop = () => {
            tRef.current = Date.now();
            if (animState === 'idle') {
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

    // ── Fetch available words on mount ──────────────────────────────────────────
    // tier=ready only: these are the suggestion chips, so every one of them must
    // play immediately. The download tier belongs in the dictionary, badged.
    //
    // This request doubles as the engine health check. The stage used to show a
    // hardcoded "AI Engine Connected" pill that said connected whether or not
    // anything was listening on 3001.
    useEffect(() => {
        const ac = new AbortController();
        fetchAvailableWords({ readyOnly: true, signal: ac.signal })
            .then(data => {
                if (data.status === 'ok') {
                    setAvailWords(data.words);
                    setEngine('ready');
                } else {
                    setEngine('down');
                    if (data.message) setStatusMsg(data.message);
                }
            })
            .catch(err => {
                if (err.name === 'AbortError') return;
                setEngine('down');
                console.error('Failed to fetch available words', err);
            });

        return () => {
            ac.abort();
            if (recognitionRef.current) recognitionRef.current.stop();
        };
    }, []);

    // ── Send sentence to API ───────────────────────────────────────────────────
    const animateText = async (text: string) => {
        const sentence = text.trim();
        if (!sentence) return;

        // Save to history.
        //
        // Replaying an entry goes through here too, so appending unconditionally
        // meant every click on a history item added a second copy of that item —
        // the list filled with duplicates of whatever you replayed most. Move the
        // existing entry to the top instead, and cap the list so localStorage does
        // not grow without bound.
        const newConv: Conversation = {
            id: Date.now().toString(),
            text: sentence,
            timestamp: new Date().toISOString(),
        };
        setConversations(prev => [newConv, ...prev.filter(c => c.text !== sentence)].slice(0, 50));
        setHistoryOpen(false);

        // Stop whatever is still playing. Two live loops both call setAnimFrame, so
        // the caption flips between the old sentence and the new one.
        if (framePlayRef.current) framePlayRef.current.playing = false;
        framePlayRef.current = null;

        setAnimState('generating');
        setAnimWord(sentence);
        setAnimArabicWords([]);
        setAnimEnglishWords([]);
        setAnimBoundaries([]);
        setAnimMappings([]);
        setAnimFrame(0);
        setAnimTotal(0);

        let data: SignResponse;
        try {
            // Landmarks mode: the server sends joint positions and the canvas draws
            // them. Sprite mode makes Python render 800x600 OpenCV frames and pack
            // them into a JPEG grid first — the same picture, several times slower.
            data = await requestSign(sentence, { mode: 'landmarks' });
        } catch (err: any) {
            const payload: SignResponse | undefined = err?.payload;
            if (payload) {
                // The service answered; it just had nothing to sign. Keep the
                // mappings so the UI can name the words it could not resolve
                // instead of showing a bare failure.
                setAnimMappings(payload.word_mappings || []);
                setAnimState('notfound');
                setTimeout(() => setAnimState('idle'), 3000);
            } else {
                console.error(err);
                setEngine('down');
                setStatusMsg('Could not reach the animation service on port 3001.');
                setAnimState('idle');
            }
            return;
        }

        setAnimMappings(data.word_mappings || []);
        setAnimArabicWords(data.arabic_words || []);
        setAnimEnglishWords(data.words || []);
        setAnimBoundaries(data.word_boundaries || []);

        const drawer = await buildDrawer(data, SKELETON_INSET, SKELETON_ZOOM);
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!drawer || !canvas || !ctx) {
            setAnimState('notfound');
            setTimeout(() => setAnimState('idle'), 2500);
            return;
        }

        // Both counts agree now; if they ever drift again the shorter one is the
        // safe bound — overrunning it is exactly what drew the blank tail frame.
        const totalFrames = data.frames
            ? Math.min(data.frames.length, data.totalFrames || data.frames.length)
            : data.totalFrames;
        setAnimTotal(totalFrames);

        const fps = data.fps || 30;
        const playState = { fps, playing: true, frames: data.frames };
        framePlayRef.current = playState;
        setAnimState('animating');

        let frameIdx = 0;
        const pacer = createPacer(fps);

        const playLoop = (now: number) => {
            if (!playState.playing) return;
            requestAnimationFrame(playLoop);

            const steps = pacer.tick(now);
            if (steps === 0) return;

            // Draw, then advance. The old loops incremented first and ran one
            // tick past the last frame, leaving the stage on a stale or empty
            // frame at the end of every sentence.
            drawer(ctx, canvas.width, canvas.height, frameIdx);
            setAnimFrame(frameIdx);

            frameIdx += steps;
            if (frameIdx >= totalFrames) {
                playState.playing = false;
                framePlayRef.current = null;
                // Hold the closing pose for a beat instead of cutting to idle.
                idleTimer.current = setTimeout(() => setAnimState('idle'), 800);
            }
        };
        requestAnimationFrame(playLoop);
    };

    // A pending hold-the-pose timer must not fire into an unmounted component.
    useEffect(() => () => {
        if (idleTimer.current) clearTimeout(idleTimer.current);
    }, []);

    const handleSend = () => {
        if (!inputText.trim()) return;
        animateText(inputText.trim());
    };

    // ── Voice input ────────────────────────────────────────────────────────────
    const startListening = () => {
        const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (!SR) {
            setStatusMsg('This browser has no speech recognition. Chrome or Edge can dictate; typing works everywhere.');
            return;
        }

        if (isListening) {
            recognitionRef.current?.stop();
            setIsListening(false);
            return;
        }

        const rec = new SR();
        rec.lang = 'ar-SA';
        rec.interimResults = false;
        rec.onstart  = () => setIsListening(true);
        rec.onend    = () => setIsListening(false);
        rec.onerror  = () => setIsListening(false);
        rec.onresult = (e: any) => {
            const t = e.results[0][0].transcript;
            if (t.trim()) {
                setInputText(t);
                animateText(t.trim());
            }
        };
        recognitionRef.current = rec;
        rec.start();
    };

    // History grouping
    const todayConvs = conversations.filter(c => new Date(c.timestamp).toDateString() === new Date().toDateString());
    const yDate = new Date(); yDate.setDate(yDate.getDate() - 1);
    const yesterdayConvs = conversations.filter(c => new Date(c.timestamp).toDateString() === yDate.toDateString());
    const olderConvs = conversations.filter(c => {
        const d = new Date(c.timestamp).toDateString();
        return d !== new Date().toDateString() && d !== yDate.toDateString();
    });

    const handleDeleteConversation = (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        setConversations(prev => prev.filter(c => c.id !== id));
    };

    const replay = (text: string) => {
        setInputText(text);
        animateText(text);
    };

    const historyList = (
        <HistoryList
            today={todayConvs}
            yesterday={yesterdayConvs}
            older={olderConvs}
            onPick={replay}
            onDelete={handleDeleteConversation}
        />
    );

    // ── Render ────────────────────────────────────────────────────────────────
    return (
        /* One column, not two. The page has exactly one subject — the figure doing
           the signing — so everything else is either a strip above it or floats on
           it, and the stage gets the full width at every size. */
        <PageShell
            fullHeight
            footer={false}
            contained={false}
            className="flex flex-col gap-3 px-3 sm:px-6 lg:px-8 pt-2 pb-3 sm:pb-5"
            background={<AuroraBackground />}
        >
            {/* ── Toolbar ──
                The direction switch has this row to itself. It used to sit under the
                header's link pill, which covered it. `/translation` is in neither
                header nav, so without this control there is no route to the camera. */}
            <div className="shrink-0 flex items-center justify-between gap-3">
                <h1 className="sr-only">Text to sign</h1>
                <TranslationModes />

                <button
                    type="button"
                    onClick={() => setHistoryOpen(true)}
                    aria-haspopup="dialog"
                    aria-expanded={historyOpen}
                    className="inline-flex items-center gap-2 shrink-0 rounded-full bg-surface border border-line px-4 min-h-11 text-body-sm font-medium text-ink-2 hover:text-ink hover:border-line-strong hover:-translate-y-0.5 active:translate-y-0 transition-[transform,border-color,color,box-shadow] duration-200 ease-soft motion-reduce:transform-none cursor-pointer"
                >
                    <HistoryIcon size={16} aria-hidden="true" />
                    <span className="hidden sm:inline">Your sentences</span>
                    {conversations.length > 0 && (
                        <span className="nums text-ink-3">{conversations.length}</span>
                    )}
                </button>
            </div>

            {statusMsg && (
                <div
                    role="status"
                    className="flex items-start gap-2.5 shrink-0 rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-body-sm text-warn"
                >
                    <Warning size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
                    <span className="flex-1">{statusMsg}</span>
                    <button
                        type="button"
                        onClick={() => setStatusMsg('')}
                        aria-label="Dismiss message"
                        className="shrink-0 -m-1 p-1 rounded-lg opacity-70 hover:opacity-100 transition-opacity duration-200 cursor-pointer"
                    >
                        <Close size={16} aria-hidden="true" />
                    </button>
                </div>
            )}

            {/* ── Skeleton stage ──
                Deliberately dark in a light page, and taking its colour from the
                renderer rather than restating it. The sprite-sheet playback path
                draws frames Python already rendered against STAGE_BG, so a light
                canvas would make the two paths look like two different products.
                A media viewport is the one surface that stays dark either way.

                Everything the page does now happens inside this frame: the status
                pill, the captions, the chips and the composer all float on it, so
                the figure keeps the whole width and height that is left over. */}
            <div
                ref={stageRef}
                className="relative flex-1 min-h-0 rounded-3xl border border-line shadow-panel overflow-hidden"
                style={{ backgroundColor: STAGE_BG }}
            >
                {/* Engine status — reflects the words request, not a hope. */}
                <div className="absolute top-3 left-3 z-10 flex items-center gap-2 rounded-full bg-black/45 backdrop-blur-sm px-3 py-1.5">
                    <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full ${
                            engine === 'ready' ? 'bg-emerald-400'
                                : engine === 'down' ? 'bg-amber-400'
                                : 'bg-white/40'
                        }`}
                    />
                    <span className="text-micro font-semibold uppercase tracking-wider text-white/85">
                        {engine === 'ready'
                            ? `Engine ready · ${availWords.length} instant signs`
                            : engine === 'down'
                            ? 'Engine unreachable'
                            : 'Checking engine…'}
                    </span>
                </div>

                <canvas
                    ref={canvasRef}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                />

                {/* Overlays. Fixed light values, not theme tokens: they sit on the
                    canvas, which is the same dark surface in both themes.

                    Everything anchored to the bottom clears the floating composer:
                    `bottom-24` is the composer's height plus its inset plus a gap,
                    so a caption is never half-hidden behind the input. */}
                {animState === 'generating' && (
                    <div className="absolute top-3 right-3 z-20 pointer-events-none">
                        <div className="flex items-center gap-2.5 rounded-full bg-black/55 backdrop-blur-sm px-4 py-2">
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-white/80 animate-bounce motion-reduce:animate-none" />
                            <p className="text-micro font-semibold uppercase tracking-wider text-white/85">
                                Building the animation…
                            </p>
                        </div>
                    </div>
                )}

                {animState === 'generating' && animWord && (
                    <div className="absolute bottom-24 right-5 z-20 text-right max-w-[70%] pointer-events-none">
                        <p className="text-2xl sm:text-3xl font-semibold text-white/50" dir="auto">{animWord}</p>
                    </div>
                )}

                {animState === 'animating' && animBoundaries.length > 0 && (
                    <div className="absolute bottom-24 right-5 z-20 text-right max-w-[70%] pointer-events-none">
                        {(() => {
                            // Read the caption straight off the frame->word map the
                            // server sent. The previous version divided the frame
                            // index by the word count, which assumes every sign
                            // lasts the same number of frames — they range from 30
                            // to 38, plus 6 transition frames per gap, so the
                            // caption drifted further out of step with every word.
                            const label = labelAtFrame(animBoundaries, animFrame);
                            if (!label) return null;
                            return (
                                <>
                                    <p
                                        dir="auto"
                                        className={`text-3xl sm:text-4xl font-semibold ${label.inTransition ? 'text-white/50' : 'text-white'}`}
                                    >
                                        {label.arabic || label.word}
                                    </p>
                                    <p className="mt-1 text-micro font-semibold uppercase tracking-wider text-white/60">
                                        {label.word}
                                        <span className="ml-2 nums text-white/45">
                                            {label.index + 1}/{animBoundaries.length}
                                        </span>
                                    </p>
                                    {/* Progress through the current sign. */}
                                    <div className="mt-2 h-[3px] w-28 ml-auto rounded-full bg-white/15 overflow-hidden">
                                        <div
                                            className="h-full origin-left bg-white/85 rounded-full"
                                            style={{ transform: `scaleX(${label.progress})` }}
                                        />
                                    </div>
                                </>
                            );
                        })()}
                    </div>
                )}

                {/* Fallback for a response with no boundaries (an old cached
                    landmarks.json). Show the whole gloss rather than guessing
                    which word is on screen. */}
                {animState === 'animating' && animBoundaries.length === 0 && animEnglishWords.length > 0 && (
                    <div className="absolute bottom-24 right-5 z-20 text-right max-w-[70%] pointer-events-none">
                        <p className="text-3xl sm:text-4xl font-semibold text-white" dir="auto">
                            {animArabicWords.join(' ') || animWord}
                        </p>
                        <p className="mt-1 text-micro font-semibold uppercase tracking-wider text-white/60">
                            {animEnglishWords.join(' · ')}
                        </p>
                    </div>
                )}

                {/* Words the engine could not sign — reported, not silently dropped.
                    Only while something is playing: when nothing played at all the
                    card below says so and names them itself, and two cards on one
                    edge of the stage would sit on top of each other. */}
                {animState === 'animating' && unsignedWords(animMappings).length > 0 && (
                    <div className="absolute bottom-24 left-5 z-20 max-w-[55%] pointer-events-none">
                        <div className="rounded-xl bg-black/55 backdrop-blur-sm px-4 py-2.5">
                            <p className="text-micro font-semibold uppercase tracking-wider text-amber-300">
                                No sign for
                            </p>
                            <p className="mt-1 text-body-sm text-white/75" dir="auto">
                                {unsignedWords(animMappings)
                                    .map(m => m.arabic || m.input)
                                    .join('، ')}
                            </p>
                        </div>
                    </div>
                )}

                {animState === 'notfound' && (
                    <div className="absolute bottom-24 left-0 right-0 flex justify-center z-20 px-5 pointer-events-none">
                        <div className="rounded-2xl bg-black/60 backdrop-blur-sm px-6 py-4 text-center max-w-md">
                            <p className="text-body-sm font-medium text-amber-300">
                                {unsignedWords(animMappings).length > 0
                                    ? 'No sign for those words yet'
                                    : 'Nothing signable in that sentence'}
                            </p>
                            {unsignedWords(animMappings).length > 0 && (
                                <p className="mt-1 text-body-sm text-white/75" dir="auto">
                                    {unsignedWords(animMappings)
                                        .map(m => m.arabic || m.input)
                                        .join('، ')}
                                </p>
                            )}
                            {availWords.length > 0 && (
                                <p className="mt-2 text-micro text-white/70" dir="auto">
                                    Try: {availWords.slice(0, 5).join('، ')}
                                </p>
                            )}
                        </div>
                    </div>
                )}

                {/* Frame counter, so a stall is visible rather than just felt. */}
                {animState === 'animating' && animTotal > 0 && (
                    <div className="absolute top-3 right-3 z-20 rounded-full bg-black/45 backdrop-blur-sm px-3 py-1.5">
                        <span className="text-micro font-semibold nums text-white/70">
                            {animFrame + 1} / {animTotal}
                        </span>
                    </div>
                )}

                {/* ── Floating controls ──
                    On the stage rather than under it. Sitting them in the column
                    below took a fixed slice of height away from the figure on every
                    screen; over the stage they take none, and the thing being typed
                    about stays the biggest thing on the page.

                    The chips and the hint appear only with nothing playing: during
                    playback the eye belongs on the figure, and a chip pressed
                    mid-sentence would cut the sentence off. */}
                <div className="absolute bottom-3 left-3 right-3 z-30 flex flex-col items-center gap-2">
                    {animState === 'idle' && !animWord && (
                        <p className="text-micro text-white/55 text-center px-2">
                            Type Arabic or English, then press Send.
                        </p>
                    )}

                    {/* Plain. The one-shot mount fade this used to run said nothing
                        about state — the bar is always there — and the inline
                        `opacity` it wrote is what makes `lib/routeReveal` skip an
                        element. The engine owns the arrival now. */}
                    <div className="w-full max-w-3xl flex items-center gap-1.5 rounded-2xl bg-card border border-line shadow-lg p-2 focus-within:border-accent/60 transition-colors duration-200">
                        <IconButton
                            label="Clear the box"
                            onClick={() => setInputText('')}
                            disabled={!inputText}
                        >
                            <Backspace size={18} aria-hidden="true" />
                        </IconButton>

                        <label htmlFor="sentence" className="sr-only">Sentence to sign</label>
                        <input
                            id="sentence"
                            type="text"
                            value={inputText}
                            onChange={e => setInputText(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleSend()}
                            /* text-base, not the 13px body step: iOS Safari zooms the
                               whole page when a focused input is under 16px. */
                            className="flex-1 min-w-0 bg-transparent px-1 text-base text-ink placeholder:text-ink-3 focus:outline-none"
                            placeholder="Type Arabic or English…"
                            dir="auto"
                        />

                        <IconButton
                            label={isListening ? 'Stop dictating' : 'Dictate in Arabic'}
                            aria-pressed={isListening}
                            onClick={startListening}
                            className={isListening ? 'text-accent' : ''}
                        >
                            <Mic size={18} aria-hidden="true" className={isListening ? 'animate-pulse motion-reduce:animate-none' : ''} />
                        </IconButton>

                        <Button
                            onClick={handleSend}
                            disabled={!inputText.trim() || animState === 'generating'}
                            /* The word "Send" is hidden below sm to keep the bar on one
                               line, so the name has to come from the label instead. */
                            aria-label="Send"
                            className="shrink-0"
                        >
                            <Send size={16} aria-hidden="true" />
                            <span className="hidden sm:inline">Send</span>
                        </Button>
                    </div>
                </div>
            </div>

            {/* ── History ──
                A slide-over at every width. It is secondary to the stage at every
                width, so it is never a column taking space from it. */}
            <Drawer
                open={historyOpen}
                onClose={() => setHistoryOpen(false)}
                title="Your sentences"
                footer={
                    <Link
                        to="/dictionary"
                        className="flex items-center gap-2.5 rounded-xl px-3 min-h-11 text-body-sm text-ink-2 hover:bg-surface hover:text-ink transition-colors duration-200"
                    >
                        <ChatBubbleOutline size={16} aria-hidden="true" />
                        Look up a single sign
                    </Link>
                }
            >
                {historyList}
            </Drawer>
        </PageShell>
    );
}

/* ───────────────────────────── history list ───────────────────────────── */

/**
 * The three date groups.
 *
 * This was the same twenty-line block written out three times, once per group,
 * which is why only some of the copies had the delete button aligned.
 */
function HistoryList({
    today,
    yesterday,
    older,
    onPick,
    onDelete,
}: {
    today: Conversation[];
    yesterday: Conversation[];
    older: Conversation[];
    onPick: (text: string) => void;
    onDelete: (e: React.MouseEvent, id: string) => void;
}) {
    const groups: [string, Conversation[]][] = [
        ['Today', today],
        ['Yesterday', yesterday],
        ['Earlier', older],
    ];

    if (today.length + yesterday.length + older.length === 0) {
        return (
            <p className="px-3 py-6 text-body-sm text-ink-3 text-center">
                Nothing yet. Anything you send is kept here, on this device.
            </p>
        );
    }

    return (
        <>
            {groups.filter(([, items]) => items.length > 0).map(([heading, items]) => (
                <section key={heading}>
                    <h3 className="px-3 pt-3 pb-1 text-micro font-semibold uppercase tracking-wider text-ink-3">
                        {heading}
                    </h3>
                    <ul>
                        {items.map(c => (
                            <li key={c.id} className="group flex items-center gap-0.5">
                                <button
                                    type="button"
                                    onClick={() => onPick(c.text)}
                                    dir="auto"
                                    className="flex-1 min-w-0 flex items-center gap-2.5 rounded-xl px-3 min-h-11 text-left text-body-sm text-ink-2 hover:bg-surface hover:text-ink transition-colors duration-200 cursor-pointer"
                                >
                                    <ChatBubbleOutline size={15} aria-hidden="true" className="shrink-0 text-ink-3" />
                                    <span className="truncate">{c.text}</span>
                                </button>
                                {/* Always in the tree, not revealed on hover only —
                                    a hover-only control does not exist on a touch
                                    screen and cannot be tabbed to. */}
                                <button
                                    type="button"
                                    onClick={(e) => onDelete(e, c.id)}
                                    aria-label={`Delete "${c.text}"`}
                                    title="Delete"
                                    className="shrink-0 inline-flex items-center justify-center w-11 h-11 rounded-lg text-ink-3 opacity-60 hover:opacity-100 hover:text-danger hover:bg-danger/10 focus-visible:opacity-100 transition-[background-color,color,opacity] duration-200 ease-soft motion-reduce:transition-none cursor-pointer"
                                >
                                    <Delete size={15} aria-hidden="true" />
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </>
    );
}
