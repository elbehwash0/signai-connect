import { useState, useRef, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar';
import api from '../api';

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

// ─── MediaPipe hand connections ───────────────────────────────────────────────
const HAND_CONNECTIONS = [
    [0,1],[1,2],[2,3],[3,4],
    [0,5],[5,6],[6,7],[7,8],
    [0,9],[9,10],[10,11],[11,12],
    [0,13],[13,14],[14,15],[15,16],
    [0,17],[17,18],[18,19],[19,20],
    [5,9],[9,13],[13,17],
];
const POSE_CONNECTIONS = [
    [11,12],[11,13],[13,15],[12,14],[14,16],
    [11,23],[12,24],[23,24],[23,25],[24,26],[25,27],[26,28],
];

const AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];



// ─── Component ────────────────────────────────────────────────────────────────
export default function TranslationDashboard() {
    const navigate = useNavigate();
    const myId         = localStorage.getItem('user_id') || '';
    const userName     = localStorage.getItem('user_name') || 'User';
    const profilePicture = localStorage.getItem('profile_picture') || '';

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

    // profile
    const [showProfileMenu, setShowProfileMenu] = useState(false);
    const [currentName, setCurrentName] = useState(userName);
    const [currentPic,  setCurrentPic]  = useState(profilePicture);

    // history
    const historyKey = myId ? `signai_translation_history_user_${myId}` : 'signai_translation_history';
    const [history, setHistory] = useState<HistoryEntry[]>(() => {
        try { return JSON.parse(localStorage.getItem(historyKey) || '[]'); } catch { return []; }
    });

    // DOM refs
    const videoRef   = useRef<HTMLVideoElement>(null);
    const canvasRef  = useRef<HTMLCanvasElement>(null);   // capture canvas (hidden)
    const wsRef      = useRef<WebSocket | null>(null);
    const streamRef  = useRef<MediaStream | null>(null);
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const isProcessingRef = useRef(false);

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

    // ── Load profile ──────────────────────────────────────────────────────────
    useEffect(() => {
        if (!myId) return;
        api.get(`/users/${myId}/profile/`)
            .then(res => {
                setCurrentName(res.data.userName);
                setCurrentPic(res.data.userAvatar);
                localStorage.setItem('user_name', res.data.userName);
                localStorage.setItem('profile_picture', res.data.userAvatar);
            })
            .catch(() => {});
    }, [myId]);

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
        const url = `http://localhost:3001/api/tts?text=${encodeURIComponent(translatedText)}`;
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
            const ws = new WebSocket('ws://localhost:8002');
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
                    setError('Could not connect to the recognition server. Make sure the api-server (port 3001) is running and try again.');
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
                try {
                    const res  = await fetch('http://localhost:3001/api/start-ws-server', { method: 'POST' });
                    const data = await res.json();
                    if (data.status === 'running' || data.status === 'already_running') {
                        setWsServerState('running');
                    } else {
                        setWsServerState('error');
                    }
                } catch {
                    // api-bridge not available — still try direct WS connection below
                    setWsServerState('error');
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
    useEffect(() => {
        return () => {
            if (intervalRef.current) clearInterval(intervalRef.current);
            if (wsRef.current)       wsRef.current.close();
            if (streamRef.current)   streamRef.current.getTracks().forEach(t => t.stop());
        };
    }, []);



    // ── Auth helpers ──────────────────────────────────────────────────────────
    const handleLogout = () => {
        stopCamera();
        ['access_token','refresh_token','user_role','user_name','profile_picture'].forEach(k => localStorage.removeItem(k));
        navigate('/login');
    };
    const handleSaveName = async () => {
        if (!currentName.trim()) return;
        const parts = currentName.trim().split(/\s+/);
        try {
            const res = await api.put('/users/update-profile/', { first_name: parts[0] || 'User', last_name: parts.slice(1).join(' ') || '' });
            localStorage.setItem('user_name', res.data.full_name);
            setCurrentName(res.data.full_name);
        } catch {}
    };
    const handleDeleteHistory = async (id: string) => {
        try {
            await api.delete(`/users/${myId}/translation-history/${id}`);
            if (wsRef.current?.readyState === WebSocket.OPEN) {
                wsRef.current.send(JSON.stringify({ type: 'suppress_predictions' }));
            }
            setHistory(prev => prev.filter(h => h.id !== id));
        } catch {}
    };
    const handleSelectPreset = async (url: string) => {
        setCurrentPic(url);
        try { const res = await api.put('/users/update-profile/', { profile_picture: url }); setCurrentPic(res.data.profile_picture); } catch {}
    };
    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onloadend = async () => {
            const result = reader.result as string;
            setCurrentPic(result);
            try { const res = await api.put('/users/update-profile/', { profile_picture: result }); setCurrentPic(res.data.profile_picture); } catch {}
        };
        reader.readAsDataURL(file);
    };

    // ── Render ────────────────────────────────────────────────────────────────
    return (
        <div className="bg-[#06060b] text-[#F0F0F8]  antialiased h-screen flex overflow-hidden">

            {/* ── Top Header ── */}
            <header className="fixed top-0 left-0 w-full z-50 flex justify-between items-center px-6 h-16 bg-[#06060b]/80 backdrop-blur-md shadow-sm border-b border-white/[0.06]">
                <span className="text-xl font-black text-[#6C5CE7]">Arabic SignAI</span>

                {/* Mode toggle */}
                <div className="flex bg-[#14141f] rounded-full p-1 border border-white/[0.06]">
                    <button className="px-6 py-1.5 rounded-full bg-[#6C5CE7] text-white font-semibold text-sm flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px]">videocam</span>
                        Sign to Text
                    </button>
                    <button onClick={() => navigate('/text-to-sign')} className="px-6 py-1.5 rounded-full text-[#8888A0] hover:text-[#F0F0F8] font-semibold text-sm flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px]">record_voice_over</span>
                        Text to Sign
                    </button>
                </div>

                {/* Right controls */}
                <div className="flex items-center gap-3">
                    <button onClick={() => navigate('/contact')} className="text-[#8888A0] hover:text-[#F0F0F8] p-2 rounded-full transition-all">
                        <span className="material-symbols-outlined">help_outline</span>
                    </button>
                    <div className="relative">
                        <UserAvatar url={currentPic} name={currentName} userId={myId} className="size-8 border-2 border-white/[0.06] cursor-pointer" onClick={() => setShowProfileMenu(p => !p)} />
                        {showProfileMenu && (
                            <div className="absolute right-0 mt-3 w-80 rounded-2xl border border-white/[0.06] bg-[#0d0d14] shadow-2xl p-6 z-50 flex flex-col items-center">
                                <div className="relative group mb-4">
                                    <UserAvatar url={currentPic} name={currentName} userId={myId} className="size-20 border-4 border-white/[0.06] text-3xl font-bold" />
                                    <label className="absolute bottom-0 right-0 p-1.5 bg-[#6C5CE7] hover:bg-blue-600 text-white rounded-full border border-white/[0.06] cursor-pointer shadow-md transition-colors flex items-center justify-center">
                                        <span className="material-symbols-outlined text-[16px]">edit</span>
                                        <input type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
                                    </label>
                                </div>
                                <div className="w-full text-center mb-4">
                                    <input type="text" value={currentName} onChange={e => setCurrentName(e.target.value)} onBlur={handleSaveName} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                                        className="w-full text-center text-lg font-bold bg-transparent border-b border-transparent hover:border-slate-700 focus:border-[#6C5CE7] focus:outline-none px-2 py-0.5" />
                                </div>
                                <div className="w-full border-t border-white/[0.06] pt-4 mb-4">
                                    <p className="text-xs font-semibold text-[#8888A0] mb-2 text-left">Choose preset avatar</p>
                                    <div className="flex justify-center gap-2">
                                        {AVATARS.map((url, i) => <UserAvatar key={i} url={url} name={currentName} userId={i} className="size-8 cursor-pointer border border-slate-700 hover:scale-110 transition-all" onClick={() => handleSelectPreset(url)} />)}
                                    </div>
                                </div>
                                <div className="w-full flex flex-col gap-2 border-t border-white/[0.06] pt-4">
                                    {(localStorage.getItem('user_role')?.toUpperCase() === 'ADMIN' || localStorage.getItem('user_role')?.toUpperCase() === 'SUPER_ADMIN') && (
                                        <button onClick={() => navigate('/admin')} className="w-full py-2 bg-[#6C5CE7]/10 hover:bg-[#6C5CE7]/20 text-[#2b6cee] font-semibold rounded-lg text-sm transition-colors">Admin Dashboard</button>
                                    )}
                                    <button onClick={() => setShowProfileMenu(false)} className="w-full py-2 bg-slate-800 hover:bg-white/[0.06] text-slate-200 font-semibold rounded-lg text-sm">Done</button>
                                    <button onClick={handleLogout} className="w-full py-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 font-semibold rounded-lg text-sm">Log Out</button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </header>

            {/* ── Left Sidebar (history) ── */}
            <nav className="fixed left-0 top-0 h-full flex flex-col pt-20 pb-6 z-40 bg-[#0d0d14] w-64 border-r border-white/[0.06] text-sm font-medium">
                <div className="flex-1 overflow-y-auto px-2 space-y-1">
                    <div className="px-4 py-2 text-[10px] font-bold text-[#8888A0] uppercase tracking-wider mb-2">History</div>
                    {history.length === 0 && (
                        <p className="px-4 py-3 text-xs text-[#8888A0] text-center italic">No saved translations.</p>
                    )}
                    {history.map(h => (
                        <div key={h.id} className="group flex items-center justify-between text-[#8888A0] bg-slate-800/50 rounded-lg px-4 py-3">
                            <div className="flex items-center gap-3 overflow-hidden">
                                <span className="material-symbols-outlined text-xl flex-shrink-0">history</span>
                                <span className="truncate">{h.text}</span>
                            </div>
                            <button onClick={() => setHistory(prev => prev.filter(item => item.id !== h.id))} className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-300 transition-opacity flex-shrink-0 ml-2">
                                <span className="material-symbols-outlined text-sm">delete</span>
                            </button>
                        </div>
                    ))}
                </div>
                <div className="px-2 mt-auto pt-4 border-t border-white/[0.06] space-y-1">
                    <button onClick={() => navigate('/dashboard')} className="flex items-center gap-3 text-[#8888A0] hover:text-[#F0F0F8] hover:bg-white/[0.04] rounded-lg px-4 py-3 transition-all w-full text-left">
                        <span className="material-symbols-outlined">dashboard</span><span>Dashboard</span>
                    </button>
                    <button onClick={() => navigate('/contact')} className="flex items-center gap-3 text-[#8888A0] hover:text-[#F0F0F8] hover:bg-white/[0.04] rounded-lg px-4 py-3 transition-all w-full text-left">
                        <span className="material-symbols-outlined">contact_support</span><span>Support</span>
                    </button>
                </div>
            </nav>

            {/* ── Main Content ── */}
            <main className="flex-1 ml-64 pt-16 flex flex-col h-full overflow-hidden">
                <div className="flex-1 flex flex-col px-6 pb-6 pt-4 gap-4 overflow-hidden">

                    {/* Error banner */}
                    {error && (
                        <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm flex-shrink-0">
                            <span className="material-symbols-outlined text-lg">error</span>
                            <span className="flex-1">{error}</span>
                            <button onClick={() => setError('')}><span className="material-symbols-outlined text-lg opacity-60 hover:opacity-100">close</span></button>
                        </div>
                    )}

                    {/* Status message */}
                    {statusMsg && !error && (
                        <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-300 text-sm flex-shrink-0">
                            <span className="material-symbols-outlined text-lg animate-spin" style={{ animationDuration: '2s' }}>progress_activity</span>
                            <span>{statusMsg}</span>
                        </div>
                    )}

                    {/* ── Camera + Side Panel ── */}
                    <div className="flex-1 flex gap-4 min-h-0">

                        {/* ── Camera Feed ── */}
                        <div className="flex-1 bg-[#0d0d14] rounded-xl border border-white/[0.06] overflow-hidden relative flex flex-col shadow-sm">

                            {/* Status pill */}
                            <div className="absolute top-4 left-4 z-10 flex items-center gap-2 bg-[#0d0d14]/80 backdrop-blur-sm px-3 py-1.5 rounded-full border border-white/[0.06]">
                                <div className={`w-2 h-2 rounded-full ${connectionState === 'connected' ? 'bg-red-500 animate-pulse' : connectionState === 'connecting' ? 'bg-amber-400 animate-pulse' : 'bg-[#8c90a0]'}`} />
                                <span className="text-[10px] font-bold text-[#F0F0F8] uppercase tracking-widest">
                                    {connectionState === 'connected' ? 'Live' : connectionState === 'connecting' ? 'Connecting…' : 'Camera Off'}
                                </span>
                            </div>

                            {/* Signing badge */}
                            {isSigning && connectionState === 'connected' && (
                                <div className="absolute top-4 left-28 z-10 flex items-center gap-2 bg-green-500/20 px-3 py-1.5 rounded-full border border-green-500/30">
                                    <span className="material-symbols-outlined text-sm text-green-400">gesture</span>
                                    <span className="text-xs text-green-400 font-medium">Signing detected</span>
                                </div>
                            )}

                            {/* Stop button */}
                            {connectionState !== 'disconnected' && (
                                <div className="absolute top-4 right-4 z-10">
                                    <button onClick={stopCamera} className="flex items-center gap-2 px-3 py-1.5 bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold rounded-full hover:bg-red-500/20 transition-colors">
                                        <span className="material-symbols-outlined text-sm">stop_circle</span>Stop
                                    </button>
                                </div>
                            )}

                            {/* Camera area */}
                            <div className="flex-1 w-full relative bg-[#06060b]">
                                {connectionState === 'disconnected' ? (
                                    /* ── Offline state ── */
                                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-6">
                                        {/* Camera launch prompt */}
                                        {wsServerState === 'stopped' && (
                                            <div className="flex flex-col items-center gap-4 text-center">
                                                <div className="relative">
                                                    <div className="absolute inset-0 rounded-full bg-[#6C5CE7]/20 blur-2xl scale-150 animate-pulse" />
                                                    <div className="relative size-24 rounded-full bg-[#0d0d14] border-2 border-white/[0.06] flex items-center justify-center">
                                                        <span className="material-symbols-outlined text-5xl text-[#8888A0]" style={{ fontVariationSettings: "'FILL' 1" }}>videocam_off</span>
                                                    </div>
                                                </div>
                                                <div>
                                                    <h2 className="text-xl font-black text-white mb-1">Ready to Translate</h2>
                                                    <p className="text-sm text-[#8888A0] mb-1">Click below to start your camera and launch the AI engine.</p>
                                                </div>
                                                <div className="flex flex-col items-center gap-3">
                                                    <button onClick={startCamera}
                                                        className="flex items-center gap-3 px-8 py-3 bg-[#6C5CE7] hover:bg-[#3d7af5] text-white font-bold rounded-xl shadow-[0_0_30px_rgba(43,108,238,0.4)] hover:shadow-[0_0_50px_rgba(43,108,238,0.6)] transition-all active:scale-95">
                                                        <span className="material-symbols-outlined text-xl" style={{ fontVariationSettings: "'FILL' 1" }}>videocam</span>
                                                        Start Camera
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                        {wsServerState === 'starting' && (
                                            <div className="flex flex-col items-center gap-4">
                                                <div className="size-16 rounded-full bg-violet-500/20 border border-violet-500/40 flex items-center justify-center animate-pulse">
                                                    <span className="material-symbols-outlined text-3xl text-[#6C5CE7]">smart_toy</span>
                                                </div>
                                                <p className="text-sm text-violet-300 font-medium">Loading AI model… this may take 10–30 seconds</p>
                                            </div>
                                        )}

                                        {wsServerState === 'running' && (
                                            <div className="flex flex-col items-center gap-5 text-center">
                                                <div className="flex items-center gap-2 px-4 py-2 bg-green-500/10 border border-green-500/30 rounded-full">
                                                    <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
                                                    <span className="text-xs text-green-400 font-semibold">AI Engine Ready</span>
                                                </div>
                                                <button onClick={startCamera}
                                                    className="flex items-center gap-3 px-10 py-4 bg-[#6C5CE7] hover:bg-[#3d7af5] text-white font-bold text-lg rounded-xl shadow-[0_0_40px_rgba(43,108,238,0.5)] hover:shadow-[0_0_60px_rgba(43,108,238,0.7)] transition-all active:scale-95">
                                                    <span className="material-symbols-outlined text-2xl" style={{ fontVariationSettings: "'FILL' 1" }}>videocam</span>
                                                    Start Camera
                                                </button>
                                            </div>
                                        )}

                                        {wsServerState === 'error' && (
                                            <div className="flex flex-col items-center gap-4">
                                                <div className="size-16 rounded-full bg-red-500/20 border border-red-500/40 flex items-center justify-center">
                                                    <span className="material-symbols-outlined text-3xl text-red-400">error</span>
                                                </div>
                                                <p className="text-sm text-red-400 font-medium">Failed to start AI engine</p>
                                                <button onClick={() => setWsServerState('stopped')} className="text-xs text-[#8888A0] hover:text-white underline">Try again</button>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <>
                                        {/* Live video */}
                                        <div className="absolute inset-0 w-full h-full flex justify-center items-center">
                                            <video ref={videoRef} className="w-full h-full object-contain opacity-90" style={{ transform: 'scaleX(-1)' }} playsInline muted />
                                        </div>

                                        {/* Translation overlay at bottom */}
                                        <div className="absolute bottom-4 left-0 right-0 z-10 flex justify-center pointer-events-none">
                                            <div className="max-w-xl mx-auto text-center bg-black/60 backdrop-blur-md border border-white/[0.06] rounded-2xl px-5 py-3 pointer-events-auto shadow-2xl">
                                                {translatedText ? (
                                                    <>
                                                        <p className="text-2xl font-black text-white drop-shadow-md leading-tight" dir="rtl">{translatedText}</p>
                                                        <div className="flex justify-center gap-4 mt-2">
                                                            <button onClick={() => {
                                                                if (wsRef.current?.readyState === WebSocket.OPEN) {
                                                                    wsRef.current.send(JSON.stringify({ type: 'toggle_auto_add' }));
                                                                }
                                                                setAutoAddEnabled(p => !p);
                                                            }} className={`text-xs flex items-center gap-1 transition-colors ${autoAddEnabled ? 'text-green-400 font-semibold' : 'text-[#8888A0] hover:text-white'}`}>
                                                                <span className="material-symbols-outlined text-[16px]">{autoAddEnabled ? 'check_circle' : 'radio_button_unchecked'}</span>
                                                                Auto Add
                                                            </button>
                                                            <div className="w-px h-3 bg-[#424654] mx-1 self-center" />
                                                            <button onClick={() => {
                                                                if (translatedText) {
                                                                    setHistory(prev => [{ 
                                                                        id: Date.now().toString(), 
                                                                        text: translatedText, 
                                                                        englishText: translatedTextEn,
                                                                        timestamp: new Date().toISOString() 
                                                                    }, ...prev]);
                                                                }
                                                                if (wsRef.current?.readyState === WebSocket.OPEN) {
                                                                    wsRef.current.send(JSON.stringify({ type: 'clear_sentence' }));
                                                                }
                                                                setTranslatedText(''); 
                                                                setTranslatedTextEn('');
                                                            }} className="text-xs text-[#8888A0] hover:text-white flex items-center gap-1 transition-colors">
                                                                <span className="material-symbols-outlined text-[16px]">save</span>Preserve
                                                            </button>
                                                            <button onClick={() => {
                                                                if (wsRef.current?.readyState === WebSocket.OPEN) {
                                                                    wsRef.current.send(JSON.stringify({ type: 'delete_last_word' }));
                                                                }
                                                            }} className="text-xs text-[#8888A0] hover:text-white flex items-center gap-1 transition-colors">
                                                                <span className="material-symbols-outlined text-[16px]">backspace</span>Delete Word
                                                            </button>
                                                            <button onClick={() => {
                                                                if (wsRef.current?.readyState === WebSocket.OPEN) {
                                                                    wsRef.current.send(JSON.stringify({ type: 'clear_sentence' }));
                                                                }
                                                                setTranslatedText(''); 
                                                            }} className="text-xs text-[#8888A0] hover:text-white flex items-center gap-1 transition-colors">
                                                                <span className="material-symbols-outlined text-[16px]">delete</span>Clear All
                                                            </button>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <p className="text-sm font-medium text-[#8888A0]/90 italic">
                                                        Start signing — translation will appear here…
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>

                        {/* ── Right Panel: Prediction info ── */}
                        {connectionState === 'connected' && (
                            <div className="w-72 flex-shrink-0 flex flex-col gap-3">

                                {/* Current word + confidence */}
                            <div className="bg-[#0d0d14] rounded-xl border border-white/[0.06] p-4">
                                <p className="text-[10px] font-bold text-[#8888A0] uppercase tracking-wider mb-3">Current Detection</p>
                                {currentWord ? (
                                    <>
                                        <p className="text-3xl font-black text-white text-center mb-3" dir="rtl">{currentWord}</p>
                                        <div className="space-y-1">
                                            <div className="flex justify-between text-xs text-[#8888A0]">
                                                <span>Confidence</span>
                                                <span className={confidence >= 0.7 ? 'text-green-400' : confidence >= 0.45 ? 'text-amber-400' : 'text-red-400'}>
                                                    {Math.round(confidence * 100)}%
                                                </span>
                                            </div>
                                            <div className="h-2 rounded-full bg-[#14141f] overflow-hidden">
                                                <div className={`h-full rounded-full transition-all duration-300 ${confidence >= 0.7 ? 'bg-green-500' : confidence >= 0.45 ? 'bg-amber-500' : 'bg-red-500'}`}
                                                    style={{ width: `${confidence * 100}%` }} />
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <div className="flex flex-col items-center justify-center py-4 gap-2 text-center">
                                        <span className="material-symbols-outlined text-3xl text-[#424654]">gesture</span>
                                        <p className="text-xs text-[#424654]">Make a sign…</p>
                                    </div>
                                )}
                            </div>

                            {/* Top predictions */}
                            {topPreds.length > 0 && (
                                <div className="bg-[#0d0d14] rounded-xl border border-white/[0.06] p-4 flex-1 min-h-0 overflow-hidden">
                                    <p className="text-[10px] font-bold text-[#8888A0] uppercase tracking-wider mb-3">Top Candidates</p>
                                    <div className="space-y-2">
                                        {topPreds.slice(0, 5).map((p, i) => (
                                            <div key={i} className="flex items-center gap-2">
                                                <span className="text-[10px] text-[#8888A0] w-3">{i + 1}</span>
                                                <div className="flex-1">
                                                    <div className="flex justify-between mb-0.5">
                                                        <span className="text-xs font-semibold text-[#F0F0F8]">{p.arabic || p.word}</span>
                                                        <span className="text-[10px] text-[#8888A0]">{Math.round(p.prob * 100)}%</span>
                                                    </div>
                                                    <div className="h-1 rounded-full bg-[#14141f] overflow-hidden">
                                                        <div className="h-full rounded-full bg-[#6C5CE7] transition-all duration-300" style={{ width: `${p.prob * 100}%` }} />
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Hand presence indicators */}
                            {connectionState === 'connected' && (
                                <div className="bg-[#0d0d14] rounded-xl border border-white/[0.06] px-4 py-3 flex items-center justify-around text-xs">
                                    <div className="flex flex-col items-center gap-1">
                                        <div className={`w-3 h-3 rounded-full ${landmarks?.right_hand?.length ? 'bg-blue-400' : 'bg-[#424654]'}`} />
                                        <span className="text-[#8888A0]">Left</span>
                                    </div>
                                    <div className="flex flex-col items-center gap-1">
                                        <span className={`material-symbols-outlined text-lg ${isSigning ? 'text-green-400' : 'text-[#424654]'}`} style={{ fontVariationSettings: "'FILL' 1" }}>back_hand</span>
                                        <span className="text-[#8888A0]">{isSigning ? 'Signing' : 'Idle'}</span>
                                    </div>
                                    <div className="flex flex-col items-center gap-1">
                                        <div className={`w-3 h-3 rounded-full ${landmarks?.left_hand?.length ? 'bg-orange-400' : 'bg-[#424654]'}`} />
                                        <span className="text-[#8888A0]">Right</span>
                                    </div>
                                </div>
                            )}
                            </div>
                        )}
                    </div>

                    {/* ── Bottom Output Bar ── */}
                    <div className="bg-[#0d0d14] rounded-xl border border-white/[0.06] p-2.5 shadow-sm flex-shrink-0">
                        <div className="flex items-center gap-3 bg-[#06060b] rounded-lg border border-white/[0.06] p-1.5">
                            <div className={`flex-1 text-sm py-1 select-none cursor-default font-bold ${translatedText ? 'text-white' : 'text-[#8888A0] italic font-normal'}`} dir={translatedText ? 'rtl' : 'ltr'}>
                                {translatedText || 'Translated text will appear here…'}
                            </div>
                            <button
                                onClick={speak}
                                title={translatedText ? (isSpeaking ? 'Stop speaking' : 'Read aloud') : 'No text to read'}
                                className={`p-2 rounded-full transition-all ${isSpeaking ? 'text-[#2b6cee] bg-[#6C5CE7]/10 animate-pulse' : translatedText ? 'text-[#8888A0] hover:text-[#F0F0F8] hover:bg-[#14141f]' : 'text-[#8888A0]/30 cursor-not-allowed'}`}
                            >
                                <span className="material-symbols-outlined">{isSpeaking ? 'stop' : 'volume_up'}</span>
                            </button>
                        </div>
                    </div>

                </div>
            </main>

            {/* Hidden capture canvas */}
            <canvas ref={canvasRef} className="hidden" />
        </div>
    );
}
