import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import PageShell from '../components/ui/PageShell';
import Card from '../components/ui/Card';
import Button, { ButtonLink } from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import {
    ArrowBack,
    Check,
    ChevronLeft,
    ChevronRight,
    Warning,
} from '../components/ui/icons';
import {
    createPacer,
    drawSkeleton,
    drawStage,
    idlePose,
} from '../lib/skeleton';
import { buildDrawer, type FrameDrawer } from '../lib/signPlayback';
import { requestSign, SIGN_API_BASE } from '../lib/signApi';
import { UNIT_WORDS, unitsKey, unlockedKey, type Unit } from '../lib/lessons';
import { directional, useMotion } from '../lib/motion';

/**
 * One unit, one sign at a time.
 *
 * Three things were wrong here beyond the palette. The playback loop advanced
 * exactly one frame per animation frame, so the clip ran at whatever rate the
 * display happened to deliver — the same defect the translator already fixed by
 * routing through `createPacer`. It understood only loose per-frame JPEGs, a
 * payload shape the service stopped producing, so every sign 404'd and the stage
 * silently stayed empty; it now shares `buildDrawer` with the translator, which
 * handles landmarks, sprite sheets and loose frames alike. And it re-implemented
 * the letterbox arithmetic instead of using `fitBox`.
 *
 * The storage keys came from local template literals duplicating
 * `lib/lessons.ts`; a change in one place silently orphaned progress written by
 * the other. They are imported now.
 *
 * Finishing a unit used to fire `alert()`. It says its piece in a panel on the
 * page instead, so you can read it, and choose where to go next.
 *
 * The sidebar list of every word in the unit is gone. It filled a tall container
 * with four rows and left the rest of it empty, and it duplicated information the
 * stage already carries. One sign is on screen at a time now, moved through with
 * the arrows either side of the stage (or the keyboard's), and the segmented rail
 * above it keeps the "where am I in the unit" answer the list was really for —
 * still clickable, still lock-aware, in a fraction of the space.
 */
/**
 * How much larger than a strict letterbox fit the figure is drawn. `idlePose` leaves
 * roughly 15% of the virtual stage empty above the crown, so this grows the body
 * into that dead band instead of off the canvas. Nothing overlays this stage, so
 * there is no bottom inset to reserve here.
 */
const SKELETON_ZOOM = 1.14;

function drawIdle(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
    drawStage(ctx, w, h);
    drawSkeleton(ctx, w, h, idlePose(t), { time: t / 1000, zoom: SKELETON_ZOOM });
}

/**
 * One of the two arrows flanking the stage.
 *
 * Sits *inside* the stage, over its own dark field, rather than straddling the light
 * card edge: on the dark field a single translucent disc with a hairline reads as one
 * deliberate control at any size, where a half-in/half-out button reads as a stray
 * chip. It grows and brightens on hover and the icon nudges the way it moves you.
 */
function StageArrow({
    side,
    onClick,
    label,
    disabled = false,
    finish = false,
}: {
    side: 'left' | 'right';
    onClick: () => void;
    label: string;
    disabled?: boolean;
    /**
     * The right-hand control on the unit's last sign. There is nothing further to
     * move to, so a third identical chevron would be a lie about what the click
     * does — it becomes a filled tick that says the unit is finished by it.
     */
    finish?: boolean;
}) {
    const Icon = finish ? Check : side === 'left' ? ChevronLeft : ChevronRight;
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            aria-label={label}
            title={label}
            className={`group absolute top-1/2 z-20 -translate-y-1/2 inline-flex size-14 items-center justify-center rounded-full shadow-[0_8px_30px_rgba(0,0,0,0.35)] backdrop-blur-md transition-[transform,background-color,border-color,box-shadow,color,opacity] duration-200 motion-reduce:transform-none enabled:cursor-pointer enabled:hover:scale-105 enabled:active:scale-95 disabled:opacity-25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                finish
                    ? 'border border-accent bg-accent text-on-accent enabled:hover:bg-accent-hover'
                    : 'border border-white/15 bg-white/10 text-white/80 enabled:hover:border-white/30 enabled:hover:bg-white/20 enabled:hover:text-white'
            } motion-reduce:transform-none ${side === 'left' ? 'left-4 sm:left-6' : 'right-4 sm:right-6'}`}
        >
            <Icon
                aria-hidden="true"
                className={`size-7 transition-transform duration-200 motion-reduce:transform-none ${
                    finish
                        ? ''
                        : side === 'left'
                          ? 'group-enabled:group-hover:-translate-x-0.5'
                          : 'group-enabled:group-hover:translate-x-0.5'
                }`}
            />
        </button>
    );
}

