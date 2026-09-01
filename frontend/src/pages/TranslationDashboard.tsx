import { useState, useRef, useCallback, useEffect } from 'react';
import PageShell from '../components/ui/PageShell';
import TranslationModes from '../components/ui/TranslationModes';
import Drawer from '../components/ui/Drawer';
import Button, { IconButton } from '../components/ui/Button';
import { STAGE_BG } from '../lib/skeleton';
import { SIGN_HTTP_BASE, SIGN_WS_URL } from '../lib/serviceOrigin';
import {
    BackHand, Close, Delete, Error as ErrorIcon, Gesture, HistoryIcon, ProgressActivity,
    RadioButtonUnchecked, Save, SmartToy, StopCircle, Backspace,
    Videocam, VideocamOff, VolumeUp, CheckCircle,
} from '../components/ui/icons';

// ─── Types ────────────────────────────────────────────────────────────────────
type ConnectionState = 'disconnected' | 'connecting' | 'connected';
type WsServerState   = 'stopped' | 'starting' | 'running' | 'error';

interface Landmark   { x: number; y: number; z: number; visibility?: number; }
interface LandmarkSet { pose: Landmark[]; left_hand: Landmark[]; right_hand: Landmark[]; }
interface Prediction {
    word: string; arabic: string; confidence: number;
    confirmedWord: string; confirmedArabic: string; isNewWord: boolean;
    topPredictions: { word: string; arabic: string; prob: number }[];
    fullSentenceArabic?: string;
    fullSentenceEnglish?: string;
    autoAddEnabled?: boolean;
}
interface FrameResult {
    type: 'frame_result';
    landmarks: LandmarkSet;
    isSigning: boolean;
    prediction: Prediction | null;
}
interface HistoryEntry {
    id: string;
    text: string; // Arabic text
    englishText?: string;
    timestamp: string;
}

