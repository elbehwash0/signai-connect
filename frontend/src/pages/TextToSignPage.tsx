import { useState, useEffect, useRef, type AnimationEvent as ReactAnimationEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import PageShell from '../components/ui/PageShell';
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
    newProgressId, watchProgress, STAGE_LABELS, type StageView,
} from '../lib/translateProgress';
import StagePill from '../components/ui/StagePill';
import { Segmented } from '../components/ui/Pill';
import {
    readGrammarMode, writeGrammarMode, GRAMMAR_LABELS, GRAMMAR_HINTS,
    type GrammarMode,
} from '../lib/grammarMode';
import {
    Backspace, ChatBubbleOutline, Close, Delete, HistoryIcon, Mic, Send, Warning,
} from '../components/ui/icons';
import TranslationModes from '../components/ui/TranslationModes';

// ─── Types ─────────────────────────────────────────────────────────────────────
interface Conversation { id: string; text: string; timestamp: string; }

/** What the sign service is doing, so the stage can say so instead of guessing. */
type EngineState = 'checking' | 'ready' | 'down';

/**
 * The label the pill wears before the first poll comes back.
 *
 * It has to be a real stage rather than a placeholder, because the request really
 * is at this stage: the sentence has been handed over and the server's first act
 * is to fold it. Starting on something vaguer would mean the pill's opening frame
 * is the one thing it says that is not true.
 */
const INITIAL_STAGE: StageView = {
    stage: 'folding',
    label: STAGE_LABELS.folding,
    fraction: null,
    terminal: false,
};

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
function unsignedWords(mappings: WordMapping[]) {
    return mappings.filter(m => !m.english && m.status !== 'stop')
        .concat(mappings.filter(m => m.status === 'no_animation'));
}

/**
 * The unsigned words the server is *not* already downloading a clip for.
 *
 * Two different things were being reported with one message. A word with no clip
 * yet is temporary — asking for it queued a download, and replaying in a minute
 * usually plays it — while a word no source has is the real dead end. Telling the
 * user "no sign for this" about the first kind is what made most of the vocabulary
 * look like a wall.
 *
 * Matched on the typed token, lowercased, because `acquiring` carries the word as
 * the gloss layer resolved it. When the two disagree the word simply stays in this
 * list, which is the safe direction: an over-cautious "no sign yet" is a smaller
 * error than promising a download that is not happening.
 */
