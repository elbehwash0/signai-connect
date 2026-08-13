import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';

interface DictEntry {
    word: string;
    english: string;
    category: string;
}

interface Landmark     { x: number; y: number; z: number; }
interface LandmarkSet  { pose: Landmark[]; left_hand: Landmark[]; right_hand: Landmark[]; }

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

function drawSkeleton(ctx: CanvasRenderingContext2D, w: number, h: number, lm: LandmarkSet) {
    ctx.clearRect(0, 0, w, h);
    if (!lm) return;

    const px = (x: number) => x * w;
    const py = (y: number) => y * h;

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

const DICTIONARY_DATA: DictEntry[] = [
    { word: 'مرحباً', english: 'Hello', category: 'Greetings' },
    { word: 'شكراً', english: 'Thank You', category: 'Greetings' },
    { word: 'نعم', english: 'Yes', category: 'Common' },
    { word: 'أنا', english: 'I', category: 'Common' },
    { word: 'مدرسة', english: 'School', category: 'Places' },
    { word: 'طعام', english: 'Food', category: 'Needs' },
    { word: 'ماء', english: 'Water', category: 'Needs' }
];

function drawIdlePose(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0B0F14');
    grad.addColorStop(1, '#111827');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(25,35,45,0.5)';
    ctx.lineWidth = 0.5;
    for (let y = 0; y < h; y += 40) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let x = 0; x < w; x += 40) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }

    const spotGrad = ctx.createRadialGradient(w/2, h*0.38, 0, w/2, h*0.38, w*0.32);
    spotGrad.addColorStop(0, 'rgba(30,45,60,0.4)');
    spotGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = spotGrad;
    ctx.fillRect(0, 0, w, h);

    const cx = w / 2;
    const breathe = Math.sin(t * 0.002) * 2;
    const sway = Math.sin(t * 0.0015) * 1.5;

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

    const headY   = h * 0.14 + breathe;
    const neckY   = h * 0.20 + breathe;
    const shouldY = h * 0.26 + breathe;
    const hipY    = h * 0.52 + breathe;
    const kneeY   = h * 0.70;
    const footY   = h * 0.86;
    
    const lSh = cx - h * 0.16;
    const rSh = cx + h * 0.16;
    const lHip = cx - h * 0.08;
    const rHip = cx + h * 0.08;
    const lEl = cx - h * 0.24 + sway;
    const rEl = cx + h * 0.24 - sway;
    const elY = h * 0.40 + breathe;
    const lWr = cx - h * 0.26 + sway;
    const rWr = cx + h * 0.26 - sway;
    const wrY = h * 0.53 + breathe;

    const limbColor = 'rgb(155,170,180)';
    const limbLower = 'rgb(130,145,155)';
    const jointColor = 'rgb(185,195,200)';
    const torsoEdge = 'rgba(75,90,100,0.15)';

    ctx.save();
    ctx.fillStyle = torsoEdge;
    ctx.beginPath();
    ctx.moveTo(lSh, shouldY); ctx.lineTo(rSh, shouldY);
    ctx.lineTo(rHip, hipY); ctx.lineTo(lHip, hipY);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    line2(cx, neckY, cx, hipY, 'rgba(75,90,100,0.6)', 1.5);
    line2(cx, headY + 12, cx, neckY, limbColor, 1.5);
    line2(lSh, shouldY, rSh, shouldY, limbColor, 2);
    line2(lSh, shouldY, lEl, elY, limbColor, 2);
    line2(rSh, shouldY, rEl, elY, limbColor, 2);
    line2(lEl, elY, lWr, wrY, limbLower, 1.5);
    line2(rEl, elY, rWr, wrY, limbLower, 1.5);
    line2(lHip, hipY, rHip, hipY, limbColor, 2);
    line2(lHip, hipY, lHip - 4, kneeY, limbColor, 2);
    line2(rHip, hipY, rHip + 4, kneeY, limbColor, 2);
    line2(lHip - 4, kneeY, lHip - 2, footY, limbLower, 1.5);
    line2(rHip + 4, kneeY, rHip + 2, footY, limbLower, 1.5);

    ctx.save();
    ctx.shadowColor = 'rgba(170,180,185,0.3)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.ellipse(cx, headY, 14, 18, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgb(170,180,185)';
    ctx.fill();
    ctx.strokeStyle = 'rgb(125,135,140)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = 'rgba(145,155,160,0.3)';
    ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.moveTo(cx - 10, headY); ctx.lineTo(cx + 10, headY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, headY - 14); ctx.lineTo(cx, headY + 14); ctx.stroke();

    const joints: [number, number][] = [
        [lSh, shouldY], [rSh, shouldY],
        [lEl, elY], [rEl, elY],
        [lHip, hipY], [rHip, hipY],
        [lHip-4, kneeY], [rHip+4, kneeY],
    ];
    joints.forEach(([jx, jy]) => {
        dot2(jx, jy, 3.5, jointColor);
    });

    ctx.save();
    ctx.shadowColor = 'rgba(77,166,255,0.5)';
    ctx.shadowBlur = 10;
    dot2(lWr, wrY, 4, 'rgb(77,166,255)');
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(255,179,102,0.5)';
    ctx.shadowBlur = 10;
    dot2(rWr, wrY, 4, 'rgb(255,179,102)');
    ctx.restore();

    const particleCount = 15;
    for (let i = 0; i < particleCount; i++) {
        const px = (Math.sin(t * 0.0003 * (i + 1) + i * 2.1) * 0.5 + 0.5) * w;
        const py = (Math.cos(t * 0.0002 * (i + 1) + i * 1.7) * 0.5 + 0.5) * h;
        const alpha = (Math.sin(t * 0.003 + i) * 0.5 + 0.5) * 0.15 + 0.05;
        const size = 1 + Math.sin(t * 0.002 + i * 0.5) * 0.5;
        dot2(px, py, size, `rgba(180,190,200,${alpha})`);
    }
}

