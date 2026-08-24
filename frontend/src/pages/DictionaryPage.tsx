import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { drawSkeleton, drawStage, fitBox, labelAtFrame, loadImage, type WordBoundary } from '../lib/skeleton';
import { requestSign, fetchDictionaryWords, absoluteSignUrl, type SignResponse } from '../lib/signApi';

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

const TIER_CLASS: Record<Tier, string> = {
    ready: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    fetch: 'bg-sky-500/10 text-sky-400 border-sky-500/20',
    unavailable: 'bg-white/[0.04] text-[#6b6b80] border-white/[0.06]',
};

/**
 * Rows put into the DOM at a time. The joined dictionary is ~2200 entries; the
 * browser handles that list fine, but not as 2200 mounted buttons.
 */
const PAGE_SIZE = 200;

function drawIdlePose(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    drawStage(ctx, w, h);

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
    const [entries, setEntries] = useState<DictEntry[]>([]);
    const [counts, setCounts] = useState<Partial<Record<Tier, number>>>({});
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [tierFilter, setTierFilter] = useState<'all' | Tier>('ready');
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
    const [selectedEntry, setSelectedEntry] = useState<DictEntry | null>(null);

    // Animation state
    const [animState, setAnimState] = useState<'idle' | 'generating' | 'animating' | 'notfound'>('idle');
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
        const query = (text || '').trim();
        if (!query) return;

        setAnimState('generating');
        setIsPlaying(false);
        setAnimBoundaries([]);
        setAnimFrame(0);
        if (playStateRef.current) playStateRef.current.playing = false;
        playStateRef.current = null;

        let data: SignResponse;
        try {
            // Landmarks mode: joints over the wire, drawn here. Sprite mode had
            // Python render 800x600 OpenCV frames into a JPEG grid first, which is
            // several seconds of work for a picture this canvas already draws.
            data = await requestSign(query, { mode: 'landmarks' });
        } catch (err: any) {
            if (err?.payload) {
                setAnimState('notfound');
                setTimeout(() => setAnimState('idle'), 2500);
            } else {
                console.error('Error fetching animation:', err);
                setAnimState('idle');
            }
            return;
        }

        setAnimBoundaries(data.word_boundaries || []);

        if (data.frames && data.frames.length > 0) {
            playStateRef.current = {
                frames: data.frames,
                totalFrames: Math.min(data.frames.length, data.totalFrames || data.frames.length),
                fps: data.fps || 30,
                playing: true,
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
            };
        } else {
            setAnimState('notfound');
            setTimeout(() => setAnimState('idle'), 2500);
            return;
        }

        setAnimState('animating');
        setIsPlaying(true);
        startPlaybackLoop();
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

        const totalFrames = state.totalFrames || 0;

        const loop = (now: number) => {
            if (!playStateRef.current || !playStateRef.current.playing) return;

            const currentSpeed = (window as any).dictionarySpeed || 1.0;
            const interval = 1000 / (state.fps * currentSpeed);

            const elapsed = now - lastTime;
            if (elapsed >= interval) {
                lastTime = now - (elapsed % interval);

                const cw = canvas.width;
                const ch = canvas.height;

                // Draw, then advance. Incrementing first left the canvas showing a
                // frame past the end of the clip for one tick.
                if (state.sprite) {
                    const box = fitBox(cw, ch, state.frameWidth, state.frameHeight);
                    ctx.clearRect(0, 0, cw, ch);
                    ctx.drawImage(
                        state.sprite,
                        (frameIdx % state.spriteCols) * state.frameWidth,
                        Math.floor(frameIdx / state.spriteCols) * state.frameHeight,
                        state.frameWidth, state.frameHeight,
                        box.x, box.y, box.w, box.h,
                    );
                } else if (state.frames && state.frames[frameIdx]) {
                    drawStage(ctx, cw, ch);
                    drawSkeleton(ctx, cw, ch, state.frames[frameIdx]);
                } else if (state.images && state.images[frameIdx]?.complete) {
                    const img = state.images[frameIdx];
                    if (img.naturalWidth) {
                        const box = fitBox(cw, ch, img.naturalWidth, img.naturalHeight);
                        ctx.clearRect(0, 0, cw, ch);
                        ctx.drawImage(img, box.x, box.y, box.w, box.h);
                    }
                }
                setAnimFrame(frameIdx);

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
        if (!selectedEntry) return;

        if (!playStateRef.current && !isPlaying) {
            animateWord(selectedEntry.word || selectedEntry.english);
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
                animateWord(selectedEntry.word || selectedEntry.english);
            }
        }
    };

    const handleReplay = () => {
        if (!selectedEntry) return;
        if (playStateRef.current) {
            playStateRef.current.playing = false;
        }
        animateWord(selectedEntry.word || selectedEntry.english);
    };

    const selectEntry = (entry: DictEntry) => {
        setSelectedEntry(entry);
        if (playStateRef.current) playStateRef.current.playing = false;
        playStateRef.current = null;
        setAnimState('idle');
        setIsPlaying(false);
        // A word with no clip anywhere would just spin and fail; say so instead.
        if (entry.tier === 'unavailable') {
            setAnimState('notfound');
            return;
        }
        animateWord(entry.word || entry.english);
    };

    const visible = filteredData.slice(0, visibleCount);
    // The sign on screen right now — a phrase can expand to several signs.
    const currentLabel = animState === 'animating'
        ? labelAtFrame(animBoundaries, animFrame)
        : null;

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
                    <div className="flex items-baseline justify-between mb-3">
                        <h3 className="text-white font-bold">Words &amp; Gestures</h3>
                        <span className="text-[11px] text-[#6b6b80]">
                            {loading ? 'loading…' : `${filteredData.length} of ${entries.length}`}
                        </span>
                    </div>

                    {/* Availability filter. The counts are the honest ones from the
                        server: how many words can actually be signed, not how many
                        rows the dictionary file happens to have. */}
                    <div className="flex gap-1.5 mb-3 flex-wrap">
                        {([
                            ['ready', `Instant${counts.ready ? ` (${counts.ready})` : ''}`],
                            ['fetch', `Downloads${counts.fetch ? ` (${counts.fetch})` : ''}`],
                            ['unavailable', `No sign${counts.unavailable ? ` (${counts.unavailable})` : ''}`],
                            ['all', 'All'],
                        ] as [typeof tierFilter, string][]).map(([value, label]) => (
                            <button
                                key={value}
                                onClick={() => setTierFilter(value)}
                                className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                                    tierFilter === value
                                        ? 'bg-[#6C5CE7]/15 text-[#6C5CE7] border-[#6C5CE7]/30'
                                        : 'text-[#8888A0] border-white/[0.06] hover:text-[#F0F0F8] hover:bg-white/[0.04]'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    {loadError && (
                        <p className="text-amber-400/90 text-xs mb-2">{loadError}</p>
                    )}

                    <div className="flex-grow overflow-y-auto space-y-1 pr-1">
                        {loading ? (
                            <p className="text-[#8888A0] text-sm p-4 text-center">Loading dictionary…</p>
                        ) : visible.length > 0 ? (
                            <>
                                {visible.map((entry, i) => (
                                    <button
                                        key={`${entry.english}|${entry.word}|${i}`}
                                        onClick={() => selectEntry(entry)}
                                        className={`w-full flex items-center justify-between gap-2 px-4 py-3 rounded-xl transition-all ${selectedEntry && selectedEntry.word === entry.word && selectedEntry.english === entry.english ? 'bg-gradient-to-r from-[#6C5CE7] to-[#6C5CE7]/80 text-white' : 'text-[#8888A0] hover:bg-white/[0.04] hover:text-[#F0F0F8]'} ${entry.tier === 'unavailable' ? 'opacity-60' : ''}`}
                                    >
                                        <div className="text-left min-w-0">
                                            <span className="font-bold block truncate" dir="auto">{entry.word || entry.english}</span>
                                            <span className="text-xs opacity-80 block truncate">{entry.english}</span>
                                        </div>
                                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${TIER_CLASS[entry.tier]}`}>
                                            {TIER_LABEL[entry.tier]}
                                        </span>
                                    </button>
                                ))}
                                {filteredData.length > visible.length && (
                                    <button
                                        onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                                        className="w-full py-2.5 mt-1 text-xs font-semibold text-[#6C5CE7] hover:bg-white/[0.04] rounded-xl transition-colors"
                                    >
                                        Show {Math.min(PAGE_SIZE, filteredData.length - visible.length)} more
                                        <span className="text-[#6b6b80] ml-1">
                                            ({filteredData.length - visible.length} left)
                                        </span>
                                    </button>
                                )}
                            </>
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
                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/50 backdrop-blur-sm z-30">
                                <span className="material-symbols-outlined text-4xl text-amber-500 mb-3">info</span>
                                <span className="text-white font-semibold">No sign recorded for this word yet.</span>
                                <span className="text-[#8888A0] text-xs mt-1">
                                    Filter to “Instant” to see the words that play right now.
                                </span>
                            </div>
                        )}

                        {/* Arabic & English Overlay */}
                        <div className="absolute bottom-6 right-6 z-20 text-right">
                            <h2 className="text-4xl font-black text-white" dir="auto">
                                {selectedEntry ? (selectedEntry.word || selectedEntry.english) : ''}
                            </h2>
                            <p className="font-caption-xs text-xs text-[#8888A0] uppercase tracking-widest mt-1">
                                {selectedEntry?.english}
                                {/* A phrase expands to several signs; name the one on screen. */}
                                {currentLabel && animBoundaries.length > 1 && (
                                    <span className="ml-2 text-[#6C5CE7]">
                                        {currentLabel.word} {currentLabel.index + 1}/{animBoundaries.length}
                                    </span>
                                )}
                            </p>
                            {selectedEntry && (
                                <span className={`inline-block mt-2 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${TIER_CLASS[selectedEntry.tier]}`}>
                                    {TIER_LABEL[selectedEntry.tier]}
                                    {selectedEntry.source ? ` · ${selectedEntry.source}` : ''}
                                </span>
                            )}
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
