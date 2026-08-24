import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar';
import api from '../api';
import {
    drawSkeleton, drawStage, fitBox, labelAtFrame, loadImage,
    type LandmarkSet, type WordBoundary, type WordMapping,
} from '../lib/skeleton';
import { requestSign, fetchAvailableWords, absoluteSignUrl, type SignResponse } from '../lib/signApi';

// ─── Types ─────────────────────────────────────────────────────────────────────
interface Conversation { id: string; text: string; timestamp: string; }

const AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];

// Skeleton topology and drawSkeleton now live in ../lib/skeleton so this page and
// the dictionary render identically.

// ─── Draw an idle resting pose (matching sign_animator_v2 style) ──────────────
function drawIdlePose(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    drawStage(ctx, w, h);

    // Radial spotlight behind avatar
    const spotGrad = ctx.createRadialGradient(w/2, h*0.38, 0, w/2, h*0.38, w*0.32);
    spotGrad.addColorStop(0, 'rgba(30,45,60,0.4)');
    spotGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = spotGrad;
    ctx.fillRect(0, 0, w, h);

    const cx = w / 2;
    const breathe = Math.sin(t * 0.002) * 2;
    const sway = Math.sin(t * 0.0015) * 1.5;

    // Helpers — thin, clean lines matching v2
    const line2 = (x1: number, y1: number, x2: number, y2: number, color: string, lw: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
    };
    const dot2 = (x: number, y: number, r: number, color: string) => {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
    };

    // --- Proportions (matching sign_animator_v2 performing geometry exactly) ---
    const headY   = h * 0.22 + breathe;
    const neckY   = h * 0.30 + breathe;
    const shouldY = h * 0.31 + breathe;
    const hipY    = h * 0.55 + breathe;
    const kneeY   = h * 0.73;
    const footY   = h * 0.88;
    
    // Narrow shoulders and hips
    const lSh = cx - h * 0.08;
    const rSh = cx + h * 0.08;
    const lHip = cx - h * 0.06;
    const rHip = cx + h * 0.06;
    
    // Arms go mostly straight down with a slight natural bend
    const lEl = cx - h * 0.09 + sway * 0.5;
    const rEl = cx + h * 0.09 - sway * 0.5;
    const elY = h * 0.44 + breathe;
    const lWr = cx - h * 0.10 + sway;
    const rWr = cx + h * 0.10 - sway;
    const wrY = h * 0.58 + breathe;

    // Ground Shadow (matching MediaPipe ground shadow)
    ctx.save();
    ctx.fillStyle = 'rgba(40, 45, 55, 0.6)';
    ctx.beginPath();
    ctx.ellipse(cx, footY + 4, h * 0.14, h * 0.02, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(30, 35, 45, 0.8)';
    ctx.beginPath();
    ctx.ellipse(cx, footY + 4, h * 0.09, h * 0.015, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // v2 colors
    const limbColor = 'rgb(165,175,185)';
    const limbLower = 'rgb(155,165,175)';
    const jointColor = 'rgb(210,215,220)';
    const torsoFill = 'rgba(65,75,85,0.7)';
    const torsoEdge = 'rgba(90,100,110,0.5)';

    // Torso fill (distinct inverted trapezoid)
    ctx.save();
    ctx.fillStyle = torsoFill;
    ctx.strokeStyle = torsoEdge;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(lSh, shouldY); ctx.lineTo(rSh, shouldY);
    ctx.lineTo(rHip, hipY); ctx.lineTo(lHip, hipY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Spine (neck -> hip)
    line2(cx, neckY, cx, hipY, 'rgba(90,100,110,0.4)', 1.5);
    // Neck
    line2(cx, headY + 12, cx, neckY, limbColor, 1.5);
    // Shoulders
    line2(lSh, shouldY, rSh, shouldY, limbColor, 2);
    // Upper arms
    line2(lSh, shouldY, lEl, elY, limbColor, 2);
    line2(rSh, shouldY, rEl, elY, limbColor, 2);
    // Lower arms
    line2(lEl, elY, lWr, wrY, limbLower, 1.5);
    line2(rEl, elY, rWr, wrY, limbLower, 1.5);
    // Hips
    line2(lHip, hipY, rHip, hipY, limbColor, 2);
    // Upper legs
    line2(lHip, hipY, lHip - 2, kneeY, limbColor, 2);
    line2(rHip, hipY, rHip + 2, kneeY, limbColor, 2);
    // Lower legs
    line2(lHip - 2, kneeY, lHip - 1, footY, limbLower, 1.5);
    line2(rHip + 2, kneeY, rHip + 1, footY, limbLower, 1.5);

    // Head (v2 mannequin style)
    ctx.save();
    ctx.shadowColor = 'rgba(195,205,215,0.2)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.ellipse(cx, headY, 12, 16, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgb(185,195,205)';
    ctx.fill();
    ctx.strokeStyle = 'rgb(145,155,165)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // Cross-hair on head
    ctx.strokeStyle = 'rgba(100,110,120,0.4)';
    ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.moveTo(cx - 8, headY); ctx.lineTo(cx + 8, headY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, headY - 12); ctx.lineTo(cx, headY + 12); ctx.stroke();

    // Joints (small clean dots, standard v2 colors)
    const joints: [number, number][] = [
        [lSh, shouldY], [rSh, shouldY],
        [lEl, elY], [rEl, elY],
        [lWr, wrY], [rWr, wrY],
        [lHip, hipY], [rHip, hipY],
        [lHip-2, kneeY], [rHip+2, kneeY],
    ];
    joints.forEach(([jx, jy]) => {
        dot2(jx, jy, 2.5, jointColor);
    });

    // Ambient particles (v2 style)
    const particleCount = 15;
    for (let i = 0; i < particleCount; i++) {
        const px = (Math.sin(t * 0.0003 * (i + 1) + i * 2.1) * 0.5 + 0.5) * w;
        const py = (Math.cos(t * 0.0002 * (i + 1) + i * 1.7) * 0.5 + 0.5) * h;
        const alpha = (Math.sin(t * 0.003 + i) * 0.5 + 0.5) * 0.15 + 0.05;
        const size = 1 + Math.sin(t * 0.002 + i * 0.5) * 0.5;
        dot2(px, py, size, `rgba(180,190,200,${alpha})`);
    }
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
        return (ctx, cw, ch, i) => {
            const lm = frames[i];
            if (!lm) return;
            drawStage(ctx, cw, ch);
            drawSkeleton(ctx, cw, ch, lm);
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

// ─── Component ─────────────────────────────────────────────────────────────────
export default function TextToSignPage() {
    const navigate = useNavigate();
    const myId         = localStorage.getItem('user_id') || '';
    const userName     = localStorage.getItem('user_name') || 'User';
    const profilePicture = localStorage.getItem('profile_picture') || '';
    const recognitionRef = useRef<any>(null);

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

    // Profile
    const [showProfileMenu, setShowProfileMenu] = useState(false);
    const [currentName, setCurrentName] = useState(userName);
    const [currentPic,  setCurrentPic]  = useState(profilePicture);

    // History
    const convsKey = myId ? `signai_text_convs_user_${myId}` : 'signai_text_convs';
    const [conversations, setConversations] = useState<Conversation[]>(() => {
        try { return JSON.parse(localStorage.getItem(convsKey) || '[]'); } catch { return []; }
    });

    // Refs
    const canvasRef  = useRef<HTMLCanvasElement>(null);
    const stageRef   = useRef<HTMLDivElement>(null);
    const animFrameRef = useRef(0); // animation loop handle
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

    // ── Load profile ──────────────────────────────────────────────────────────
    useEffect(() => {
        if (!myId) return;
        api.get(`/users/${myId}/profile/`)
            .then(r => { setCurrentName(r.data.userName); setCurrentPic(r.data.userAvatar); })
            .catch(() => {});
    }, [myId]);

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
    useEffect(() => {
        const ac = new AbortController();
        fetchAvailableWords({ readyOnly: true, signal: ac.signal })
            .then(data => {
                if (data.status === 'ok') setAvailWords(data.words);
                else if (data.message) setStatusMsg(data.message);
            })
            .catch(err => {
                if (err.name !== 'AbortError') console.error('Failed to fetch available words', err);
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

        // Save to history
        const newConv: Conversation = {
            id: Date.now().toString(),
            text: sentence,
            timestamp: new Date().toISOString(),
        };
        setConversations(prev => [newConv, ...prev]);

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

        const interval = 1000 / fps;
        let frameIdx = 0;
        let lastTime = performance.now();

        const playLoop = (now: number) => {
            if (!playState.playing) return;
            const elapsed = now - lastTime;
            if (elapsed >= interval) {
                lastTime = now - (elapsed % interval);

                // Draw, then advance. The old loops incremented first and ran one
                // tick past the last frame, leaving the stage on a stale or empty
                // frame at the end of every sentence.
                drawer(ctx, canvas.width, canvas.height, frameIdx);
                setAnimFrame(frameIdx);

                frameIdx++;
                if (frameIdx >= totalFrames) {
                    playState.playing = false;
                    framePlayRef.current = null;
                    // Hold the closing pose for a beat instead of cutting to idle.
                    setTimeout(() => setAnimState('idle'), 800);
                    return;
                }
            }
            requestAnimationFrame(playLoop);
        };
        requestAnimationFrame(playLoop);
    };

    const handleSend = () => {
        if (!inputText.trim()) return;
        animateText(inputText.trim());
    };

    // ── Voice input ────────────────────────────────────────────────────────────
    const startListening = () => {
        const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (!SR) { alert('Speech recognition not supported. Use Chrome or Edge.'); return; }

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

    // ── Profile helpers ───────────────────────────────────────────────────────
    const handleLogout = () => {
        ['access_token','refresh_token','user_role','user_name','profile_picture'].forEach(k => localStorage.removeItem(k));
        navigate('/login');
    };
    const handleSaveName = async () => {
        if (!currentName.trim()) return;
        const parts = currentName.trim().split(/\s+/);
        try { const r = await api.put('/users/update-profile/', { first_name: parts[0], last_name: parts.slice(1).join(' ') }); setCurrentName(r.data.full_name); } catch {}
    };
    const handleSelectPreset = async (url: string) => {
        setCurrentPic(url);
        try { const r = await api.put('/users/update-profile/', { profile_picture: url }); setCurrentPic(r.data.profile_picture); } catch {}
    };
    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]; if (!file) return;
        const reader = new FileReader();
        reader.onloadend = async () => {
            const result = reader.result as string; setCurrentPic(result);
            try { const r = await api.put('/users/update-profile/', { profile_picture: result }); setCurrentPic(r.data.profile_picture); } catch {}
        };
        reader.readAsDataURL(file);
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

    // ── Render ────────────────────────────────────────────────────────────────
    return (
        <div className="bg-[#06060b] text-[#F0F0F8] antialiased h-screen flex overflow-hidden">

            {/* ── Header ── */}
            <header className="fixed top-0 left-0 w-full z-50 flex justify-between items-center px-6 h-16 bg-[#06060b]/80 backdrop-blur-xl border-b border-white/[0.06] shadow-sm">
                <span className="text-xl font-black text-gradient">SignAI</span>

                <div className="pill-nav">
                    <button onClick={() => navigate('/translation')} className="pill-nav-item flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px]">videocam</span>Sign to Text
                    </button>
                    <button className="pill-nav-item active flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px]">record_voice_over</span>Text to Sign
                    </button>
                </div>

                <div className="flex items-center gap-3">
                    <button onClick={() => navigate('/contact')} className="text-[#8888A0] hover:text-[#F0F0F8] p-2 rounded-full transition-all">
                        <span className="material-symbols-outlined">help_outline</span>
                    </button>
                    <div className="relative">
                        <UserAvatar url={currentPic} name={currentName} userId={myId} className="size-8 border-2 border-white/[0.06] cursor-pointer" onClick={() => setShowProfileMenu(p => !p)} />
                        {showProfileMenu && (
                            <div className="absolute right-0 mt-3 w-80 glass-elevated p-6 z-50 flex flex-col items-center">
                                <div className="relative group mb-4">
                                    <UserAvatar url={currentPic} name={currentName} userId={myId} className="size-20 border-4 border-white/[0.06] text-3xl font-bold" />
                                    <label className="absolute bottom-0 right-0 p-1.5 bg-gradient-to-br from-[#6C5CE7] to-[#00CEC9] text-white rounded-full border border-white/[0.06] cursor-pointer shadow-md flex items-center justify-center">
                                        <span className="material-symbols-outlined text-[16px]">edit</span>
                                        <input type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
                                    </label>
                                </div>
                                <div className="w-full text-center mb-4">
                                    <input type="text" value={currentName} onChange={e => setCurrentName(e.target.value)} onBlur={handleSaveName} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                                        className="w-full text-center text-lg font-bold bg-transparent border-b border-transparent hover:border-white/[0.06] focus:border-[#6C5CE7] focus:outline-none px-2 py-0.5" />
                                </div>
                                <div className="w-full border-t border-white/[0.06] pt-4 mb-4">
                                    <p className="text-xs font-semibold text-[#8888A0] mb-2 text-left">Choose preset avatar</p>
                                    <div className="flex justify-center gap-2">
                                        {AVATARS.map((url, i) => <UserAvatar key={i} url={url} name={currentName} userId={i} className="size-8 cursor-pointer border border-white/[0.06] hover:scale-110 transition-all" onClick={() => handleSelectPreset(url)} />)}
                                    </div>
                                </div>
                                <div className="w-full flex flex-col gap-2 border-t border-white/[0.06] pt-4">
                                    {(localStorage.getItem('user_role')?.toUpperCase() === 'ADMIN' || localStorage.getItem('user_role')?.toUpperCase() === 'SUPER_ADMIN') && (
                                        <button onClick={() => navigate('/admin')} className="w-full py-2 bg-[#6C5CE7]/10 hover:bg-[#6C5CE7]/20 text-[#6C5CE7] font-semibold rounded-lg text-sm transition-colors">Admin Dashboard</button>
                                    )}
                                    <button onClick={() => setShowProfileMenu(false)} className="w-full py-2 bg-[#14141f] hover:bg-white/[0.04] text-[#F0F0F8] font-semibold rounded-lg text-sm">Done</button>
                                    <button onClick={handleLogout} className="w-full py-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 font-semibold rounded-lg text-sm">Log Out</button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </header>

            {/* ── Sidebar ── */}
            <nav className="fixed left-0 top-0 h-full flex flex-col pt-20 pb-6 z-40 bg-[#0d0d14] w-64 border-r border-white/[0.06] text-sm font-medium">
                <div className="flex-1 overflow-y-auto px-2 space-y-1">
                    {conversations.length === 0 && (
                        <p className="px-4 py-3 text-xs text-[#8888A0] text-center">No conversations yet.<br />Type something and hit Send!</p>
                    )}
                    {todayConvs.length > 0 && (<>
                        <div className="px-4 py-2 text-[10px] font-bold text-[#555568] uppercase tracking-wider mt-2">Today</div>
                        {todayConvs.map(c => (
                            <div key={c.id} className="group flex items-center w-full">
                                <button onClick={() => { setInputText(c.text); animateText(c.text); }} className="flex-1 flex items-center gap-3 text-[#8888A0] hover:text-[#F0F0F8] hover:bg-white/[0.04] rounded-l-lg px-4 py-3 transition-all text-left">
                                    <span className="material-symbols-outlined text-xl flex-shrink-0">chat_bubble_outline</span>
                                    <span className="truncate">{c.text}</span>
                                </button>
                                <button onClick={(e) => handleDeleteConversation(e, c.id)} className="px-3 py-3 text-red-500/0 group-hover:text-red-500/80 hover:!text-red-400 hover:bg-red-500/10 rounded-r-lg transition-all" title="Delete">
                                    <span className="material-symbols-outlined text-sm">delete</span>
                                </button>
                            </div>
                        ))}
                    </>)}
                    {yesterdayConvs.length > 0 && (<>
                        <div className="px-4 py-2 text-[10px] font-bold text-[#555568] uppercase tracking-wider mt-2">Yesterday</div>
                        {yesterdayConvs.map(c => (
                            <div key={c.id} className="group flex items-center w-full">
                                <button onClick={() => { setInputText(c.text); animateText(c.text); }} className="flex-1 flex items-center gap-3 text-[#8888A0] hover:text-[#F0F0F8] hover:bg-white/[0.04] rounded-l-lg px-4 py-3 transition-all text-left">
                                    <span className="material-symbols-outlined text-xl flex-shrink-0">chat_bubble_outline</span>
                                    <span className="truncate">{c.text}</span>
                                </button>
                                <button onClick={(e) => handleDeleteConversation(e, c.id)} className="px-3 py-3 text-red-500/0 group-hover:text-red-500/80 hover:!text-red-400 hover:bg-red-500/10 rounded-r-lg transition-all" title="Delete">
                                    <span className="material-symbols-outlined text-sm">delete</span>
                                </button>
                            </div>
                        ))}
                    </>)}
                    {olderConvs.length > 0 && (<>
                        <div className="px-4 py-2 text-[10px] font-bold text-[#555568] uppercase tracking-wider mt-2">Older</div>
                        {olderConvs.map(c => (
                            <div key={c.id} className="group flex items-center w-full">
                                <button onClick={() => { setInputText(c.text); animateText(c.text); }} className="flex-1 flex items-center gap-3 text-[#8888A0] hover:text-[#F0F0F8] hover:bg-white/[0.04] rounded-l-lg px-4 py-3 transition-all text-left">
                                    <span className="material-symbols-outlined text-xl flex-shrink-0">chat_bubble_outline</span>
                                    <span className="truncate">{c.text}</span>
                                </button>
                                <button onClick={(e) => handleDeleteConversation(e, c.id)} className="px-3 py-3 text-red-500/0 group-hover:text-red-500/80 hover:!text-red-400 hover:bg-red-500/10 rounded-r-lg transition-all" title="Delete">
                                    <span className="material-symbols-outlined text-sm">delete</span>
                                </button>
                            </div>
                        ))}
                    </>)}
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

            {/* ── Main ── */}
            <main className="flex-1 ml-64 pt-16 flex flex-col h-full overflow-hidden">
                <div className="flex-1 flex flex-col px-6 pb-6 pt-4 gap-4 overflow-hidden">

                    {/* Status message */}
                    {statusMsg && (
                        <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-sm flex-shrink-0">
                            <span className="material-symbols-outlined text-lg">warning</span>
                            <span className="flex-1">{statusMsg}</span>
                            <button onClick={() => setStatusMsg('')}><span className="material-symbols-outlined text-lg opacity-60 hover:opacity-100">close</span></button>
                        </div>
                    )}

                    {/* ── Skeleton Stage ── */}
                    <div ref={stageRef} className="flex-1 rounded-2xl border border-white/[0.06] bg-[#06060b] overflow-hidden relative min-h-0">

                        {/* Subtle grid background */}
                        <div className="absolute inset-0 opacity-[0.02]" style={{
                            backgroundImage: 'linear-gradient(#6C5CE7 1px, transparent 1px), linear-gradient(90deg, #6C5CE7 1px, transparent 1px)',
                            backgroundSize: '40px 40px',
                        }} />

                        {/* Glow under skeleton */}
                        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-48 h-24 bg-[#6C5CE7]/20 blur-3xl rounded-full" />

                        {/* Status pill */}
                        <div className="absolute top-4 left-4 z-10 flex items-center gap-2 glass px-3 py-1.5 rounded-full">
                            <div className="status-dot active" />
                            <span className="text-[10px] font-bold text-[#F0F0F8] uppercase tracking-widest">
                                AI Engine Connected
                            </span>
                        </div>

                        {/* Skeleton canvas — fills container dynamically */}
                        <canvas
                            ref={canvasRef}
                            className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                        />

                        {/* Overlays */}
                        {animState === 'generating' && (
                            <div className="absolute top-6 right-6 z-20 pointer-events-none">
                                <div className="bg-[#0d0d14]/90 backdrop-blur-md border border-[#6C5CE7]/30 rounded-2xl px-6 py-3 shadow-2xl flex items-center gap-3">
                                    <div className="w-2 h-2 rounded-full bg-[#6C5CE7] animate-bounce" />
                                    <p className="text-sm text-[#6C5CE7] font-semibold uppercase tracking-widest">Generating...</p>
                                </div>
                            </div>
                        )}

                        {animState === 'generating' && animWord && (
                            <div className="absolute bottom-6 right-6 z-20 text-right">
                                <h2 className="font-display-hero text-4xl font-black text-white/60 animate-pulse">{animWord}</h2>
                            </div>
                        )}

                        {animState === 'animating' && animBoundaries.length > 0 && (
                            <div className="absolute bottom-6 right-6 z-20 text-right">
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
                                            <h2 className={`font-display-hero text-4xl font-black transition-colors ${label.inTransition ? 'text-white/40' : 'text-white'}`}>
                                                {label.arabic || label.word}
                                            </h2>
                                            <p className="font-caption-xs text-xs text-[#555568] uppercase tracking-widest mt-1">
                                                {label.word}
                                                <span className="ml-2 text-[#3d3d4d]">
                                                    {label.index + 1}/{animBoundaries.length}
                                                </span>
                                            </p>
                                            {/* Progress through the current sign */}
                                            <div className="mt-2 h-[3px] w-28 ml-auto rounded-full bg-white/10 overflow-hidden">
                                                <div
                                                    className="h-full bg-[#6C5CE7] rounded-full"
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
                            <div className="absolute bottom-6 right-6 z-20 text-right">
                                <h2 className="font-display-hero text-4xl font-black text-white" dir="auto">
                                    {animArabicWords.join(' ') || animWord}
                                </h2>
                                <p className="font-caption-xs text-xs text-[#555568] uppercase tracking-widest mt-1">
                                    {animEnglishWords.join(' · ')}
                                </p>
                            </div>
                        )}

                        {/* Words the engine could not sign — reported, not silently dropped. */}
                        {(animState === 'animating' || animState === 'notfound') && unsignedWords(animMappings).length > 0 && (
                            <div className="absolute bottom-6 left-6 z-20 max-w-[55%]">
                                <div className="bg-[#0d0d14]/90 backdrop-blur-sm border border-amber-500/25 rounded-xl px-4 py-2.5">
                                    <p className="text-[10px] text-amber-400/80 uppercase tracking-widest font-bold">
                                        Not signed
                                    </p>
                                    <p className="text-xs text-[#8888A0] mt-1" dir="auto">
                                        {unsignedWords(animMappings)
                                            .map(m => m.arabic || m.input)
                                            .join('، ')}
                                    </p>
                                </div>
                            </div>
                        )}

                        {animState === 'notfound' && (
                            <div className="absolute bottom-6 left-0 right-0 flex justify-center z-10">
                                <div className="bg-[#0d0d14]/90 backdrop-blur-sm border border-amber-500/30 rounded-2xl px-8 py-4 text-center shadow-2xl max-w-md">
                                    <p className="text-sm text-amber-400 font-medium">
                                        {unsignedWords(animMappings).length > 0
                                            ? 'No sign for these words yet'
                                            : 'Nothing signable in that sentence'}
                                    </p>
                                    <p className="text-xs text-[#8888A0] mt-1">
                                        Try: {availWords.slice(0, 5).join(', ')}
                                    </p>
                                </div>
                            </div>
                        )}

                        {animState === 'idle' && !animWord && (
                            <div className="absolute bottom-6 left-0 right-0 flex justify-center z-10 pointer-events-none">
                                <p className="text-[#8888A0]/50 text-sm italic">Type Arabic text below and press Send</p>
                            </div>
                        )}
                    </div>

                    {/* ── Available words chip row ── */}
                    {availWords.length > 0 && (
                        <div className="flex-shrink-0 flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
                            {availWords.slice(0, 20).map(w => (
                                <button key={w} onClick={() => { setInputText(w); animateText(w); }}
                                    className="chip">
                                    {w}
                                </button>
                            ))}
                        </div>
                    )}

                    {/* ── Input bar ── */}
                    <div className="card p-4 flex-shrink-0">
                        <div className="flex items-center gap-3 bg-[#06060b] rounded-xl border border-white/[0.06] p-2 focus-within:border-[#6C5CE7]/50 transition-colors">
                            <button onClick={() => setInputText('')} className="p-2 text-[#8888A0] hover:text-[#F0F0F8] rounded-full hover:bg-white/[0.04]" title="Clear">
                                <span className="material-symbols-outlined">close</span>
                            </button>
                            <input
                                type="text"
                                value={inputText}
                                onChange={e => setInputText(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && handleSend()}
                                className="flex-1 bg-transparent text-[#F0F0F8] text-sm placeholder:text-[#8888A0] focus:outline-none"
                                placeholder="Type Arabic text or use voice…"
                                dir="auto"
                            />
                            <button
                                onClick={startListening}
                                className={`p-2 rounded-full transition-all ${isListening ? 'text-[#6C5CE7] animate-pulse' : 'text-[#8888A0] hover:text-[#F0F0F8] hover:bg-white/[0.04]'}`}
                                title="Voice input"
                            >
                                <span className="material-symbols-outlined">mic</span>
                            </button>
                            <button onClick={handleSend} className="p-2 btn-accent rounded-lg transition-colors" title="Send">
                                <span className="material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 1" }}>send</span>
                            </button>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
}