/** Confidence bands, shared by the number and the bar so they cannot disagree. */
function band(confidence: number) {
    if (confidence >= 0.7) return { text: 'text-success', fill: 'bg-success' };
    if (confidence >= 0.45) return { text: 'text-warn', fill: 'bg-warn' };
    return { text: 'text-danger', fill: 'bg-danger' };
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function TranslationDashboard() {
    const myId = localStorage.getItem('user_id') || '';

    // connection / camera state
    const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
    const [wsServerState,   setWsServerState]   = useState<WsServerState>('stopped');
    const [autoAddEnabled,  setAutoAddEnabled]  = useState(true);

    // recognition state
    const [currentWord,    setCurrentWord]    = useState('');
    const [confidence,     setConfidence]      = useState(0);
    const [isSigning,      setIsSigning]       = useState(false);
    const [translatedText, setTranslatedText]  = useState('');
    const [translatedTextEn, setTranslatedTextEn] = useState('');
    const [topPreds,       setTopPreds]        = useState<{ word: string; arabic: string; prob: number }[]>([]);
    const [landmarks,      setLandmarks]       = useState<LandmarkSet | null>(null);
    const [isSpeaking,     setIsSpeaking]      = useState(false);
    const [error,          setError]           = useState('');
    const [statusMsg,      setStatusMsg]       = useState('');

    // history
    const historyKey = myId ? `signai_translation_history_user_${myId}` : 'signai_translation_history';
    const [history, setHistory] = useState<HistoryEntry[]>(() => {
        try { return JSON.parse(localStorage.getItem(historyKey) || '[]'); } catch { return []; }
    });
    // The list is a slide-over at every width now. As a permanent 256px column it
    // was taking a sixth of the page away from the camera feed — and the feed is
    // what has to be big enough to see whether your hands are in frame.
    const [historyOpen, setHistoryOpen] = useState(false);

    // DOM refs
    const videoRef   = useRef<HTMLVideoElement>(null);
    const canvasRef  = useRef<HTMLCanvasElement>(null);   // capture canvas (hidden)
    const wsRef      = useRef<WebSocket | null>(null);
    const streamRef  = useRef<MediaStream | null>(null);
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const isProcessingRef = useRef(false);
    // Why the engine refused to start, as reported by the bridge. Held in a ref so
    // the socket's retry logic can quote it when it gives up: the socket itself
    // only ever knows that nothing answered on 8002, never the reason.
    const engineErrorRef = useRef('');

    // ── Sync history to localStorage AND Backend ──────────────────────────────
    useEffect(() => {
        localStorage.setItem(historyKey, JSON.stringify(history));
        if (wsRef.current?.readyState === WebSocket.OPEN) {
            // Note: UI history displays newest first, but grammar engine context expects chronological (oldest first).
            // We reverse the array to send the oldest items first to the backend.
            const chronologicalHistory = [...history].reverse();
            wsRef.current.send(JSON.stringify({
                type: 'sync_preserved',
                sentences_ar: chronologicalHistory.map(h => h.text),
                sentences_en: chronologicalHistory.map(h => h.englishText || '')
            }));
        }
    }, [history, historyKey, connectionState]);

    // ── Preload voices ────────────────────────────────────────────────────────
    useEffect(() => {
        if (window.speechSynthesis) {
            window.speechSynthesis.getVoices();
            window.speechSynthesis.onvoiceschanged = () => {
                window.speechSynthesis.getVoices();
            };
        }
    }, []);

    // ── Speak ─────────────────────────────────────────────────────────────────
    const speak = () => {
        if (!translatedText) return;

        window.speechSynthesis.cancel();
        if (isSpeaking) {
            if ((window as any).currAudio) {
                try {
                    (window as any).currAudio.pause();
                    (window as any).currAudio.currentTime = 0;
                } catch(e) {}
            }
            setIsSpeaking(false);
            return;
        }

        setIsSpeaking(true);

        // Use our local backend proxy to bypass Google's Referer block
        const url = `${SIGN_HTTP_BASE}/api/tts?text=${encodeURIComponent(translatedText)}`;
        const audio = new Audio(url);
        (window as any).currAudio = audio;

        audio.onplay = () => setIsSpeaking(true);
        audio.onended = () => setIsSpeaking(false);
        audio.onerror = () => {
            setIsSpeaking(false);
            // Absolute fallback to local synthesis if Google TTS is blocked
            const utt = new SpeechSynthesisUtterance(translatedText);
            utt.lang = 'ar-SA';
            window.speechSynthesis.speak(utt);
        };

        audio.play().catch(() => {
            setIsSpeaking(false);
            // Fallback if Audio API is blocked
            const utt = new SpeechSynthesisUtterance(translatedText);
            utt.lang = 'ar-SA';
            window.speechSynthesis.speak(utt);
        });
    };

    // ── Capture & send frame ──────────────────────────────────────────────────
    const captureAndSend = useCallback(() => {
        if (isProcessingRef.current) return;
        const video  = videoRef.current;
        const canvas = canvasRef.current;
        const ws     = wsRef.current;
        if (!video || !canvas || !ws || ws.readyState !== WebSocket.OPEN) return;
        if (video.readyState < 2 || video.videoWidth === 0) return; // Wait for video to be fully ready

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width  = 640;
        canvas.height = 480;
        // Send the mirrored frame to Python — this matches how
        // cv2.flip(frame, 1) works in the local realtime_recognizer.py!
        // The model was trained on mirrored landmarks!
        ctx.save();
        ctx.translate(640, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(video, 0, 0, 640, 480);
        ctx.restore();
        const b64 = canvas.toDataURL('image/jpeg', 0.6).split(',')[1];
        isProcessingRef.current = true;
        ws.send(JSON.stringify({ type: 'frame', data: b64 }));
    }, []);

    // ── WebSocket connect with retry ────────────────────────────────────────────
    const connectWebSocket = useCallback((retries = 5, delayMs = 2000) => {
        const attempt = (remaining: number) => {
            let willRetry = false;
            const ws = new WebSocket(SIGN_WS_URL);
            wsRef.current = ws;

            ws.onopen = () => {
                setConnectionState('connected');
                setStatusMsg('');
                isProcessingRef.current = false;
                if (intervalRef.current) clearInterval(intervalRef.current);
                intervalRef.current = setInterval(captureAndSend, 33); // 30 FPS to match realtime_recognizer.py and model training data
            };

            ws.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(ev.data);

                    if (msg.type === 'frame_result' || msg.type === 'error') {
                        isProcessingRef.current = false;
                    }

                    if (msg.type === 'status') {
                        setStatusMsg(msg.message || '');
                        return;
                    }

                    if (msg.type === 'frame_result') {
                        const fr = msg as FrameResult;
                        setLandmarks(prev => {
                            const pLeft = !!prev?.left_hand?.length;
                            const pRight = !!prev?.right_hand?.length;
                            const nLeft = !!fr.landmarks?.left_hand?.length;
                            const nRight = !!fr.landmarks?.right_hand?.length;
                            if (pLeft === nLeft && pRight === nRight) return prev;
                            return fr.landmarks || null;
                        });
                        setIsSigning(prev => prev === (fr.isSigning || false) ? prev : (fr.isSigning || false));

                        if (fr.prediction) {
                            const p = fr.prediction;
                            setCurrentWord(prev => prev === (p.arabic || p.word || '') ? prev : (p.arabic || p.word || ''));
                            setConfidence(prev => prev === p.confidence ? prev : p.confidence);

                            setTopPreds(prev => {
                                const newArray = p.topPredictions || [];
                                if (JSON.stringify(prev) === JSON.stringify(newArray)) return prev;
                                return newArray;
                            });

                            if (p.fullSentenceArabic !== undefined) {
                                setTranslatedText(prev => prev === p.fullSentenceArabic ? prev : p.fullSentenceArabic!);
                            }
                            if (p.fullSentenceEnglish !== undefined) {
                                setTranslatedTextEn(prev => prev === p.fullSentenceEnglish ? prev : p.fullSentenceEnglish!);
                            }
                            if (p.autoAddEnabled !== undefined) {
                                setAutoAddEnabled(prev => prev === p.autoAddEnabled ? prev : p.autoAddEnabled!);
                            }
                        } else {
                            setCurrentWord(prev => prev === '' ? prev : '');
                            setConfidence(prev => prev === 0 ? prev : 0);
                            setTopPreds(prev => prev.length === 0 ? prev : []);
                        }
                        return;
                    }

                    if (msg.type === 'error') setError(msg.message || 'Unknown error');
                } catch { /* ignore */ }
            };

            ws.onerror = () => {
                isProcessingRef.current = false;
                if (remaining > 0) {
                    willRetry = true;
                    setStatusMsg(`Starting AI engine… retrying in ${delayMs / 1000}s (${remaining} left)`);
                    setTimeout(() => attempt(remaining - 1), delayMs);
                } else {
                    // The bridge knows why the engine is not there; the socket only
                    // knows that it isn't. Prefer the bridge's reason when we have
                    // one — telling someone to start the api-server is wrong advice
                    // when the api-server is exactly what answered.
                    setError(engineErrorRef.current
                        || 'Could not connect to the recognition server. Make sure the api-server (port 3001) is running and try again.');
                    setConnectionState('disconnected');
                    setStatusMsg('');
                }
            };

            ws.onclose = () => {
                isProcessingRef.current = false;
                if (intervalRef.current) clearInterval(intervalRef.current);
                if (!willRetry) {
                    setConnectionState('disconnected');
                    setStatusMsg('');
                }
            };
        };

        attempt(retries);
    }, [captureAndSend]);

    // ── Start camera + auto-launch WS server ──────────────────────────────────
    const startCamera = useCallback(async () => {
        setConnectionState('connecting');
        setError('');
        setStatusMsg('Starting camera…');
        setCurrentWord('');
        setConfidence(0);
        setTranslatedText('');
        setLandmarks(null);
        setTopPreds([]);
        setHistory([]); // Wipe the visual history so grammar engine starts entirely fresh

        try {
            // ── Get camera stream first ──
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
            });
            streamRef.current = stream;
            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                await videoRef.current.play();
            }

            // ── Auto-launch the Python WS server via api-bridge if not running ──
            if (wsServerState !== 'running') {
                setWsServerState('starting');
                setStatusMsg('Launching AI engine…');
                engineErrorRef.current = '';
                try {
                    const res  = await fetch(`${SIGN_HTTP_BASE}/api/start-ws-server`, { method: 'POST' });
                    const data = await res.json().catch(() => ({}));
                    if (data.status === 'running' || data.status === 'already_running') {
                        setWsServerState('running');
                    } else {
                        setWsServerState('error');
                        engineErrorRef.current = data.message
                            || 'The recognition engine did not start. Check the api-server log for its output.';
                    }
                } catch {
                    // api-bridge not available — still try direct WS connection below
                    setWsServerState('error');
                    engineErrorRef.current = 'The API bridge on port 3001 did not answer, so the '
                        + 'recognition engine could not be started.';
                }
            }

            // ── Connect WebSocket (retries handle the server warm-up delay) ──
            setStatusMsg('Connecting to AI engine…');
            connectWebSocket(6, 3000);

        } catch (err: any) {
            const msg = err.message || '';
            if (msg.includes('Permission denied') || err.name === 'NotAllowedError') {
                setError('Camera access denied by browser. Please allow camera permissions in your browser settings (usually a lock icon in the URL bar) and try again.');
            } else {
                setError(msg || 'Failed to access camera.');
            }
            setConnectionState('disconnected');
            setStatusMsg('');
        }
    }, [captureAndSend, connectWebSocket, wsServerState]);

    // ── Stop camera ────────────────────────────────────────────────────────────
    const stopCamera = useCallback(() => {
        if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
        if (wsRef.current)       { wsRef.current.close(); wsRef.current = null; }
        if (streamRef.current)   { streamRef.current.getTracks().forEach(t => t.stop()); streamRef.current = null; }
        if (videoRef.current)    { videoRef.current.srcObject = null; }
        setConnectionState('disconnected');
        setCurrentWord(''); setConfidence(0); setIsSigning(false);
        setLandmarks(null); setTopPreds([]);
        setTranslatedText('');
        setTranslatedTextEn('');
    }, []);

    // ── Cleanup on unmount ─────────────────────────────────────────────────────
    // This is also what releases the camera on sign-out: the header's logout
    // navigates away, React unmounts this page, and the tracks stop here.
    useEffect(() => {
        return () => {
            if (intervalRef.current) clearInterval(intervalRef.current);
            if (wsRef.current)       wsRef.current.close();
            if (streamRef.current)   streamRef.current.getTracks().forEach(t => t.stop());
        };
    }, []);

    // ── Sentence controls, each backed by a message the engine understands ─────
    const send = (type: string) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type }));
        }
    };
    const toggleAutoAdd = () => {
        send('toggle_auto_add');
        setAutoAddEnabled(p => !p);
    };
    const preserveSentence = () => {
        if (translatedText) {
            setHistory(prev => [{
                id: Date.now().toString(),
                text: translatedText,
                englishText: translatedTextEn,
                timestamp: new Date().toISOString(),
            }, ...prev]);
        }
        send('clear_sentence');
        setTranslatedText('');
        setTranslatedTextEn('');
    };
    const clearSentence = () => {
        send('clear_sentence');
        setTranslatedText('');
    };

    const live = connectionState === 'connected';
    const conf = band(confidence);

    /* ── Preserved sentences ──
       Named for what it is: the list is wiped when the camera starts, so the
       grammar engine builds its context from scratch. Calling it "History"
       promised something durable that it was never going to be. */
    const historyList = history.length === 0 ? (
        <p className="px-2 py-3 text-body-sm text-ink-3">
            Sentences you preserve appear here. Starting the camera clears them.
        </p>
    ) : (
        <ul className="space-y-1">
            {history.map(h => (
                <li
                    key={h.id}
                    className="flex items-center gap-1 rounded-xl bg-surface px-2 py-1.5"
                >
                    <HistoryIcon size={15} aria-hidden="true" className="shrink-0 text-ink-3" />
                    <span className="flex-1 min-w-0 truncate text-body-sm text-ink-2" dir="auto">
                        {h.text}
                    </span>
                    {/* Always in the tree, not revealed on hover: a hover-only
                        control does not exist on a touch screen or to a keyboard. */}
                    <IconButton
                        label={`Remove “${h.text}”`}
                        onClick={() => setHistory(prev => prev.filter(item => item.id !== h.id))}
                        className="shrink-0 hover:text-danger"
                    >
                        <Delete size={15} aria-hidden="true" />
                    </IconButton>
                </li>
            ))}
        </ul>
    );

    return (
        <PageShell
            fullHeight
            footer={false}
            contained={false}
            className="flex flex-col gap-4 px-4 sm:px-6 lg:px-8 pt-3 pb-4 sm:pb-6"
        >
            {/* ── Camera + panels ── */}
            <div className="flex-1 flex flex-col gap-3 min-h-0 min-w-0">
                {/* Wraps rather than squeezing: with the camera live this row holds
                    three things (the mode switcher, Stop camera, This session), which
                    at 375px is about 120px more than fits. Wrapping drops the two
                    buttons onto a second line; shrinking would clip the mode
                    switcher's labels, and neither button may be the one that gets
                    cut off. */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0">
                    <h1 className="sr-only">Sign to text</h1>
                    <TranslationModes />
                    <div className="flex items-center gap-2 shrink-0">
                        {live && (
                            /* `danger` is the swept pill in the destructive colour,
                               which is what this always wanted to be: it was already
                               a danger hairline with a danger label, and the only
                               thing it lacked was the flood. It sits on the page
                               surface, not on the video stage, so the hollow rest
                               state is legible here. */
                            <Button variant="danger" onClick={stopCamera}>
                                <StopCircle size={16} aria-hidden="true" />
                                Stop camera
                            </Button>
                        )}
                        {/* The count is on the button rather than in a heading
                            elsewhere, because it is the only thing that tells you
                            pressing Save did anything now that the list is behind
                            a slide-over.

                            `subtle` rather than the swept default, and deliberately:
                            this row can hold Stop camera at the same time, and two
                            controls that both flood is two controls both claiming to
                            be the action. It is also a disclosure, not an action —
                            it opens a drawer. */}
                        <Button
                            variant="subtle"
                            onClick={() => setHistoryOpen(true)}
                            aria-haspopup="dialog"
                            aria-expanded={historyOpen}
                            className="shrink-0"
                        >
                            <HistoryIcon size={16} aria-hidden="true" />
                            <span className="hidden sm:inline">This session</span>
                            {history.length > 0 && (
                                <span className="nums text-ink-3">{history.length}</span>
                            )}
                        </Button>
                    </div>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="flex items-start gap-2.5 shrink-0 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-body-sm text-danger"
                    >
                        <ErrorIcon size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span className="flex-1">{error}</span>
                        <IconButton label="Dismiss this error" onClick={() => setError('')} className="-my-1.5 -mr-2 shrink-0">
                            <Close size={16} aria-hidden="true" />
                        </IconButton>
                    </div>
                )}

                {statusMsg && !error && (
                    <div
                        role="status"
                        className="flex items-center gap-2.5 shrink-0 rounded-xl border border-info/30 bg-info/10 px-4 py-2.5 text-body-sm text-info"
                    >
                        <ProgressActivity size={16} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" style={{ animationDuration: '2s' }} />
                        <span>{statusMsg}</span>
                    </div>
                )}

                {/* `data-reveal-watch`: the recognition column to the right of the
                    camera does not exist until `getUserMedia` and the socket
                    handshake have both succeeded, which is seconds after the route
                    reveal has finished — so it used to appear beside the feed with
                    no entrance at all, the one hard cut left on this page. Watched,
                    it arrives the way every other block does. */}
                <div data-reveal-watch className="flex-1 flex flex-col lg:flex-row gap-3 min-h-0">
                    {/* ── Camera feed ──
                        Same dark stage colour as the skeleton players, so the two
                        translation directions read as one surface. It is fixed rather
                        than tokenised: a camera feed is dark in both themes, which is
                        why every overlay below uses literal white. */}
                    <div
                        className="flex-1 relative min-h-0 rounded-2xl border border-line overflow-hidden"
                        style={{ backgroundColor: STAGE_BG }}
                    >
                        {/* Connection pill. The label is a word, not just the dot colour. */}
                        <div className="absolute top-3 left-3 z-10 flex items-center gap-2 rounded-full bg-black/50 backdrop-blur-sm px-3 py-1.5">
                            <span
                                aria-hidden="true"
                                className={`w-1.5 h-1.5 rounded-full ${
                                    live ? 'bg-red-400 animate-pulse motion-reduce:animate-none'
                                        : connectionState === 'connecting' ? 'bg-amber-300 animate-pulse motion-reduce:animate-none'
                                        : 'bg-white/40'
                                }`}
                            />
                            <span className="text-micro font-semibold uppercase tracking-wider text-white/90">
                                {live ? 'Live' : connectionState === 'connecting' ? 'Connecting…' : 'Camera off'}
                            </span>
                        </div>

                        {isSigning && live && (
                            <div className="absolute top-3 right-3 z-10 flex items-center gap-2 rounded-full bg-emerald-500/25 backdrop-blur-sm px-3 py-1.5">
                                <Gesture size={14} aria-hidden="true" className="text-emerald-200" />
                                <span className="text-micro font-semibold text-emerald-100">Signing detected</span>
                            </div>
                        )}

                        {connectionState === 'disconnected' ? (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 px-6 text-center">
                                {wsServerState === 'stopped' && (
                                    <>
                                        <span className="flex items-center justify-center w-20 h-20 rounded-full bg-white/[0.06] border border-white/10">
                                            <VideocamOff size={34} aria-hidden="true" className="text-white/50" />
                                        </span>
                                        <div>
                                            <h2 className="text-hero font-semibold tracking-tight text-white">Ready to translate</h2>
                                            <p className="mt-1.5 text-body-sm text-white/70 max-w-sm">
                                                Start the camera to launch the recogniser and sign in front of it.
                                            </p>
                                        </div>
                                        {/* `solid`, and the two on this stage are the
                                            only buttons on the site that are not the
                                            swept pill. The swept pill rests as a
                                            hairline with `text-accent`, and this is a
                                            near-black video surface: #2563EB on black
                                            is about 2.6:1, so the label would be the
                                            thing you cannot read. A filled accent
                                            with `on-accent` text is legible on any
                                            ground, which is what an overlay control
                                            needs. Routed through `Button` rather than
                                            hand-rolled — it used to be a bare
                                            `<button>` with its own class list, which
                                            is why it had no focus ring, no press and
                                            no reduced-motion behaviour. */}
                                        <Button variant="solid" size="lg" onClick={startCamera}>
                                            <Videocam size={18} aria-hidden="true" />
                                            Start camera
                                        </Button>
                                    </>
                                )}

                                {wsServerState === 'starting' && (
                                    <>
                                        <span className="flex items-center justify-center w-16 h-16 rounded-full bg-accent/20 border border-accent/40 animate-pulse motion-reduce:animate-none">
                                            <SmartToy size={28} aria-hidden="true" className="text-white" />
                                        </span>
                                        <p className="text-body-sm font-medium text-white/80">
                                            Loading the recognition model… this takes 10–30 seconds.
                                        </p>
                                    </>
                                )}

                                {wsServerState === 'running' && (
                                    <>
                                        <span className="inline-flex items-center gap-2 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-4 py-2">
                                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse motion-reduce:animate-none" />
                                            <span className="text-micro font-semibold text-emerald-200">Recogniser ready</span>
                                        </span>
                                        {/* Same control, same reasoning as the `stopped`
                                            branch above. The old pair differed only in
                                            horizontal padding (px-7 vs px-8), which was
                                            drift rather than intent. */}
                                        <Button variant="solid" size="lg" onClick={startCamera}>
                                            <Videocam size={18} aria-hidden="true" />
                                            Start camera
                                        </Button>
                                    </>
                                )}

                                {wsServerState === 'error' && (
                                    <>
                                        <span className="flex items-center justify-center w-16 h-16 rounded-full bg-red-500/15 border border-red-400/30">
                                            <ErrorIcon size={28} aria-hidden="true" className="text-red-300" />
                                        </span>
                                        <p className="text-body-sm font-medium text-red-200">
                                            The recogniser did not start.
                                        </p>
                                        {/* `solid` for the same reason as Start camera:
                                            near-black ground, so the swept pill's
                                            accent-on-dark rest state would be the
                                            unreadable part. The recovery from an error
                                            is the one thing on this screen worth
                                            pointing at, so it gets the filled pill
                                            rather than the white hairline it had. */}
                                        <Button variant="solid" onClick={() => setWsServerState('stopped')}>
                                            Try again
                                        </Button>
                                    </>
                                )}
                            </div>
                        ) : (
                            <>
                                <video
                                    ref={videoRef}
                                    className="absolute inset-0 w-full h-full object-contain"
                                    style={{ transform: 'scaleX(-1)' }}
                                    playsInline
                                    muted
                                />

                                {/* Sentence being built, over the feed. */}
                                <div className="absolute bottom-3 left-3 right-3 z-10 flex justify-center">
                                    <div className="max-w-xl rounded-2xl bg-black/65 backdrop-blur-md px-4 py-3 text-center">
                                        {translatedText ? (
                                            <>
                                                <p className="text-2xl font-semibold leading-tight text-white" dir="rtl">
                                                    {translatedText}
                                                </p>
                                                <div className="flex flex-wrap items-center justify-center gap-1 mt-1.5">
                                                    <SentenceButton
                                                        onClick={toggleAutoAdd}
                                                        pressed={autoAddEnabled}
                                                        icon={autoAddEnabled
                                                            ? <CheckCircle size={15} aria-hidden="true" />
                                                            : <RadioButtonUnchecked size={15} aria-hidden="true" />}
                                                    >
                                                        Auto add
                                                    </SentenceButton>
                                                    <SentenceButton onClick={preserveSentence} icon={<Save size={15} aria-hidden="true" />}>
                                                        Preserve
                                                    </SentenceButton>
                                                    <SentenceButton onClick={() => send('delete_last_word')} icon={<Backspace size={15} aria-hidden="true" />}>
                                                        Delete word
                                                    </SentenceButton>
                                                    <SentenceButton onClick={clearSentence} icon={<Delete size={15} aria-hidden="true" />}>
                                                        Clear all
                                                    </SentenceButton>
                                                </div>
                                            </>
                                        ) : (
                                            <p className="text-body-sm text-white/70">
                                                Start signing — the sentence will appear here.
                                            </p>
                                        )}
                                    </div>
                                </div>
                            </>
                        )}
                    </div>

                    {/* ── Recognition panel ── */}
                    {live && (
                        /* Watched as well as its parent: this column is itself a late
                           arrival, and "Top candidates" below is later still — it
                           appears on the first frame the model answers with more than
                           one guess. A watched container inside a watched container is
                           handed down rather than revealed as one slab. */
                        <div data-reveal-watch className="flex flex-col gap-3 shrink-0 w-full lg:w-72">
                            <section className="rounded-2xl bg-card border border-line p-4">
                                <h2 className="mb-3 text-micro font-semibold uppercase tracking-wider text-ink-3">
                                    Current detection
                                </h2>
                                {currentWord ? (
                                    <>
                                        <p className="mb-3 text-center text-3xl font-semibold text-ink" dir="rtl" aria-live="polite">
                                            {currentWord}
                                        </p>
                                        <div className="flex justify-between text-micro mb-1">
                                            <span className="text-ink-3">Confidence</span>
                                            <span className={`font-semibold nums ${conf.text}`}>
                                                {Math.round(confidence * 100)}%
                                            </span>
                                        </div>
                                        <div
                                            role="progressbar"
                                            aria-label="Detection confidence"
                                            aria-valuenow={Math.round(confidence * 100)}
                                            aria-valuemin={0}
                                            aria-valuemax={100}
                                            className="h-2 rounded-full bg-surface overflow-hidden"
                                        >
                                            <div
                                            className={`h-full origin-left rounded-full transition-transform duration-200 ease-soft ${conf.fill}`}
                                            style={{ transform: `scaleX(${confidence})` }}
                                            />
                                        </div>
                                    </>
                                ) : (
                                    <div className="flex flex-col items-center gap-2 py-3 text-center">
                                        <Gesture size={26} aria-hidden="true" className="text-ink-faint" />
                                        <p className="text-body-sm text-ink-3">Make a sign…</p>
                                    </div>
                                )}
                            </section>

                            {topPreds.length > 0 && (
                                <section className="rounded-2xl bg-card border border-line p-4 min-h-0 overflow-hidden">
                                    <h2 className="mb-3 text-micro font-semibold uppercase tracking-wider text-ink-3">
                                        Top candidates
                                    </h2>
                                    <ol className="space-y-2">
                                        {topPreds.slice(0, 5).map((p, i) => (
                                            <li key={i} className="flex items-center gap-2">
                                                <span className="w-3 shrink-0 text-micro text-ink-3 nums">{i + 1}</span>
                                                <span className="flex-1 min-w-0">
                                                    <span className="flex justify-between gap-2 mb-1">
                                                        <span className="truncate text-body-sm font-medium text-ink-2" dir="auto">
                                                            {p.arabic || p.word}
                                                        </span>
                                                        <span className="shrink-0 text-micro text-ink-3 nums">
                                                            {Math.round(p.prob * 100)}%
                                                        </span>
                                                    </span>
                                                    <span className="block h-1 rounded-full bg-surface overflow-hidden">
                                                        <span
                                                            className="block h-full origin-left rounded-full bg-accent transition-transform duration-200 ease-soft"
                                                            style={{ transform: `scaleX(${p.prob})` }}
                                                        />
                                                    </span>
                                                </span>
                                            </li>
                                        ))}
                                    </ol>
                                </section>
                            )}

                            {/* Hand presence. The recogniser reports the mirrored frame,
                                so its `right_hand` is the hand on the user's left. */}
                            <section className="rounded-2xl bg-card border border-line px-4 py-3">
                                <h2 className="sr-only">Hand tracking</h2>
                                <div className="flex items-center justify-around text-center">
                                    <HandFlag on={!!landmarks?.right_hand?.length} label="Left hand" />
                                    <div className="flex flex-col items-center gap-1">
                                        <BackHand size={18} aria-hidden="true" className={isSigning ? 'text-success' : 'text-ink-faint'} />
                                        <span className="text-micro text-ink-3">{isSigning ? 'Signing' : 'Idle'}</span>
                                    </div>
                                    <HandFlag on={!!landmarks?.left_hand?.length} label="Right hand" />
                                </div>
                            </section>
                        </div>
                    )}
                </div>

                {/* ── Output bar ── */}
                <div className="shrink-0 flex items-center gap-2 rounded-2xl bg-card border border-line p-2.5">
                    <p
                        className={`flex-1 min-w-0 px-2 text-body-sm ${translatedText ? 'font-medium text-ink' : 'text-ink-3'}`}
                        dir={translatedText ? 'rtl' : 'ltr'}
                    >
                        {translatedText || 'The translated sentence will appear here.'}
                    </p>
                    <IconButton
                        label={isSpeaking ? 'Stop reading aloud' : 'Read the sentence aloud'}
                        onClick={speak}
                        disabled={!translatedText}
                        className={isSpeaking ? 'text-accent bg-accent/10' : ''}
                    >
                        {isSpeaking
                            ? <StopCircle size={18} aria-hidden="true" />
                            : <VolumeUp size={18} aria-hidden="true" />}
                    </IconButton>
                </div>
            </div>

            {/* Hidden capture canvas */}
            <canvas ref={canvasRef} className="hidden" />

            <Drawer
                open={historyOpen}
                onClose={() => setHistoryOpen(false)}
                title="This session"
                footer={
                    history.length > 0 ? (
                        <button
                            type="button"
                            onClick={() => setHistory([])}
                            className="flex items-center gap-2.5 w-full rounded-xl px-3 min-h-11 text-body-sm text-ink-2 hover:bg-surface hover:text-danger transition-colors duration-200 cursor-pointer"
                        >
                            <Delete size={16} aria-hidden="true" />
                            Clear the list
                        </button>
                    ) : undefined
                }
            >
                {historyList}
            </Drawer>
        </PageShell>
    );
}