type AnimState = 'idle' | 'generating' | 'animating' | 'notfound' | 'offline';

export default function LessonPlayPage() {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const unitId = Number.parseInt(params.get('unit') || '1', 10) || 1;
    const words = UNIT_WORDS[unitId] || UNIT_WORDS[1];
    const myId = localStorage.getItem('user_id') || '';
    const { fadeUp, reduced } = useMotion();

    const [idx, setIdx] = useState(0);
    /* Which way the last move went, so the word block knows which way to slide. */
    const [dir, setDir] = useState(1);
    const [maxUnlocked, setMaxUnlocked] = useState(0);
    const [unitFinished, setUnitFinished] = useState(false);
    const [celebrate, setCelebrate] = useState(false);
    const [anim, setAnim] = useState<AnimState>('idle');
    const wordVariants = reduced
        ? fadeUp
        : directional(dir > 0 ? 'left' : 'right', { distance: 12, tier: 'ui' });

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const playRef = useRef<{ draw: FrameDrawer; total: number; fps: number; playing: boolean } | null>(
        null,
    );

    const uKey = unitsKey(myId);
    const lKey = unlockedKey(unitId, myId);

    /* Review mode: a finished unit unlocks every sign in it. */
    useEffect(() => {
        try {
            const stored = localStorage.getItem(uKey);
            if (!stored) return;
            const units: Unit[] = JSON.parse(stored);
            setUnitFinished(Boolean(units.find((u) => u.id === unitId)?.isFinished));
        } catch {
            /* Corrupt JSON means no review mode. Nothing to tell the user. */
        }
    }, [uKey, unitId]);

    useEffect(() => {
        const stored = localStorage.getItem(lKey);
        setMaxUnlocked(stored ? Number.parseInt(stored, 10) || 0 : 0);
    }, [lKey]);

    /* The canvas is sized in device pixels from its box, so the skeleton is not
       drawn once and then stretched by CSS. */
    useEffect(() => {
        const stage = stageRef.current;
        const canvas = canvasRef.current;
        if (!stage || !canvas) return;
        const fit = () => {
            const w = stage.clientWidth;
            const h = stage.clientHeight;
            if (w > 0 && h > 0) {
                canvas.width = w;
                canvas.height = h;
            }
        };
        fit();
        const obs = new ResizeObserver(fit);
        obs.observe(stage);
        return () => obs.disconnect();
    }, []);

    /* Resting figure whenever nothing is playing. */
    useEffect(() => {
        if (anim === 'animating') return;
        let raf = 0;
        const loop = () => {
            const ctx = canvasRef.current?.getContext('2d');
            if (ctx) drawIdle(ctx, ctx.canvas.width, ctx.canvas.height, Date.now());
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
    }, [anim]);

    const play = useCallback(() => {
        const state = playRef.current;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!state || !canvas || !ctx) return;

        state.playing = true;
        const pacer = createPacer(state.fps);
        pacer.reset(performance.now());
        let frame = 0;
        let shown = 0;

        const loop = (now: number) => {
            if (playRef.current !== state || !state.playing) return;
            const steps = pacer.tick(now);
            if (steps > 0) shown = frame;
            // Every tick draws, at the fractional position between the two
            // recorded frames either side of the playhead, so the sign moves at
            // the display's refresh rate rather than the clip's 30fps.
            state.draw(ctx, canvas.width, canvas.height, shown + pacer.phase());
            if (steps > 0) {
                frame += steps;
                if (frame >= state.total) {
                    state.playing = false;
                    setAnim('idle');
                    return;
                }
            }
            requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
    }, []);

    const animateWord = useCallback(
        async (text: string) => {
            if (!text.trim()) return;
            if (playRef.current) playRef.current.playing = false;
            playRef.current = null;
            setAnim('generating');

            try {
                /* `literal` because a lesson word is looked up on its own, not read
                   as a token inside a sentence. */
                const data = await requestSign(text.trim(), { literal: true });
                const draw = await buildDrawer(data, 0, SKELETON_ZOOM);
                const total = data.frames?.length || data.totalFrames || 0;
                if (!draw || total <= 0) {
                    setAnim('notfound');
                    return;
                }
                playRef.current = { draw, total, fps: data.fps || 30, playing: true };
                setAnim('animating');
                play();
            } catch (err) {
                /* Two different failures, and the visitor can act on the difference.
                   `requestSign` attaches the service's own reply as `payload` when
                   it answered and refused; a service that is not running throws a
                   bare network error with nothing attached. */
                const answered = Boolean((err as { payload?: unknown }).payload);
                setAnim(answered ? 'notfound' : 'offline');
            }
        },
        [play],
    );

    useEffect(() => {
        const w = words[idx];
        if (w) animateWord(w.word);
    }, [idx, words, animateWord]);

    /* Stop the loop when the page goes away, so it does not draw into a
       detached canvas. */
    useEffect(
        () => () => {
            if (playRef.current) playRef.current.playing = false;
        },
        [],
    );

    const finishUnit = () => {
        try {
            const stored = localStorage.getItem(uKey);
            if (stored) {
                const units: Unit[] = JSON.parse(stored);
                const updated = units.map((u) => {
                    if (u.id === unitId)
                        return { ...u, isFinished: true, progress: u.totalLessons };
                    if (u.id === unitId + 1) return { ...u, isLocked: false };
                    return u;
                });
                localStorage.setItem(uKey, JSON.stringify(updated));
            }
        } catch {
            /* Progress is best-effort local state; the panel still shows. */
        }
        setUnitFinished(true);
        setCelebrate(true);
    };

    const next = () => {
        if (idx < words.length - 1) {
            if (!unitFinished && idx === maxUnlocked) {
                const n = maxUnlocked + 1;
                setMaxUnlocked(n);
                localStorage.setItem(lKey, String(n));
            }
            setDir(1);
            setIdx(idx + 1);
            return;
        }
        if (unitFinished) {
            setDir(1);
            setIdx(0);
        } else finishUnit();
    };

    const prev = () => {
        if (idx === 0) return;
        setDir(-1);
        setIdx(idx - 1);
    };

    /* Jump straight to a sign from the rail. Locked signs are not reachable, which
       is the same rule the arrows follow. */
    const jump = (i: number) => {
        if (!unitFinished && i > maxUnlocked) return;
        if (i === idx) return;
        setDir(i > idx ? 1 : -1);
        setIdx(i);
    };

    /* The arrows are the page's main control, so the keyboard's arrows drive it
       too. Ignored while typing anywhere, and while the celebration panel owns the
       screen. */
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (celebrate) return;
            const el = e.target as HTMLElement | null;
            if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
            if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
            if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    const word = words[idx];
    const atStart = idx === 0;
    const lastSign = idx === words.length - 1;

    return (
        <PageShell
            fullHeight
            footer={false}
            contained={false}
        >
            {/* `contained` is off above because its `py-14` and 1280px cap were spending
                112px of height and ~280px of width that this page needs for the stage.
                The padding here is this page's own, deliberately tighter. */}
            {/* No wrapper stagger. `lib/routeReveal` walks this page like every
                other one, and it is the reason the stage is safe: `blurs()` returns
                false for any element that is or contains the canvas stage, so the
                figure never has a filter put on it. The mount stagger that used to
                be here wrote an inline `opacity` onto all five blocks, which makes
                the walk skip them — and it re-ran on every remount of the page.
                The word block below keeps its own animation: it is keyed on the
                sign index, so it is local state, not a route reveal. */}
            <div className="mx-auto flex h-full w-full max-w-[1400px] flex-col justify-center gap-3 px-4 py-4 sm:px-6 lg:px-8">
                {/* ── Header ── back out, which unit, where in it. */}
                <div className="flex shrink-0 items-center justify-between gap-3">
                    <ButtonLink to="/lessons" variant="ghost" size="sm">
                        <ArrowBack aria-hidden="true" className="size-4" />
                        All units
                    </ButtonLink>
                    <div className="flex items-center gap-3">
                        {unitFinished && <Badge tone="success">Review</Badge>}
                        <p className="text-body-sm text-ink-3 nums">
                            Sign {idx + 1} of {words.length}
                        </p>
                    </div>
                </div>

                {/* ── The rail ──
                    What the sidebar list was actually for: position in the unit, and a
                    way to jump. One segment per sign — filled for the ones behind you,
                    accented for the one you are on, dim and unclickable for the ones
                    still locked. */}
                <div className="flex shrink-0 items-center gap-1.5">
                    {words.map((w, i) => {
                        const locked = !unitFinished && i > maxUnlocked;
                        const current = i === idx;
                        const done = unitFinished || i < maxUnlocked;
                        return (
                            <button
                                key={w.word}
                                type="button"
                                disabled={locked}
                                onClick={() => jump(i)}
                                aria-current={current ? 'true' : undefined}
                                aria-label={`Sign ${i + 1}, ${w.english}${locked ? ' (locked)' : ''}`}
                                className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${
                                    current
                                        ? 'bg-accent'
                                        : done
                                          ? 'bg-accent/40 hover:bg-accent/60 cursor-pointer'
                                          : locked
                                            ? 'cursor-not-allowed bg-line'
                                            : 'bg-line-strong hover:bg-accent/40 cursor-pointer'
                                }`}
                            />
                        );
                    })}
                </div>

                {/* ── Stage ──
                    A landscape box, not a square: the figure is drawn standing in the
                    middle of it and the room to either side is where the arrows live.

                    Its height is whatever the window has left after the header, rail,
                    word and buttons have taken theirs — not a `vh` fraction. The shell
                    is `h-screen overflow-hidden`, so a fraction that guessed high did
                    not scroll, it silently clipped the word off the bottom the moment
                    browser chrome ate into the viewport (i.e. any window not in F11).
                    `flex-1 min-h-0` cannot do that: the stage is the only thing here
                    that gives ground. The cap stops it turning into a letterbox on a
                    very tall display, the floor keeps it usable on a very short one. */}
                <div className="relative flex max-h-[780px] min-h-[220px] w-full flex-1 shrink">
                    <Card padding="none" className="relative w-full min-h-0 overflow-hidden">
                        <div ref={stageRef} className="absolute inset-0">
                            <canvas ref={canvasRef} className="size-full" />
                        </div>

                        {anim === 'generating' && (
                            <div className="absolute inset-0 grid place-items-center bg-page/70 backdrop-blur-sm">
                                <p className="text-body-sm font-medium text-ink-3">
                                    Building the sign…
                                </p>
                            </div>
                        )}
                        {(anim === 'notfound' || anim === 'offline') && (
                            <div className="absolute inset-x-0 bottom-0 border-t border-line bg-surface p-4">
                                <div className="flex items-start gap-3">
                                    <Warning
                                        aria-hidden="true"
                                        className="size-5 shrink-0 text-warn"
                                    />
                                    <div className="min-w-0">
                                        <p className="text-label-bold text-ink">
                                            {anim === 'offline'
                                                ? 'Sign service not answering'
                                                : 'No clip for this sign yet'}
                                        </p>
                                        <p className="mt-1 text-body-sm text-ink-3">
                                            {anim === 'offline'
                                                ? `The animation service on ${SIGN_API_BASE} did not respond, so nothing can be played.`
                                                : 'The word is in the unit but has no recorded clip. The resting figure is shown instead.'}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        )}
                    </Card>

                    <StageArrow side="left" onClick={prev} disabled={atStart} label="Previous sign" />
                    <StageArrow
                        side="right"
                        onClick={next}
                        finish={lastSign && !unitFinished}
                        label={lastSign && !unitFinished ? 'Finish unit' : 'Next sign'}
                    />
                </div>

                {/* ── The word ──
                    One at a time. A key change remounts the block, which replays the
                    entrance: it resolves out of a blur with a short drift the way the
                    move went, rather than being thrown across the page. The drift is
                    small and the fade carries it, so stepping quickly reads as one
                    settled change instead of a flash. The min-height is what stops the
                    buttons below jumping as a long word replaces a short. */}
                <div className="flex min-h-[92px] shrink-0 flex-col items-center justify-center text-center">
                    <motion.div
                        key={idx}
                        variants={wordVariants}
                        initial="hidden"
                        animate="show"
                    >
                        <h1
                            lang="ar"
                            dir="rtl"
                            className="text-hero-lg font-semibold tracking-tight text-ink"
                        >
                            {word.word}
                        </h1>
                        <p className="mt-1 text-body-lg text-ink-3">{word.english}</p>
                    </motion.div>
                </div>

                {/* ── Hint ──
                    The Replay and Next buttons that used to sit here are gone at
                    request; the arrows either side of the stage (and the keyboard's)
                    are the whole control surface now, and each sign plays itself as
                    you land on it. */}
                <div className="flex shrink-0 flex-col items-center">
                    <p className="hidden text-micro text-ink-faint sm:block">
                        Use the arrow keys to move between signs
                    </p>
                </div>
            </div>

            {celebrate && (
                <div className="fixed inset-0 z-50 grid place-items-center bg-page/80 p-6 backdrop-blur-sm">
                    <Card padding="lg" className="w-full max-w-md">
                        <h2 className="text-headline-section font-semibold tracking-tight text-ink">
                            Unit {unitId} complete
                        </h2>
                        <p className="mt-3 text-body-base text-ink-3">
                            All {words.length} signs are behind you, and the next unit is open. You
                            can come back and review this one any time.
                        </p>
                        <div className="mt-5 flex flex-wrap gap-3">
                            <Button variant="primary" onClick={() => navigate('/lessons')}>
                                Back to units
                            </Button>
                            <Button
                                variant="ghost"
                                onClick={() => {
                                    setCelebrate(false);
                                    setIdx(0);
                                }}
                            >
                                Review this unit
                            </Button>
                        </div>
                    </Card>
                </div>
            )}
        </PageShell>
    );
}
