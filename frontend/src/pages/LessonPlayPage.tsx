import { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

interface LessonWord {
    word: string;
    english: string;
}

const UNIT_WORDS: Record<number, LessonWord[]> = {
    1: [
        { word: 'مرحباً', english: 'Hello' },
        { word: 'شكراً', english: 'Thank You' },
        { word: 'نعم', english: 'Yes' },
        { word: 'الوداع', english: 'Bye' }
    ],
    2: [
        { word: 'طعام', english: 'Food' },
        { word: 'ماء', english: 'Water' },
        { word: 'مدرسة', english: 'School' },
        { word: 'بنك', english: 'Bank' }
    ],
    3: [
        { word: 'سعيد', english: 'Happy' },
        { word: 'حزين', english: 'Sad' },
        { word: 'غاضب', english: 'Angry' },
        { word: 'مدهش', english: 'Amazing' }
    ]
};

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


export default function LessonPlayPage() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const unitId = parseInt(searchParams.get('unit') || '1');
    const words = UNIT_WORDS[unitId] || UNIT_WORDS[1];
    const myId = localStorage.getItem('user_id') || '';

    const [currentWordIdx, setCurrentWordIdx] = useState(0);
    const [maxUnlockedIdx, setMaxUnlockedIdx] = useState(0);
    const [isUnitFinished, setIsUnitFinished] = useState(false);

    // Animation state
    const [animState, setAnimState] = useState<'idle' | 'generating' | 'animating' | 'notfound'>('idle');
    const [isPlaying, setIsPlaying] = useState(false);
    
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const tRef = useRef(0);
    
    // Playback state ref
    const playStateRef = useRef<{ images: HTMLImageElement[]; fps: number; playing: boolean } | null>(null);

    const unitsKey = myId ? `signai_units_user_${myId}` : 'signai_units';
    const unlockedKey = myId ? `signai_unlocked_unit_${unitId}_user_${myId}` : `signai_unlocked_unit_${unitId}`;

    // Check if the unit is finished
    useEffect(() => {
        const storedUnits = localStorage.getItem(unitsKey);
        if (storedUnits) {
            try {
                const units = JSON.parse(storedUnits);
                const currentUnit = units.find((u: any) => u.id === unitId);
                if (currentUnit && currentUnit.isFinished) {
                    setIsUnitFinished(true);
                }
            } catch (e) {}
        }
    }, [unitId, unitsKey]);

    // Save/load unlocked state for this unit from localStorage
    useEffect(() => {
        const stored = localStorage.getItem(unlockedKey);
        if (stored) {
            setMaxUnlockedIdx(parseInt(stored));
        } else {
            setMaxUnlockedIdx(0);
        }
    }, [unlockedKey]);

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
            
            if (data.status === 'ok' && data.totalFrames > 0) {
                // Preload images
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
            
            const interval = 1000 / state.fps;
            const elapsed = now - lastTime;

            if (elapsed > interval) {
                lastTime = now - (elapsed % interval);
                
                if (frameIdx < state.images.length && state.images[frameIdx]?.complete) {
                    const cw = canvas.width;
                    const ch = canvas.height;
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

                    // Add subtle glow behind
                    ctx.save();
                    ctx.shadowColor = 'rgba(43,108,238,0.2)';
                    ctx.shadowBlur = 30;
                    ctx.drawImage(img, drawX, drawY, drawW, drawH);
                    ctx.restore();
                }

                frameIdx++;
                if (frameIdx >= state.images.length) {
                    // Sequence finished
                    state.playing = false;
                    setIsPlaying(false);
                    setAnimState('idle');
                    return; // End loop
                }
            }
            requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
    };

    // Trigger animation when currentWordIdx changes
    useEffect(() => {
        const activeWord = words[currentWordIdx];
        if (activeWord) {
            animateWord(activeWord.word);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentWordIdx]);

    const handleWordSelect = (idx: number) => {
        if (!isUnitFinished && idx > maxUnlockedIdx) return; // Locked!
        setCurrentWordIdx(idx);
    };

    const handleNext = () => {
        if (currentWordIdx < words.length - 1) {
            const nextIdx = currentWordIdx + 1;
            // Mark current as completed and unlock next (only if not already in review mode)
            if (!isUnitFinished && currentWordIdx === maxUnlockedIdx) {
                const newMax = maxUnlockedIdx + 1;
                setMaxUnlockedIdx(newMax);
                localStorage.setItem(unlockedKey, newMax.toString());
            }
            setCurrentWordIdx(nextIdx);
        } else {
            // Last lesson reached
            if (isUnitFinished) {
                // Review mode: wrap back to first lesson silently
                setCurrentWordIdx(0);
            } else {
                // First-time completion: update unit status and celebrate
                const storedUnits = localStorage.getItem(unitsKey);
                if (storedUnits) {
                    try {
                        const units = JSON.parse(storedUnits);
                        const updated = units.map((u: any) => {
                            if (u.id === unitId) {
                                return { ...u, isFinished: true, progress: u.totalLessons };
                            }
                            // Unlock next unit if this one is finished
                            if (u.id === unitId + 1) {
                                return { ...u, isLocked: false };
                            }
                            return u;
                        });
                        localStorage.setItem(unitsKey, JSON.stringify(updated));
                    } catch (e) {}
                }
                alert("Congratulations! You completed the unit!");
                navigate('/lessons');
            }
        }
    };

    const handlePrev = () => {
        if (currentWordIdx > 0) {
            setCurrentWordIdx(prev => prev - 1);
        }
    };

    const handleReplay = () => {
        if (animState === 'animating') return;
        const activeWord = words[currentWordIdx];
        if (activeWord) {
            animateWord(activeWord.word);
        }
    };

    const activeWord = words[currentWordIdx];

    return (
        <div className="bg-[#06060b] text-[#F0F0F8] font-body-base antialiased min-h-screen flex">
            {/* Left Sidebar: Sequential Word Selector */}
            <aside className="w-64 bg-[#06060b] border-r border-white/[0.06]/50 flex flex-col pt-16 z-20">
                <div className="px-5 py-4 border-b border-white/[0.06]/50">
                    <h3 className="text-white font-bold text-sm uppercase tracking-wider">Unit Vocabulary</h3>
                </div>
                <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                    {words.map((w, idx) => {
                        const isLocked = !isUnitFinished && idx > maxUnlockedIdx;
                        const isCurrent = idx === currentWordIdx;
                        const isCompleted = isUnitFinished || idx < maxUnlockedIdx;

                        return (
                            <button
                                key={w.word}
                                disabled={isLocked}
                                onClick={() => handleWordSelect(idx)}
                                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-medium transition-all ${isCurrent ? 'bg-[#6C5CE7] text-white' : isLocked ? 'text-[#8888A0]/30 cursor-not-allowed' : 'text-[#8888A0] hover:bg-[#0d0d14] hover:text-[#8888A0]'}`}
                            >
                                <span className="truncate">{w.word} ({w.english})</span>
                                {isLocked ? (
                                    <span className="material-symbols-outlined text-sm text-[#8888A0]/30">lock</span>
                                ) : isCompleted ? (
                                    <span className="material-symbols-outlined text-sm text-[#26e466]">check_circle</span>
                                ) : (
                                    <span className="material-symbols-outlined text-sm">play_circle</span>
                                )}
                            </button>
                        );
                    })}
                </nav>
            </aside>

            {/* Main Stage */}
            <div className="flex-grow flex flex-col min-h-screen">
                <header className="sticky top-0 z-30 flex items-center justify-between h-16 px-6 bg-[#06060b]/80 backdrop-blur-xl border-b border-white/[0.06]/50">
                    <button onClick={() => navigate('/lessons')} className="text-[#8888A0] hover:text-white transition-colors flex items-center gap-1.5 text-xs font-semibold">
                        <span className="material-symbols-outlined text-sm">arrow_back</span>
                        <span>Back to Lessons</span>
                    </button>
                    <span className="text-white font-bold text-xs">Learning Unit {unitId}</span>
                    <div className="w-10" />
                </header>

                <main className="flex-1 flex flex-col p-6 items-center justify-center">
                    <div className="w-full max-w-2xl flex flex-col items-center">
                        
                        {/* Animation Display Card */}
                        <div className="relative w-full aspect-video bg-[#06060b] border border-white/[0.06]/50 rounded-2xl overflow-hidden shadow-lg flex items-center justify-between px-6">
                            
                            {/* Prev Control Button */}
                            <button
                                onClick={handlePrev}
                                disabled={currentWordIdx === 0}
                                className={`w-10 h-10 rounded-full flex items-center justify-center bg-[#0d0d14]/80 border border-white/[0.06]/50 text-white hover:bg-[#6C5CE7]/20 transition-all z-20 ${currentWordIdx === 0 ? 'opacity-20 cursor-not-allowed' : 'hover:scale-105'}`}
                            >
                                <span className="material-symbols-outlined">chevron_left</span>
                            </button>

                            {/* Middle Animation Display */}
                            <div ref={stageRef} className="absolute inset-0 flex flex-col items-center justify-center relative flex-1 mx-4 h-full">
                                <canvas ref={canvasRef} className="absolute inset-0 w-full h-full rounded-lg" />
                                
                                {animState === 'generating' && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 backdrop-blur-sm z-30 rounded-lg">
                                        <div className="w-12 h-12 border-4 border-white/20 border-t-[#2b6cee] rounded-full animate-spin mb-4" />
                                        <span className="text-white font-bold text-sm">Translating Sign...</span>
                                    </div>
                                )}

                                {animState === 'notfound' && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-red-900/40 backdrop-blur-sm z-30 rounded-lg">
                                        <span className="material-symbols-outlined text-red-500 text-5xl mb-2">error</span>
                                        <span className="text-white font-bold">Sign not available</span>
                                        <span className="text-red-200 text-sm mt-1 text-center px-4">Sorry, we don't have this word in our dictionary yet.</span>
                                    </div>
                                )}
                            </div>

                            {/* Next Control Button */}
                            <button
                                onClick={handleNext}
                                className="w-10 h-10 rounded-full flex items-center justify-center bg-[#0d0d14]/80 border border-white/[0.06]/50 text-white hover:bg-[#6C5CE7]/20 hover:scale-105 transition-all z-20"
                            >
                                <span className="material-symbols-outlined">chevron_right</span>
                            </button>
                        </div>

                        {/* Text description overlay */}
                        <div className="mt-6 text-center space-y-1">
                            <h2 className="text-4xl font-black text-white">{activeWord.word}</h2>
                            <p className="text-sm text-[#8888A0] uppercase tracking-widest">{activeWord.english}</p>
                        </div>

                        {/* Study Controls */}
                        <div className="mt-8 flex gap-4">
                            <button onClick={handleReplay} disabled={animState === 'animating'} className={`px-6 py-3 bg-[#0d0d14] hover:bg-[#6C5CE7]/10 border border-white/[0.06]/50 text-white hover:text-[#b2c5ff] rounded-xl text-sm font-semibold flex items-center gap-2 transition-all ${animState === 'animating' ? 'opacity-50 cursor-not-allowed' : ''}`}>
                                <span className="material-symbols-outlined text-lg">replay</span>
                                <span>Replay Sign</span>
                            </button>

                            <button onClick={handleNext} className="px-6 py-3 bg-[#6C5CE7] hover:bg-[#6C5CE7]/90 text-white rounded-xl text-sm font-semibold flex items-center gap-2 shadow-[0_0_15px_rgba(43,108,238,0.4)] transition-all">
                                <span>Mark Learned</span>
                                <span className="material-symbols-outlined text-lg">check</span>
                            </button>
                        </div>
                    </div>
                </main>
            </div>
        </div>
    );
}