export default function DictionaryPage() {
    const navigate = useNavigate();
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedEntry, setSelectedEntry] = useState<DictEntry>(DICTIONARY_DATA[0]);
    const [fullDictionary, setFullDictionary] = useState<DictEntry[]>(DICTIONARY_DATA);
    
    // Animation state
    const [animState, setAnimState] = useState<'idle' | 'generating' | 'animating' | 'notfound'>('idle');
    const [isPlaying, setIsPlaying] = useState(false);
    const [speed, setSpeed] = useState(1.0);
    const [isLooping, setIsLooping] = useState(false);
    
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const tRef = useRef(0);
    
    // Playback state ref
    const playStateRef = useRef<any>(null);

    // Fetch the full dictionary from backend
    useEffect(() => {
        fetch('http://localhost:3001/api/dictionary-words')
            .then(res => res.json())
            .then(data => {
                if (data.status === 'ok' && data.words) {
                    setFullDictionary(data.words);
                }
            })
            .catch(err => console.error('Failed to fetch dictionary', err));
    }, []);

    // Filter logic: show starting words if search is empty, else search full dictionary
    const searchTrimmed = searchQuery.trim();
    const filteredData = searchTrimmed === '' 
        ? DICTIONARY_DATA 
        : fullDictionary.filter(entry => 
            entry.word.includes(searchTrimmed) || 
            entry.english.toLowerCase().includes(searchTrimmed.toLowerCase())
        );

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

    const animateWord = async (text: string) => {
        if (!text.trim()) return;

        setAnimState('generating');
        setIsPlaying(false);
        if (playStateRef.current) playStateRef.current.playing = false;
        playStateRef.current = null;

        try {
            const res = await fetch('http://localhost:3001/api/text-to-sign', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sentence: text.trim() })
            });
            const data = await res.json();
            
            if (data.status === 'ok' && data.spriteUrl) {
                const spriteImg = new Image();
                spriteImg.crossOrigin = 'anonymous';
                await new Promise<void>((resolve) => {
                    spriteImg.onload = () => resolve();
                    spriteImg.onerror = () => resolve();
                    spriteImg.src = `http://localhost:3001${data.spriteUrl}`;
                });
                playStateRef.current = { sprite: spriteImg, frameWidth: data.frameWidth || 800, frameHeight: data.frameHeight || 600, spriteCols: data.spriteCols || 6, totalFrames: data.totalFrames, fps: data.fps || 30, playing: true };
                setAnimState('animating');
                setIsPlaying(true);
                startPlaybackLoop();
            } else if (data.status === 'ok' && data.frames && data.frames.length > 0) {
                const fps = data.fps || 30;
                playStateRef.current = { frames: data.frames, fps, playing: true };
                setAnimState('animating');
                setIsPlaying(true);
                startPlaybackLoop();
            } else if (data.status === 'ok' && data.totalFrames > 0) {
                // Fallback to JPEG
                const images: HTMLImageElement[] = [];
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

                const fps = data.fps || 30;
                playStateRef.current = { images, fps, playing: true };
                setAnimState('animating');
                setIsPlaying(true);
                startPlaybackLoop();
            } else {
                setAnimState('notfound');
                setTimeout(() => setAnimState('idle'), 2500);
            }
        } catch (err) {
            console.error('Error fetching animation:', err);
            setAnimState('idle');
        }
    };

    const startPlaybackLoop = () => {
        const state = playStateRef.current;
        if (!state) return;
        
        state.playing = true;
        setIsPlaying(true);
        let frameIdx = 0;
        let lastTime = performance.now();

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const loop = (now: number) => {
            if (!playStateRef.current || !playStateRef.current.playing) return;
            
            const currentSpeed = (window as any).dictionarySpeed || 1.0;
            const interval = 1000 / (state.fps * currentSpeed);
            
            const elapsed = now - lastTime;
            if (elapsed >= interval) {
                lastTime = now - (elapsed % interval);
                
                const cw = canvas.width;
                const ch = canvas.height;
                const totalFrames = state.sprite ? state.totalFrames : (state.frames ? state.frames.length : (state.images ? state.images.length : 0));

                if (frameIdx < totalFrames) {
                    if (state.sprite) {
                        const col = frameIdx % state.spriteCols;
                        const row = Math.floor(frameIdx / state.spriteCols);
                        ctx.clearRect(0, 0, cw, ch);
                        // Scale to fit
                        const imgAspect = state.frameWidth / state.frameHeight;
                        const canvasAspect = cw / ch;
                        let drawW, drawH, drawX, drawY;
                        if (canvasAspect > imgAspect) {
                            drawH = ch; drawW = ch * imgAspect;
                            drawX = (cw - drawW) / 2; drawY = 0;
                        } else {
                            drawW = cw; drawH = cw / imgAspect;
                            drawX = 0; drawY = (ch - drawH) / 2;
                        }
                        ctx.drawImage(
                            state.sprite,
                            col * state.frameWidth, row * state.frameHeight,
                            state.frameWidth, state.frameHeight,
                            drawX, drawY, drawW, drawH
                        );
                    } else if (state.frames && state.frames[frameIdx]) {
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

                        drawSkeleton(ctx, cw, ch, state.frames[frameIdx]);
                    } else if (state.images && state.images[frameIdx]?.complete) {
                        ctx.clearRect(0, 0, cw, ch);
                        const img = state.images[frameIdx];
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
                
                frameIdx++;
                if (frameIdx >= totalFrames) {
                    if ((window as any).dictionaryIsLooping) {
                        frameIdx = 0;
                    } else {
                        playStateRef.current.playing = false;
                        setIsPlaying(false);
                        setAnimState('idle');
                        return;
                    }
                }
            }
            requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
    };

    // Keep global state for loop and speed so rAF sees it easily
    useEffect(() => {
        (window as any).dictionaryIsLooping = isLooping;
        (window as any).dictionarySpeed = speed;
    }, [isLooping, speed]);

    const handlePlayPause = () => {
        if (!playStateRef.current && !isPlaying) {
            animateWord(selectedEntry.word);
            return;
        }

        if (isPlaying) {
            setIsPlaying(false);
            if (playStateRef.current) playStateRef.current.playing = false;
        } else {
            if (playStateRef.current) {
                setIsPlaying(true);
                setAnimState('animating');
                startPlaybackLoop();
            } else {
                animateWord(selectedEntry.word);
            }
        }
    };

    const handleReplay = () => {
        if (playStateRef.current) {
            playStateRef.current.playing = false;
        }
        animateWord(selectedEntry.word);
    };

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
                    <h3 className="text-white font-bold mb-3">Words & Gestures</h3>
                    <div className="flex-grow overflow-y-auto space-y-1 pr-1">
                        {filteredData.length > 0 ? (
                            filteredData.map(entry => (
                                <button
                                    key={entry.word}
                                    onClick={() => {
                                        setSelectedEntry(entry);
                                        if (playStateRef.current) playStateRef.current.playing = false;
                                        setAnimState('idle');
                                        setIsPlaying(false);
                                        // Auto-play on select
                                        animateWord(entry.word);
                                    }}
                                    className={`w-full flex items-center justify-between px-4 py-3 rounded-xl transition-all ${selectedEntry.word === entry.word ? 'bg-gradient-to-r from-[#6C5CE7] to-[#6C5CE7]/80 text-white' : 'text-[#8888A0] hover:bg-white/[0.04] hover:text-[#F0F0F8]'} `}
                                >
                                    <div className="text-left">
                                        <span className="font-bold block">{entry.word}</span>
                                        <span className="text-xs opacity-80">{entry.english}</span>
                                    </div>
                                    <span className="text-xs bg-[#6C5CE7]/10 text-[#6C5CE7] border border-[#6C5CE7]/20 px-2 py-0.5 rounded-full">{entry.category}</span>
                                </button>
                            ))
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
                                <span className="text-white font-semibold">Generating 3D Animation...</span>
                            </div>
                        )}
                        {animState === 'notfound' && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-red-900/40 backdrop-blur-sm z-30">
                                <span className="material-symbols-outlined text-4xl text-red-500 mb-3">error</span>
                                <span className="text-white font-semibold">No sign available for this word yet.</span>
                            </div>
                        )}

                        {/* Arabic & English Overlay */}
                        <div className="absolute bottom-6 right-6 z-20 text-right">
                            <h2 className="text-4xl font-black text-white">{selectedEntry.word}</h2>
                            <p className="font-caption-xs text-xs text-[#8888A0] uppercase tracking-widest mt-1">{selectedEntry.english}</p>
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