function stillUnavailable(mappings: WordMapping[], acquiring: string[]) {
    if (acquiring.length === 0) return unsignedWords(mappings);
    const busy = new Set(acquiring.map(w => w.toLowerCase()));
    return unsignedWords(mappings)
        .filter(m => !busy.has(String(m.input || '').trim().toLowerCase()));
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
    const [animState,    setAnimState]    = useState<'idle' | 'generating' | 'animating' | 'notfound' | 'noai'>('idle');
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
    // Of those, the ones a clip is being downloaded for right now. Most of the
    // vocabulary has no clip on disk yet, and asking to sign the word is what
    // starts the fetch — so "no sign for this" was wrong about the majority case.
    // Kept separate from the mappings because it describes this request, not the
    // animation: the same sentence replayed after the clip lands has an empty list.
    const [animAcquiring, setAnimAcquiring] = useState<string[]>([]);
    // The server's message when the gloss layer itself failed — a 503, not a
    // sentence problem. Held separately from `statusMsg` (which describes the engine
    // as a whole) because this one is about the sentence just attempted and clears
    // the moment another one is sent.
    const [glossError, setGlossError] = useState('');

    /**
     * Which grammar the sentence is signed in, and the sentence the AI understood
     * the input to mean.
     *
     * `animGrammar` is read out of the response rather than from `grammarMode`
     * below, because the two can disagree for as long as a request is in flight:
     * pressing the other position starts a new translation, and until it lands the
     * figure is still signing the old one. Labelling what is on screen with the
     * position now selected would be a caption that is wrong for a second or two,
     * about the one thing the switch exists to make clear.
     */
    const [animMeaning, setAnimMeaning] = useState('');
    const [animGrammar, setAnimGrammar] = useState<GrammarMode | null>(null);

    /**
     * The selected grammar, remembered per browser. English on a first visit — see
     * lib/grammarMode.ts. Seeded with the function rather than its result so the
     * read happens once, on mount, instead of on every render.
     */
    const [grammarMode, setGrammarMode] = useState<GrammarMode>(readGrammarMode);

    /**
     * The last sentence handed to `animateText`, so switching grammar can re-run
     * it. A ref and not state: it is only ever read inside a handler, and a
     * re-render per translation for a value nothing draws would be noise.
     */
    const lastSentRef = useRef('');

    /**
     * Monotonic request id. Every state write after an `await` is guarded on it.
     *
     * This page had no guard, which was survivable while the only way to start a
     * second translation was to type another sentence — the second request was
     * almost always slower than whatever was left of the first. The grammar switch
     * makes overlap ordinary and cheap: one press re-runs the sentence, and a press
     * back is a cache hit that can answer in milliseconds while the first request
     * is still waiting on a model. Without this, the slower reply lands last and
     * the stage ends up signing the mode that is no longer selected.
     */
    const reqIdRef = useRef(0);
    const framePlayRef = useRef<{ images?: HTMLImageElement[]; frames?: LandmarkSet[]; fps: number; playing: boolean } | null>(null);
    const [availWords,  setAvailWords]  = useState<string[]>([]);
    const [statusMsg,   setStatusMsg]   = useState('');
    const [engine, setEngine] = useState<EngineState>('checking');

    // What the server says it is doing right now. `animState` only distinguishes
    // "generating" from "playing"; the six or seven phases inside generating —
    // cache probe, gloss, resolution, queue, render, assembly — used to be a single
    // unchanging label, which is indistinguishable from a page that has hung.
    // Filled by watchProgress polling /api/translate-progress. See
    // lib/translateProgress.ts for why it is polled and paced rather than streamed.
    const [stageView, setStageView] = useState<StageView>(INITIAL_STAGE);
    // The active watcher's stop function. Held in a ref so a second submit can shut
    // the first one down: two pollers writing one label would fight over it.
    const progressStopRef = useRef<null | (() => void)>(null);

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
    /**
     * @param text     the sentence to sign
     * @param grammar  which grammar to sign it in. Passed explicitly rather than
     *                 read from state so the switch handler can send the position
     *                 it was just moved to: `setGrammarMode` does not update the
     *                 closure this function was created in, so reading the state
     *                 here would translate the sentence in the old mode on every
     *                 press — the one bug this feature cannot afford.
     */
    const animateText = async (text: string, grammar: GrammarMode = grammarMode) => {
        const sentence = text.trim();
        if (!sentence) return;
        lastSentRef.current = sentence;

        // Claim this request. Everything below that runs after an await checks the
        // id is still the newest, and returns without touching state if it is not.
        const reqId = ++reqIdRef.current;
        const current = () => reqIdRef.current === reqId;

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
        setAnimAcquiring([]);
        setAnimMeaning('');
        setAnimGrammar(null);
        setGlossError('');
        setAnimFrame(0);
        setAnimTotal(0);

        // ── Watch the request narrate itself ──────────────────────────────────
        // The id is generated here and sent with the request rather than handed
        // back by it: the response does not arrive until the work is finished, so
        // anything the server returned would be useless for watching the work
        // happen. Any previous watcher is stopped first — a retype mid-render would
        // otherwise leave two pollers writing the same label.
        progressStopRef.current?.();
        setStageView(INITIAL_STAGE);
        const progressId = newProgressId();
        // Guarded too: `watchProgress` re-arms itself on a timer, so a poller
        // belonging to a superseded request can outlive the response it was
        // watching and write its stage over the newer one's.
        progressStopRef.current = watchProgress(progressId, {
            onStage: view => { if (current()) setStageView(view); },
        });

        let data: SignResponse;
        try {
            // Landmarks mode: the server sends joint positions and the canvas draws
            // them. Sprite mode makes Python render 800x600 OpenCV frames and pack
            // them into a JPEG grid first — the same picture, several times slower.
            data = await requestSign(sentence, { mode: 'landmarks', grammar, progressId });
        } catch (err: any) {
            if (!current()) return;
            progressStopRef.current?.();
            progressStopRef.current = null;
            const payload: SignResponse | undefined = err?.payload;
            if (payload?.reason === 'gloss-unavailable') {
                // A different kind of failure from "no clip for that word", and it
                // must not be reported as one. Every model was asked and none
                // answered, so nothing was signed — deliberately, because signing
                // the words in the order they were typed would be wrong ASL. The
                // sentence is fine; the AI hop is not. Its own card, and no
                // auto-dismiss timer: this one is asking the user to press translate
                // again, so it stays up until they do.
                setGlossError(payload.message || 'The AI that puts your sentence into '
                    + 'sign order did not answer. Nothing was signed.');
                setAnimState('noai');
            } else if (payload) {
                // The service answered; it just had nothing to sign. Keep the
                // mappings so the UI can name the words it could not resolve
                // instead of showing a bare failure.
                setAnimMappings(payload.word_mappings || []);
                setAnimAcquiring(payload.acquiring || []);
                setAnimState('notfound');
                // Longer when clips are on their way, because that card is asking
                // the user to do something — wait and press replay — rather than
                // just reporting a dead end.
                setTimeout(() => { if (current()) setAnimState('idle'); },
                    (payload.acquiring || []).length > 0 ? 6000 : 3000);
            } else {
                console.error(err);
                setEngine('down');
                setStatusMsg('Could not reach the animation service on port 3001.');
                setAnimState('idle');
            }
            return;
        }

        // The frames are in hand and the server has nothing left to report, but the
        // pill is still up: buildDrawer below is the browser's own share of the work
        // and it is not free. Stop polling and say what is now true, rather than
        // leaving the label frozen on whichever server stage the dwell had reached.
        if (!current()) return;
        progressStopRef.current?.();
        progressStopRef.current = null;
        setStageView({
            stage: 'finishing',
            label: STAGE_LABELS.finishing,
            fraction: null,
            terminal: false,
        });

        setAnimMappings(data.word_mappings || []);
        setAnimAcquiring(data.acquiring || []);
        setAnimArabicWords(data.arabic_words || []);
        setAnimEnglishWords(data.words || []);
        setAnimBoundaries(data.word_boundaries || []);
        // What the AI understood, and which grammar it wrote the answer in. Both
        // come off the response: `gloss` is absent on the paths that never asked a
        // model, and `meaning` is empty on the fast ones, so an empty caption here
        // means there was nothing to say rather than that the field was missed.
        setAnimMeaning(data.gloss?.meaning || '');
        setAnimGrammar(data.gloss?.grammar || null);

        const drawer = await buildDrawer(data, SKELETON_INSET, SKELETON_ZOOM);
        if (!current()) return;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!drawer || !canvas || !ctx) {
            setAnimState('notfound');
            setTimeout(() => { if (current()) setAnimState('idle'); }, 2500);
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
        // The integer frame the playhead has most recently reached. The draw
        // position is this plus the pacer's sub-frame phase, which is what lets
        // the landmark renderer interpolate up to the display's refresh rate
        // instead of holding each recorded frame for two ticks on a 60Hz screen.
        let shown = 0;
        const pacer = createPacer(fps);

        const playLoop = (now: number) => {
            if (!playState.playing) return;
            // Belt as well as braces: a newer request stops this loop by clearing
            // `playing`, and this catches the frame between it claiming the id and
            // reaching that line.
            if (!current()) { playState.playing = false; return; }
            requestAnimationFrame(playLoop);

            const steps = pacer.tick(now);
            if (steps > 0) shown = frameIdx;

            // Draw, then advance. The old loops incremented first and ran one
            // tick past the last frame, leaving the stage on a stale or empty
            // frame at the end of every sentence.
            drawer(ctx, canvas.width, canvas.height, shown + pacer.phase());
            if (steps === 0) return;
            setAnimFrame(frameIdx);

            frameIdx += steps;
            if (frameIdx >= totalFrames) {
                playState.playing = false;
                framePlayRef.current = null;
                // Hold the closing pose for a beat instead of cutting to idle.
                idleTimer.current = setTimeout(() => { if (current()) setAnimState('idle'); }, 800);
            }
        };
        requestAnimationFrame(playLoop);
    };

    // A pending hold-the-pose timer must not fire into an unmounted component.
    useEffect(() => () => {
        if (idleTimer.current) clearTimeout(idleTimer.current);
    }, []);

    // Nor must a progress poller. It re-arms itself on a timer and swallows fetch
    // failures, so without this it would keep asking after the page has gone —
    // navigating away mid-render would leave one request per 420ms behind it.
    useEffect(() => () => {
        progressStopRef.current?.();
        progressStopRef.current = null;
    }, []);

    // ── The composer's edge run ────────────────────────────────────────────────
    /* One lit lap of the bar's border, on focus and on send. See `.edge-run` in
       index.css for the ring itself; what lives here is only the arming.

       The class goes on the node by hand instead of through `className`. This
       component re-renders on every keystroke, and React rewrites the `class`
       attribute whenever the string differs from the one it rendered last — a
       conditional class would therefore cut a lap short the moment the next
       letter is typed. A className that never changes is never touched, so an
       imperative class survives beside it.

       Restarting needs the removal to actually land before the re-add, and
       reading `offsetWidth` is what forces that: without it both mutations
       collapse into one style recalculation, the animation is never seen to
       stop, and a second click does nothing. */
    const barRef = useRef<HTMLDivElement>(null);

    const runEdge = () => {
        const el = barRef.current;
        if (!el) return;
        el.classList.remove('edge-run-on');
        void el.offsetWidth;
        el.classList.add('edge-run-on');
    };

    /* Read inside an event handler that fires more than a second after the render
       it was attached in, so it has to be a ref rather than the state value.

       Two states keep the comet circling: generating, and listening. Both are
       open-ended waits the user did not choose the length of, which is the only
       thing that earns a repeating animation on this page. */
    const runLiveRef = useRef(false);
    useEffect(() => {
        runLiveRef.current = animState === 'generating' || isListening;
    }, [animState, isListening]);

    /* Re-arm rather than loop: each run fades itself out, so a wait that ends
       mid-run ends the effect cleanly instead of cutting a bright line. */
    const handleBarRunEnd = (e: ReactAnimationEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return;
        if (runLiveRef.current) runEdge();
    };

    /* The mic opening is a state change the bar has to acknowledge, and it is the
       one that starts the circuit the re-arm above then keeps going. Driven off
       the state rather than called inside `startListening`, because recognition
       can also end on its own — `onend`, `onerror` — and this way the effect
       follows what is actually true rather than what was clicked. */
    useEffect(() => {
        if (isListening) runEdge();
    }, [isListening]);

    const handleSend = () => {
        if (!inputText.trim()) return;
        runEdge();
        animateText(inputText.trim());
    };

    /**
     * Move the grammar switch.
     *
     * Re-runs the sentence already on the stage, because the mode is not a view
     * over one answer: only the selected grammar is ever generated, so the frames
     * in hand are the other mode's and there is nothing local to re-read. Nothing
     * to re-run before the first send, and `animateText`'s request id makes the
     * double-press case land in press order rather than in reply order.
     */
    const handleGrammarChange = (next: GrammarMode) => {
        if (next === grammarMode) return;
        setGrammarMode(writeGrammarMode(next));
        if (lastSentRef.current) animateText(lastSentRef.current, next);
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
        >
            {/* ── Toolbar ──
                The direction switch has this row to itself. It used to sit under the
                header's link pill, which covered it. `/translation` is in neither
                header nav, so without this control there is no route to the camera. */}
            <div className="shrink-0 flex items-center justify-between gap-3">
                <h1 className="sr-only">Text to sign</h1>
                <div className="flex items-center gap-2 min-w-0">
                    <TranslationModes />

                    {/* `Segmented`, not `FluidTabs` or `SegmentedNav`: no panel is
                        swapped and no route changes — the same stage signs the same
                        sentence a different way. See Pill.tsx for that rule.

                        The labels shorten on a phone rather than the control
                        disappearing. Two labels this long beside the direction
                        switch and the history button wrap the toolbar onto a second
                        line, which takes height from the figure — but hiding the
                        switch would leave a phone with no way to reach ASL grammar
                        at all, and it is half the feature. */}
                    <Segmented<GrammarMode>
                        label="Grammar to sign in"
                        value={grammarMode}
                        onChange={handleGrammarChange}
                        className="shrink-0"
                        options={[
                            {
                                value: 'english',
                                label: (
                                    <>
                                        <span className="sm:hidden">English</span>
                                        <span className="hidden sm:inline">{GRAMMAR_LABELS.english}</span>
                                    </>
                                ),
                            },
                            {
                                value: 'asl',
                                label: (
                                    <>
                                        <span className="sm:hidden">ASL</span>
                                        <span className="hidden sm:inline">{GRAMMAR_LABELS.asl}</span>
                                    </>
                                ),
                            },
                        ]}
                    />
                </div>

                {/* `subtle`: a disclosure that opens the sentence drawer, not the
                    action of the page. The action is Send, down in the composer, and
                    only one control per screen gets to flood. */}
                <Button
                    variant="subtle"
                    onClick={() => setHistoryOpen(true)}
                    aria-haspopup="dialog"
                    aria-expanded={historyOpen}
                    className="shrink-0"
                >
                    <HistoryIcon size={16} aria-hidden="true" />
                    <span className="hidden sm:inline">Your sentences</span>
                    {conversations.length > 0 && (
                        <span className="nums text-ink-3">{conversations.length}</span>
                    )}
                </Button>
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
                <div className="absolute top-3 left-3 z-10 flex flex-col items-start gap-2 max-w-[60%]">
                    <div className="flex items-center gap-2 rounded-full bg-black/45 backdrop-blur-sm px-3 py-1.5">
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

                    {/* What the AI understood, and which grammar it answered in.
                        Both of them, together, because either alone is ambiguous:
                        the sentence proves a misspelled or Arabic input was read
                        for its meaning, and the mode label is what makes English
                        order visibly a choice rather than the AI failing to
                        restructure. Keyed to the response, so it describes the
                        frames on screen even while another mode is being fetched. */}
                    {animState === 'animating' && animGrammar && (
                        <div className="rounded-xl bg-black/45 backdrop-blur-sm px-3 py-2">
                            <p className="text-micro font-semibold uppercase tracking-wider text-white/60">
                                {GRAMMAR_HINTS[animGrammar]}
                            </p>
                            {animMeaning && (
                                <p className="mt-1 text-body-sm text-white/80" dir="auto">
                                    {animMeaning}
                                </p>
                            )}
                        </div>
                    )}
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
                {/* The stage indicator. It used to be four lines of markup here that
                    said "Building the animation…" for the whole request, whether that
                    was 40ms or 30 seconds and whichever of the six phases the server
                    was actually in. StagePill takes a stage from watchProgress and
                    crossfades between them; it owns its own mount and unmount, which
                    is why it is rendered unconditionally with `show`. */}
                <StagePill
                    show={animState === 'generating'}
                    stage={stageView.stage}
                    label={stageView.label}
                    fraction={stageView.fraction}
                />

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

                {/* Words the engine could not sign — reported, not silently dropped,
                    and split by whether anything is being done about it. A word
                    with no clip yet is downloading right now because this sentence
                    asked for it; a word no source has is the only real dead end.
                    Only while something is playing: when nothing played at all the
                    card below says so and names them itself, and two cards on one
                    edge of the stage would sit on top of each other. */}
                {animState === 'animating' &&
                    (animAcquiring.length > 0 ||
                        stillUnavailable(animMappings, animAcquiring).length > 0) && (
                    <div className="absolute bottom-24 left-5 z-20 max-w-[55%] pointer-events-none">
                        <div className="rounded-xl bg-black/55 backdrop-blur-sm px-4 py-2.5">
                            {animAcquiring.length > 0 && (
                                <>
                                    <p className="text-micro font-semibold uppercase tracking-wider text-sky-300">
                                        Fetching signs for
                                    </p>
                                    <p className="mt-1 text-body-sm text-white/75" dir="auto">
                                        {animAcquiring.join('، ')}
                                    </p>
                                    <p className="mt-1 text-micro text-white/55">
                                        Replay in a moment to include them
                                    </p>
                                </>
                            )}
                            {stillUnavailable(animMappings, animAcquiring).length > 0 && (
                                <>
                                    <p className={`text-micro font-semibold uppercase tracking-wider text-amber-300${
                                        animAcquiring.length > 0 ? ' mt-2.5' : ''}`}>
                                        No sign for
                                    </p>
                                    <p className="mt-1 text-body-sm text-white/75" dir="auto">
                                        {stillUnavailable(animMappings, animAcquiring)
                                            .map(m => m.arabic || m.input)
                                            .join('، ')}
                                    </p>
                                </>
                            )}
                        </div>
                    </div>
                )}

                {animState === 'notfound' && (
                    <div className="absolute bottom-24 left-0 right-0 flex justify-center z-20 px-5 pointer-events-none">
                        <div className="rounded-2xl bg-black/60 backdrop-blur-sm px-6 py-4 text-center max-w-md">
                            {/* The headline follows what is actually happening. Nothing
                                played, but if clips are on their way the honest
                                instruction is to wait and try again, not to give up. */}
                            <p className={`text-body-sm font-medium ${
                                animAcquiring.length > 0 ? 'text-sky-300' : 'text-amber-300'}`}>
                                {animAcquiring.length > 0
                                    ? 'Fetching those signs now'
                                    : unsignedWords(animMappings).length > 0
                                        ? 'No sign for those words yet'
                                        : 'Nothing signable in that sentence'}
                            </p>
                            {animAcquiring.length > 0 && (
                                <>
                                    <p className="mt-1 text-body-sm text-white/75" dir="auto">
                                        {animAcquiring.join('، ')}
                                    </p>
                                    <p className="mt-1 text-micro text-white/60">
                                        Downloading from the sign dictionaries — press
                                        translate again in a moment.
                                    </p>
                                </>
                            )}
                            {stillUnavailable(animMappings, animAcquiring).length > 0 && (
                                <p className={`text-body-sm text-white/75${
                                    animAcquiring.length > 0 ? ' mt-2.5' : ' mt-1'}`} dir="auto">
                                    {stillUnavailable(animMappings, animAcquiring)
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

                {/* The AI hop failed. Deliberately not folded into the `notfound`
                    card above: that one is about words, this one is about the
                    service, and telling someone "no sign for those words" when the
                    real problem is that Groq did not answer sends them looking for a
                    fault in their own sentence. Stays up until the next attempt —
                    there is an action to take, so it does not time itself out. */}
                {animState === 'noai' && (
                    <div className="absolute bottom-24 left-0 right-0 flex justify-center z-20 px-5">
                        <div className="rounded-2xl bg-black/60 backdrop-blur-sm px-6 py-4 text-center max-w-md">
                            <p className="text-body-sm font-medium text-rose-300">
                                The AI did not answer
                            </p>
                            <p className="mt-1 text-body-sm text-white/75">
                                {glossError}
                            </p>
                            <p className="mt-1 text-micro text-white/60">
                                Nothing was signed on purpose — the wrong word order
                                would read as a different sentence.
                            </p>
                            <button
                                type="button"
                                onClick={() => animateText(animWord)}
                                className="mt-3 rounded-full bg-white/15 hover:bg-white/25 px-4 py-1.5
                                           text-micro font-semibold text-white transition-colors"
                            >
                                Try again
                            </button>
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
                        element. The engine owns the arrival now.

                        `edge-run` is the lit lap; the class that arms it is added
                        to this node by `runEdge`, which is why the string below has
                        to stay constant. The `edge-run-glow` span is the travelling
                        bloom — it has to be an element rather than a third
                        pseudo, because a blur applied to a masked ring spreads
                        inside the band instead of outside it, and nesting is what
                        separates the two. It is first so it paints under the
                        controls rather than over them. */}
                    <div
                        ref={barRef}
                        onAnimationEnd={handleBarRunEnd}
                        className="edge-run w-full max-w-3xl flex items-center gap-1.5 rounded-2xl bg-card border border-line shadow-lg p-2 focus-within:border-accent/60 transition-colors duration-200"
                    >
                        <span className="edge-run-glow" aria-hidden="true" />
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
                            /* Focus, not click: a tab into the bar deserves the same
                               acknowledgement a click gets, and a click produces a
                               focus anyway. */
                            onFocus={runEdge}
                            /* text-base, not the 13px body step: iOS Safari zooms the
                               whole page when a focused input is under 16px. */
                            className="flex-1 min-w-0 bg-transparent px-1 text-base text-ink placeholder:text-ink-3 focus:outline-none"
                            placeholder="Type Arabic or English…"
                            dir="auto"
                        />

                        {/* `mic-live` is the listening state: two rings breathing
                            out of the button for as long as recognition is open.
                            The bar's comet keeps circling underneath it — see
                            `runLiveRef` — so dictation reads as the whole composer
                            being live, and the rings say which control owns it.
                            The icon's own `animate-pulse` is gone: three things
                            pulsing on one 44px square is noise, and the rings are
                            the part visible in peripheral vision while you talk. */}
                        <IconButton
                            label={isListening ? 'Stop dictating' : 'Dictate in Arabic'}
                            aria-pressed={isListening}
                            onClick={startListening}
                            className={isListening ? 'text-accent mic-live' : ''}
                        >
                            <Mic size={18} aria-hidden="true" />
                        </IconButton>

                        <Button
                            onClick={handleSend}
                            variant="solid"
                            disabled={!inputText.trim() || animState === 'generating'}
                            /* The one filled button on the site, and the reason is
                               the icon: below `sm` the word is hidden and this is a
                               56px pill with a paper plane in it, so there are no
                               words for a sweep to swap and no room for it to add
                               an arrow beside the plane. It also has to stay solid
                               against glass over a photographic stage, and the bar
                               it sits in already has a motion of its own. The
                               hidden word is also why the accessible name has to
                               come from `aria-label`. */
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
