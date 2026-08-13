import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar';
import api from '../api';

// ─── Types ─────────────────────────────────────────────────────────────────────
interface Conversation { id: string; text: string; timestamp: string; }
interface Landmark     { x: number; y: number; z: number; }
interface LandmarkSet  { pose: Landmark[]; left_hand: Landmark[]; right_hand: Landmark[]; }

const AVATARS = [
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBoXDMm72I6ntFIbVa0DYJIhCQ2NF9ibFGOzLMpslL_IgreS77UypFHqMAzWi4gtrN6Jf8ALhBSgyWW19SPhPvanoCN2ZGDd9h5eILJpLgaos-lHbHXs-B-zjPt0LFzOxub7rwa9RGLcSaJBlSmjUXFjCfKIncPXg46coA5gvRLUTRKb4b3RTyUpP_zx_kh7abxCB_D57IEAwx55qnvRZcDFtw_DRfF5QKzw15RTEOC0hs4StG1ASvHRGavVj0J6RXIEvJlATpiBu0',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuBsSxEltwilN4gHnbtDXcG0-KXpum3FDONtGFJ3jfOX7wCP6oM0VpgKfecr7rD6jhyUOxUJYAH1SEenIsjMHhkLXLObzU6amGLnBzA79aq8HmWsYH-D_8YoN-DUyihmFuQTLruTPoTNcNPWboIhDZPQXT5HPCNHwP570pIzFslmjeTWuUagYI_8LxoELXuVZuhjGkDVvSmQljj22G-yeJvu-T81GCqwbEsgNh16LONMo3TsG4HHMkil7imnw2ZG_uInig71U2Pb60c',
    'https://lh3.googleusercontent.com/aida-public/AB6AXuCGvicH-I6HUQskwcVtjYBUiQG9qGTlSIwxxXMQRSvsPePzX5a4GJSIVEGoKuC_0nXeCTrxluEDITHMxBkoIgqcG3hWGcX8yTkc-qu1w8hNbGjzgNaX0HazvTrdiWarMGWnZ19nRGdqDLaKw_XP2JCwuu5QaQ4Lw46Hl-8bmTJAU874jOAyjlO6gRqeHWZW71y8tuqZqzzO7Z_hx8bTAybkRKmsxG1dXMBxts8ZMfVMVs1MuqL2Tf8hyOOB2sqyEcno4xBiBJWUmfg',
];

// ─── Skeleton topology ─────────────────────────────────────────────────────────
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