/**
 * One of the four sentence controls over the camera feed. Fixed light colours
 * rather than page tokens, because this sits on the video in both themes.
 *
 * Deliberately not the site's swept `Button`. Two of these four are toggles that
 * hold a pressed state, and the swept pill has nowhere to show one — its resting
 * appearance is the hairline and its lit appearance is a transient hover, so a
 * latched state would either be invisible or would read as permanently hovered.
 * They also sit directly on the feed, where accent-on-video fails contrast.
 */
function SentenceButton({
    onClick,
    children,
    icon,
    pressed,
}: {
    onClick: () => void;
    children: React.ReactNode;
    icon: React.ReactNode;
    pressed?: boolean;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 min-h-11 text-micro font-medium transition-colors duration-200 cursor-pointer ${
                pressed ? 'text-emerald-200 bg-emerald-500/15' : 'text-white/80 hover:text-white hover:bg-white/10'
            }`}
        >
            {icon}
            {children}
        </button>
    );
}

/** Presence light for one hand — colour plus a word, never colour alone. */
function HandFlag({ on, label }: { on: boolean; label: string }) {
    return (
        <div className="flex flex-col items-center gap-1">
            <span aria-hidden="true" className={`w-3 h-3 rounded-full ${on ? 'bg-accent' : 'bg-ink-faint'}`} />
            <span className="text-micro text-ink-3">
                {label}
                <span className="sr-only">{on ? ': tracked' : ': not visible'}</span>
            </span>
        </div>
    );
}
