import { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import PageShell from '../components/ui/PageShell';
import Button, { IconButton } from '../components/ui/Button';
import {
    drawSkeleton, drawStage, fitBox, idlePose, labelAtFrame, loadImage,
    createTrails, resetTrails, createPacer, STAGE_BG,
    type LandmarkSet, type WordBoundary, type WordMapping,
} from '../lib/skeleton';
import { requestSign, fetchAvailableWords, absoluteSignUrl, type SignResponse } from '../lib/signApi';
import { useMotion } from '../lib/motion';
import {
    Backspace, ChatBubbleOutline, Close, Delete, HistoryIcon, Mic, Send, Warning,
} from '../components/ui/icons';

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
function drawIdlePose(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    drawStage(ctx, w, h);
    drawSkeleton(ctx, w, h, idlePose(t), { time: t / 1000 });
}

// ─── Playback ──────────────────────────────────────────────────────────────────
type FrameDrawer = (ctx: CanvasRenderingContext2D, cw: number, ch: number, i: number) => void;

/**
 * Build a per-frame draw function for whichever payload the server returned.
 *
 * There used to be two near-identical playback loops here, one per payload shape,
 * each with its own frame counter and its own end condition. Only the shape of a
 * single frame actually differs, so that is all this decides.
 */
async function buildDrawer(data: SignResponse): Promise<FrameDrawer | null> {
    // Landmarks — the fast path. Raw joint positions, drawn client-side.
    if (data.frames && data.frames.length > 0) {
        const frames = data.frames;
        // Wrist trails need history, so they live with the drawer rather than
        // being rebuilt per frame. A non-sequential index means the playhead
        // jumped (loop restart or scrub), where a trail from the old position
        // would draw a streak across the canvas.
        const trails = createTrails();
        let prev = -1;
        return (ctx, cw, ch, i) => {
            const lm = frames[i];
            if (!lm) return;
            if (i !== prev + 1) resetTrails(trails);
            prev = i;
            drawStage(ctx, cw, ch);
            drawSkeleton(ctx, cw, ch, lm, { trails });
        };
    }

    // Sprite sheet — every frame packed into one JPEG grid by Python/OpenCV.
    if (data.spriteUrl) {
        const sprite = await loadImage(absoluteSignUrl(data.spriteUrl)!);
        const fw = data.frameWidth || 800;
        const fh = data.frameHeight || 600;
        const cols = data.spriteCols || 6;
        return (ctx, cw, ch, i) => {
            const box = fitBox(cw, ch, fw, fh);
            ctx.clearRect(0, 0, cw, ch);
            ctx.drawImage(
                sprite,
                (i % cols) * fw, Math.floor(i / cols) * fh, fw, fh,
                box.x, box.y, box.w, box.h,
            );
        };
    }

    // Loose per-frame JPEGs — no longer produced, but old cached sessions have them.
    if (data.totalFrames > 0 && data.frameBaseUrl) {
        const base = absoluteSignUrl(data.frameBaseUrl)!;
        const images = await Promise.all(
            Array.from({ length: data.totalFrames }, (_, i) =>
                loadImage(`${base}${String(i).padStart(4, '0')}.jpg`)),
        );
        return (ctx, cw, ch, i) => {
            const img = images[i];
            if (!img || !img.complete || !img.naturalWidth) return;
            const box = fitBox(cw, ch, img.naturalWidth, img.naturalHeight);
            ctx.clearRect(0, 0, cw, ch);
            ctx.drawImage(img, box.x, box.y, box.w, box.h);
        };
    }

    return null;
}

/** Input words with no sign behind them, for the "not signed" notice. */
function unsignedWords(mappings: WordMapping[]) {
    return mappings.filter(m => !m.english && m.status !== 'stop')
        .concat(mappings.filter(m => m.status === 'no_animation'));
}

/**
 * Words worth offering as a first thing to try.
 *
 * The chips used to be `availWords.slice(0, 20)`, and the ready tier is sorted
 * alphabetically, so the row read "a · about · act · adjective · adverb" — three
 * of the first five being grammar terms nobody wants to see signed. This picks
 * from a starter list instead, then keeps only the ones the engine actually has,
 * so a chip can never be offered for a word that will not play.
 */
const STARTERS = [
    'hello', 'thanks', 'please', 'yes', 'no', 'water', 'food', 'eat', 'drink',
    'you', 'name', 'friend', 'family', 'love', 'happy', 'sorry', 'help',
    'school', 'learn', 'book', 'work', 'time', 'morning', 'good', 'where', 'what',
];

function suggestions(available: string[]) {
    if (available.length === 0) return [];
    const have = new Set(available);
    const picked = STARTERS.filter(w => have.has(w));
    // If the vocabulary ever stops overlapping the starter list, fall back to
    // whatever is there rather than showing an empty row.
    return picked.length >= 6 ? picked : available.slice(0, 20);
}

// ─── Component ─────────────────────────────────────────────────────────────────
export default function TextToSignPage() {
    const myId = localStorage.getItem('user_id') || '';
    const recognitionRef = useRef<any>(null);
    const m = useMotion();

    // Input & animation
    const [inputText,   setInputText]   = useState('');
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
    // Below lg the history list is a disclosure rather than a column, because a
    // 288px sidebar next to the stage leaves the skeleton too small to read.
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

        const drawer = await buildDrawer(data);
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
        <PageShell
            fullHeight
            footer={false}
            contained={false}
            className="flex flex-col lg:flex-row gap-4 px-4 sm:px-6 lg:px-8 pt-3 pb-4 sm:pb-6"
        >
            {/* ── History, as a column on wide screens ── */}
            <aside className="hidden lg:flex flex-col w-72 shrink-0 rounded-2xl bg-card border border-line overflow-hidden">
                <h2 className="flex items-center gap-2 px-4 py-3.5 text-micro font-semibold uppercase tracking-wider text-ink-3 border-b border-line">
                    <HistoryIcon size={15} aria-hidden="true" />
                    Your sentences
                </h2>
                <div className="flex-1 overflow-y-auto p-2">{historyList}</div>
                <div className="p-2 border-t border-line">
                    <Link
                        to="/dictionary"
                        className="flex items-center gap-2.5 rounded-xl px-3 min-h-11 text-body-sm text-ink-2 hover:bg-surface hover:text-ink transition-colors duration-200"
                    >
                        <ChatBubbleOutline size={16} aria-hidden="true" />
                        Look up a single sign
                    </Link>
                </div>
            </aside>

            {/* ── Stage column ── */}
            <div className="flex-1 flex flex-col gap-3 min-h-0 min-w-0">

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

                {/* Mobile history disclosure. */}
                <div className="lg:hidden shrink-0">
                    <button
                        type="button"
                        onClick={() => setHistoryOpen(v => !v)}
                        aria-expanded={historyOpen}
                        aria-controls="history-panel"
                        className="inline-flex items-center gap-2 rounded-full bg-surface border border-line px-4 min-h-11 text-body-sm font-medium text-ink-2 hover:text-ink transition-colors duration-200 cursor-pointer"
                    >
                        <HistoryIcon size={16} aria-hidden="true" />
                        Your sentences
                        <span className="text-ink-3 nums">({conversations.length})</span>
                    </button>
                    {historyOpen && (
                        <div
                            id="history-panel"
                            className="mt-2 max-h-64 overflow-y-auto rounded-2xl bg-card border border-line p-2"
                        >
                            {historyList}
                        </div>
                    )}
                </div>

                {/* ── Skeleton stage ──
                    Deliberately dark in a light page, and taking its colour from the
                    renderer rather than restating it. The sprite-sheet playback path
                    draws frames Python already rendered against STAGE_BG, so a light
                    canvas would make the two paths look like two different products.
                    A media viewport is the one surface that stays dark either way. */}
                <div
                    ref={stageRef}
                    className="relative flex-1 min-h-0 rounded-2xl border border-line overflow-hidden"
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
                        canvas, which is the same dark surface in both themes. */}
                    {animState === 'generating' && (
                        <div className="absolute top-3 right-3 z-20 pointer-events-none">
                            <div className="flex items-center gap-2.5 rounded-full bg-black/55 backdrop-blur-sm px-4 py-2">
                                <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-white/80 animate-bounce" />
                                <p className="text-micro font-semibold uppercase tracking-wider text-white/85">
                                    Building the animation…
                                </p>
                            </div>
                        </div>
                    )}

                    {animState === 'generating' && animWord && (
                        <div className="absolute bottom-5 right-5 z-20 text-right max-w-[70%]">
                            <p className="text-2xl sm:text-3xl font-semibold text-white/50" dir="auto">{animWord}</p>
                        </div>
                    )}

                    {animState === 'animating' && animBoundaries.length > 0 && (
                        <div className="absolute bottom-5 right-5 z-20 text-right max-w-[70%]">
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
                                                className="h-full bg-white/85 rounded-full"
                                                style={{ width: `${Math.round(label.progress * 100)}%` }}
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
                        <div className="absolute bottom-5 right-5 z-20 text-right max-w-[70%]">
                            <p className="text-3xl sm:text-4xl font-semibold text-white" dir="auto">
                                {animArabicWords.join(' ') || animWord}
                            </p>
                            <p className="mt-1 text-micro font-semibold uppercase tracking-wider text-white/60">
                                {animEnglishWords.join(' · ')}
                            </p>
                        </div>
                    )}

                    {/* Words the engine could not sign — reported, not silently dropped. */}
                    {(animState === 'animating' || animState === 'notfound') && unsignedWords(animMappings).length > 0 && (
                        <div className="absolute bottom-5 left-5 z-20 max-w-[55%]">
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
                        <div className="absolute bottom-5 left-0 right-0 flex justify-center z-10 px-5">
                            <div className="rounded-2xl bg-black/60 backdrop-blur-sm px-6 py-4 text-center max-w-md">
                                <p className="text-body-sm font-medium text-amber-300">
                                    {unsignedWords(animMappings).length > 0
                                        ? 'No sign for those words yet'
                                        : 'Nothing signable in that sentence'}
                                </p>
                                {availWords.length > 0 && (
                                    <p className="mt-1 text-micro text-white/70" dir="auto">
                                        Try: {availWords.slice(0, 5).join('، ')}
                                    </p>
                                )}
                            </div>
                        </div>
                    )}

                    {animState === 'idle' && !animWord && (
                        <div className="absolute bottom-5 left-0 right-0 flex justify-center z-10 px-5 pointer-events-none">
                            <p className="text-body-sm text-white/60 text-center">
                                Type Arabic or English below, then press Send.
                            </p>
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
                </div>

                {/* ── Suggestion chips. Every one of these is in the ready tier, so
                       tapping one plays immediately with no download wait. ── */}
                {availWords.length > 0 && (
                    <div className="shrink-0 flex gap-2 overflow-x-auto pb-1">
                        {suggestions(availWords).map(w => (
                            <button
                                key={w}
                                type="button"
                                onClick={() => replay(w)}
                                dir="auto"
                                className="shrink-0 rounded-full bg-surface border border-line px-4 min-h-9 text-body-sm text-ink-2 hover:bg-surface-hover hover:text-ink hover:border-line-strong transition-all duration-200 cursor-pointer"
                            >
                                {w}
                            </button>
                        ))}
                    </div>
                )}

                {/* ── Input bar ── */}
                <motion.div
                    variants={m.fadeUp}
                    initial="hidden"
                    animate="show"
                    className="shrink-0 flex items-center gap-1.5 rounded-2xl bg-card border border-line p-2 focus-within:border-accent/60 transition-colors duration-200"
                >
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
                        <Mic size={18} aria-hidden="true" className={isListening ? 'animate-pulse' : ''} />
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
                </motion.div>
            </div>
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
                                    className="shrink-0 inline-flex items-center justify-center w-11 h-11 rounded-lg text-ink-3 opacity-60 hover:opacity-100 hover:text-danger hover:bg-danger/10 focus-visible:opacity-100 transition-all duration-200 cursor-pointer"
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