// ─── Draw skeleton on canvas ───────────────────────────────────────────────────
function drawSkeleton(ctx: CanvasRenderingContext2D, w: number, h: number, lm: LandmarkSet) {
    ctx.clearRect(0, 0, w, h);
    if (!lm) return;

    const px = (x: number) => x * w;
    const py = (y: number) => y * h;

    // Background body silhouette hint
    if (lm.pose?.length >= 28) {
        const s = lm.pose;
        ctx.save();
        ctx.globalAlpha = 0.07;
        ctx.fillStyle = '#60a5fa';
        ctx.beginPath();
        if (s[11] && s[12] && s[23] && s[24]) {
            ctx.moveTo(px(s[11].x), py(s[11].y));
            ctx.lineTo(px(s[12].x), py(s[12].y));
            ctx.lineTo(px(s[24].x), py(s[24].y));
            ctx.lineTo(px(s[23].x), py(s[23].y));
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();
    }

    // Pose bones
    if (lm.pose?.length) {
        POSE_CONNECTIONS.forEach(([a, b]) => {
            const la = lm.pose[a]; const lb = lm.pose[b];
            if (!la || !lb) return;
            const grad = ctx.createLinearGradient(px(la.x), py(la.y), px(lb.x), py(lb.y));
            grad.addColorStop(0, 'rgba(99,102,241,0.8)');
            grad.addColorStop(1, 'rgba(139,92,246,0.8)');
            ctx.strokeStyle = grad;
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(px(la.x), py(la.y));
            ctx.lineTo(px(lb.x), py(lb.y));
            ctx.stroke();
        });
        lm.pose.forEach(p => {
            if (!p) return;
            ctx.beginPath();
            ctx.arc(px(p.x), py(p.y), 5, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(167,139,250,0.95)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.3)';
            ctx.lineWidth = 1;
            ctx.stroke();
        });
    }

    // Left hand (cyan/teal)
    if (lm.left_hand?.length) {
        HAND_CONNECTIONS.forEach(([a, b]) => {
            const la = lm.left_hand[a]; const lb = lm.left_hand[b];
            if (!la || !lb) return;
            ctx.strokeStyle = 'rgba(34,211,238,0.85)';
            ctx.lineWidth = 2.5;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(px(la.x), py(la.y));
            ctx.lineTo(px(lb.x), py(lb.y));
            ctx.stroke();
        });
        lm.left_hand.forEach((p, i) => {
            const isFingerTip = [4,8,12,16,20].includes(i);
            ctx.beginPath();
            ctx.arc(px(p.x), py(p.y), isFingerTip ? 5.5 : 3.5, 0, Math.PI * 2);
            ctx.fillStyle = isFingerTip ? 'rgba(103,232,249,1)' : 'rgba(34,211,238,0.9)';
            ctx.fill();
        });
    }

    // Right hand (orange/amber)
    if (lm.right_hand?.length) {
        HAND_CONNECTIONS.forEach(([a, b]) => {
            const la = lm.right_hand[a]; const lb = lm.right_hand[b];
            if (!la || !lb) return;
            ctx.strokeStyle = 'rgba(251,146,60,0.85)';
            ctx.lineWidth = 2.5;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(px(la.x), py(la.y));
            ctx.lineTo(px(lb.x), py(lb.y));
            ctx.stroke();
        });
        lm.right_hand.forEach((p, i) => {
            const isFingerTip = [4,8,12,16,20].includes(i);
            ctx.beginPath();
            ctx.arc(px(p.x), py(p.y), isFingerTip ? 5.5 : 3.5, 0, Math.PI * 2);
            ctx.fillStyle = isFingerTip ? 'rgba(253,186,116,1)' : 'rgba(251,146,60,0.9)';
            ctx.fill();
        });
    }
}

// ─── Draw an idle resting pose (matching sign_animator_v2 style) ──────────────
function drawIdlePose(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    // Dark gradient background matching v2's bg_top -> bg_bottom
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0B0F14');
    grad.addColorStop(1, '#111827');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle grid (v2 style)
    ctx.strokeStyle = 'rgba(25,35,45,0.5)';
    ctx.lineWidth = 0.5;
    for (let y = 0; y < h; y += 40) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let x = 0; x < w; x += 40) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }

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
    const [animVideoUrl, setAnimVideoUrl] = useState<string | null>(null);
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
    useEffect(() => {
        fetch('http://localhost:3001/api/available-words')
            .then(res => res.json())
            .then(data => {
                if (data.status === 'ok') setAvailWords(data.words);
            })
            .catch(err => console.error('Failed to fetch available words', err));

        return () => {
            if (recognitionRef.current) recognitionRef.current.stop();
        };
    }, []);

    // ── Send sentence to API ───────────────────────────────────────────────────
    const animateText = async (text: string) => {
        if (!text.trim()) return;

        // Save to history
        const newConv: Conversation = {
            id: Date.now().toString(),
            text: text.trim(),
            timestamp: new Date().toISOString(),
        };
        setConversations(prev => [newConv, ...prev]);

        setAnimState('generating');
        setAnimWord(text.trim());
        setAnimArabicWords([]);
        setAnimEnglishWords([]);
        setAnimVideoUrl(null);
        setAnimFrame(0);
        setAnimTotal(0);

        try {
            const res = await fetch('http://localhost:3001/api/text-to-sign', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sentence: text.trim() })
            });
            const data = await res.json();

            const isSprite = data.status === 'ok' && !!data.spriteUrl;
            const isLandmarks = data.status === 'ok' && data.frames && data.frames.length > 0;
            const isJpeg = data.status === 'ok' && data.totalFrames > 0;

            if (isSprite || isLandmarks || isJpeg) {
                setAnimWord(text.trim());
                setAnimArabicWords(data.arabic_words || []);
                setAnimEnglishWords(data.words || []);
                
                const totalFrames = isSprite ? data.totalFrames : (isLandmarks ? data.frames.length : data.totalFrames);
                setAnimTotal(totalFrames);

                const fps = data.fps || 30;

                if (isSprite) {
                    const spriteImg = new Image();
                    spriteImg.crossOrigin = 'anonymous';
                    await new Promise<void>((resolve) => {
                        spriteImg.onload = () => resolve();
                        spriteImg.onerror = () => resolve();
                        spriteImg.src = `http://localhost:3001${data.spriteUrl}`;
                    });
                    
                    const canvas = canvasRef.current;
                    if (canvas) {
                        setAnimState('animating');
                        const ctx = canvas.getContext('2d');
                        if (ctx) {
                            const fw = data.frameWidth || 800;
                            const fh = data.frameHeight || 600;
                            const cols = data.spriteCols || 6;
                            const playState: any = { fps, playing: true };
                            framePlayRef.current = playState;
                            let frameIdx = 0;
                            let lastTime = performance.now();
                            const interval = 1000 / fps;
                            
                            const playLoop = (now: number) => {
                                if (!playState.playing) return;
                                const elapsed = now - lastTime;
                                if (elapsed >= interval) {
                                    lastTime = now - (elapsed % interval);
                                    if (frameIdx < totalFrames) {
                                        const col = frameIdx % cols;
                                        const row = Math.floor(frameIdx / cols);
                                        ctx.clearRect(0, 0, canvas.width, canvas.height);
                                        
                                        const cw = canvas.width;
                                        const ch = canvas.height;
                                        const imgAspect = fw / fh;
                                        const canvasAspect = cw / ch;
                                        let drawW: number, drawH: number, drawX: number, drawY: number;
                                        if (canvasAspect > imgAspect) {
                                            drawH = ch; drawW = ch * imgAspect;
                                            drawX = (cw - drawW) / 2; drawY = 0;
                                        } else {
                                            drawW = cw; drawH = cw / imgAspect;
                                            drawX = 0; drawY = (ch - drawH) / 2;
                                        }
                                        
                                        ctx.drawImage(
                                            spriteImg,
                                            col * fw, row * fh, fw, fh,
                                            drawX, drawY, drawW, drawH
                                        );
                                        setAnimFrame(frameIdx);
                                    }
                                    frameIdx++;
                                    if (frameIdx >= totalFrames) {
                                        playState.playing = false;
                                        framePlayRef.current = null;
                                        setTimeout(() => setAnimState('idle'), 800);
                                        return;
                                    }
                                }
                                requestAnimationFrame(playLoop);
                            };
                            requestAnimationFrame(playLoop);
                        }
                    }
                } else {
                    let images: HTMLImageElement[] = [];

                    if (isJpeg && !isLandmarks) {
                        let loaded = 0;
                        const baseUrl = `http://localhost:3001${data.frameBaseUrl}`;
                        await new Promise<void>((resolve) => {
                            for (let i = 0; i < data.totalFrames; i++) {
                                const img = new Image();
                                img.onload = () => { loaded++; if (loaded === data.totalFrames) resolve(); };
                                img.onerror = () => { loaded++; if (loaded === data.totalFrames) resolve(); };
                                img.src = `${baseUrl}${String(i).padStart(4, '0')}.jpg`;
                                images[i] = img;
                            }
                        });
                    }

                    const canvas = canvasRef.current;
                    if (canvas) {
                        setAnimState('animating');
                        const ctx = canvas.getContext('2d');
                        if (ctx) {
                            const playState: any = { fps, playing: true };
                            if (isLandmarks) playState.frames = data.frames;
                            else playState.images = images;
                            
                            framePlayRef.current = playState;
                            let frameIdx = 0;
                            const interval = 1000 / fps;
                            let lastTime = performance.now();

                            const playLoop = (now: number) => {
                                if (!playState.playing) return;
                                const elapsed = now - lastTime;
                                if (elapsed >= interval) {
                                    lastTime = now - (elapsed % interval);
                                    const cw = canvas.width;
                                    const ch = canvas.height;

                                    if (frameIdx < totalFrames) {
                                        if (playState.frames && playState.frames[frameIdx]) {
                                            // Draw background
                                            const bgGrad = ctx.createLinearGradient(0, 0, 0, ch);
                                            bgGrad.addColorStop(0, '#0B0F14');
                                            bgGrad.addColorStop(1, '#111827');
                                            ctx.fillStyle = bgGrad;
                                            ctx.fillRect(0, 0, cw, ch);
                                            
                                            // Subtle grid
                                            ctx.strokeStyle = 'rgba(25,35,45,0.5)';
                                            ctx.lineWidth = 0.5;
                                            for (let y = 0; y < ch; y += 40) {
                                                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cw, y); ctx.stroke();
                                            }
                                            for (let x = 0; x < cw; x += 40) {
                                                ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ch); ctx.stroke();
                                            }

                                            drawSkeleton(ctx, cw, ch, playState.frames[frameIdx]);
                                        } else if (playState.images && playState.images[frameIdx]?.complete) {
                                            ctx.clearRect(0, 0, cw, ch);
                                            const img = playState.images[frameIdx];
                                            const imgAspect = img.naturalWidth / img.naturalHeight;
                                            const canvasAspect = cw / ch;

                                            let drawW: number, drawH: number, drawX: number, drawY: number;
                                            if (canvasAspect > imgAspect) {
                                                drawH = ch; drawW = ch * imgAspect;
                                                drawX = (cw - drawW) / 2; drawY = 0;
                                            } else {
                                                drawW = cw; drawH = cw / imgAspect;
                                                drawX = 0; drawY = (ch - drawH) / 2;
                                            }
                                            ctx.drawImage(img, drawX, drawY, drawW, drawH);
                                        }
                                    }
                                    setAnimFrame(frameIdx);
                                    frameIdx++;
                                    if (frameIdx >= totalFrames) {
                                        playState.playing = false;
                                        framePlayRef.current = null;
                                        setTimeout(() => setAnimState('idle'), 800);
                                        return;
                                    }
                                }
                                requestAnimationFrame(playLoop);
                            };
                            requestAnimationFrame(playLoop);
                        }
                    }
                }
            } else {
                setAnimState('notfound');
                setTimeout(() => setAnimState('idle'), 2500);
            }
        } catch (err) {
            console.error(err);
            setStatusMsg('Failed to connect to API server.');
            setAnimState('idle');
        }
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

                        {animState === 'animating' && animArabicWords.length > 0 && animTotal > 0 && (
                            <div className="absolute bottom-6 right-6 z-20 text-right">
                                {(() => {
                                    const idx = Math.min(Math.floor((animFrame / animTotal) * animArabicWords.length), animArabicWords.length - 1);
                                    const arabicWord = animArabicWords[idx] || '';
                                    const englishWord = animEnglishWords[idx] || '';
                                    return (
                                        <>
                                            <h2 className="font-display-hero text-4xl font-black text-white">{arabicWord}</h2>
                                            <p className="font-caption-xs text-xs text-[#555568] uppercase tracking-widest mt-1">{englishWord}</p>
                                        </>
                                    );
                                })()}
                            </div>
                        )}

                        {animState === 'notfound' && (
                            <div className="absolute bottom-6 left-0 right-0 flex justify-center z-10">
                                <div className="bg-[#0d0d14]/90 backdrop-blur-sm border border-amber-500/30 rounded-2xl px-8 py-4 text-center shadow-2xl">
                                    <p className="text-sm text-amber-400 font-medium">Word not in dataset yet</p>
                                    <p className="text-xs text-[#8888A0] mt-1">Try: {availWords.slice(0, 5).join(', ')}</p>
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
