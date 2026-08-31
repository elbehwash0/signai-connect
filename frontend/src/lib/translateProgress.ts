/**
 * Watching a translation happen.
 *
 * POST /api/text-to-sign answers once, at the end, somewhere between 40ms and
 * half a minute later. This module is the other half: the request carries an id,
 * the server records which stage it is in under that id, and this polls it back
 * and hands the caller a label to show.
 *
 * The reason it is not a straight "show whatever the last poll said" loop is that
 * the stages are wildly uneven. Folding the sentence takes under a millisecond;
 * the Groq hop takes 300-900ms on a miss and nothing at all on a hit; rendering
 * takes seconds. A poll every 450ms steps clean over the short ones, so a pill
 * driven directly by the latest value would sit on "checking" and then jump to
 * finished, which tells the user nothing and looks like a hang followed by a
 * lurch.
 *
 * So the server keeps the *sequence* of stages it passed through and this plays
 * that sequence out with a floor on how long each one is legible for, catching up
 * when it falls behind. What the user sees is the request narrating itself.
 */

import { SIGN_API_BASE } from './signApi';

export type ProgressStage =
    | 'folding'
    | 'checking'
    | 'cached'
    | 'understanding'
    | 'paraphrasing'
    | 'planning'
    | 'queued'
    | 'rendering'
    | 'finishing'
    | 'done'
    | 'failed';

/** One recorded stage. Numbers only — the server never sends text. */
export interface ProgressStep {
    stage: ProgressStage;
    seq: number;
    at?: number;
    index?: number;
    total?: number;
    depth?: number;
}

/** What the pill renders. */
export interface StageView {
    stage: ProgressStage;
    label: string;
    /** 0-1 when the stage knows how much of its own work is done, else null. */
    fraction: number | null;
    terminal: boolean;
}

/** How often to ask. Fast enough to feel live, slow enough to be free. */
const POLL_MS = 420;
/** Floor on how long a stage stays readable, so a 40ms phase is still seen. */
const MIN_DWELL_MS = 560;
/** The floor when the queue has backed up and the label is lagging reality. */
const CATCHUP_DWELL_MS = 220;
/** Consecutive "no such record" answers tolerated after it was once known. */
const LOST_LIMIT = 3;

/**
 * Sentence case on purpose: the pill uppercases through CSS, the way the engine
 * badge beside it already does. Keeping the source readable means these can be
 * proof-read as English rather than as shouting.
 *
 * None of them can contain any part of what the user typed, and none of them
 * needs to — the pill sits directly under the input box, so the sentence is
 * already on screen a few pixels away. That is the whole reason the server side
 * refuses to send words at all.
 */
export const STAGE_LABELS: Record<ProgressStage, string> = {
    folding: 'Reading your sentence…',
    checking: 'Checking what is ready…',
    cached: 'Already built — loading it',
    understanding: 'Understanding the sentence…',
    paraphrasing: 'Looking for another way to say it…',
    planning: 'Choosing the signs…',
    queued: 'Handing off to the animator…',
    rendering: 'Building the animation…',
    finishing: 'Putting it together…',
    done: 'Ready',
    failed: 'Could not build that',
};

const TERMINAL: ProgressStage = 'done';

export function isTerminalStage(stage: ProgressStage) {
    return stage === TERMINAL || stage === 'failed';
}

/**
 * The label for a step, including its numbers.
 *
 * "Building sign 3 of 7" is the one that matters: it is the only label that
 * changes while the longest stage runs, and a number that moves is the difference
 * between a page that is working and a page that is stuck.
 */
export function labelFor(step: ProgressStep): string {
    if (step.stage === 'rendering' && step.index && step.total) {
        return `Building sign ${step.index} of ${step.total}…`;
    }
    // The gloss now blocks the request rather than being raced against a 700ms
    // window, so this stage can own several seconds on its own. Naming the attempt
    // is what makes those seconds read as work: a model that did not answer is
    // retried, and the number moving is the only evidence of that from out here.
    //
    // Only from the second attempt on, and without the total. `total` is the whole
    // sweep the server is willing to make — every discovered model, twice — which
    // on some accounts is twenty. Printing "attempt 2 of 20" implies twenty are
    // expected, when in fact almost every sentence lands on the first.
    if (step.stage === 'understanding' && step.index && step.index > 1) {
        return `Still understanding it — attempt ${step.index}…`;
    }
    if (step.stage === 'queued' && step.depth && step.depth > 0) {
        return step.depth === 1
            ? 'Waiting — one ahead of you…'
            : `Waiting — ${step.depth} ahead of you…`;
    }
    return STAGE_LABELS[step.stage] ?? STAGE_LABELS.rendering;
}

function viewFor(step: ProgressStep): StageView {
    // index/total means "this much of this stage's work is done" — true for
    // rendering, where the words are counted out. For `understanding` the pair
    // counts attempts against a ceiling nobody expects to reach, so a rail drawn
    // from it would sit at 5% through a stage that is in fact progressing fine.
    const counted = step.stage !== 'understanding';
    const fraction =
        counted && step.index && step.total && step.total > 0
            ? Math.min(1, Math.max(0, step.index / step.total))
            : null;
    return {
        stage: step.stage,
        label: labelFor(step),
        fraction,
        terminal: isTerminalStage(step.stage),
    };
}

/**
 * An id for one translation.
 *
 * Must satisfy the server's `[A-Za-z0-9_-]{1,64}`, which randomUUID does once the
 * dashes are gone. The fallback is not a security control — nothing is protected
 * by this id, it only has to avoid colliding with another tab's — so Math.random
 * is entirely adequate where crypto is missing.
 */
export function newProgressId(): string {
    // Typed loosely on purpose: randomUUID only appears in the DOM lib from a
    // certain TypeScript version on, and this file should not be the thing that
    // decides which one the project needs.
    const c: any = typeof crypto !== 'undefined' ? crypto : undefined;
    if (c && typeof c.randomUUID === 'function') {
        return String(c.randomUUID()).replace(/-/g, '');
    }
    return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export interface WatchOptions {
    onStage: (view: StageView) => void;
    pollMs?: number;
    minDwellMs?: number;
}

/**
 * Poll a translation's progress and narrate it.
 *
 * Returns a stop function. Call it when the request settles or the component
 * unmounts; it is safe to call more than once, and the watcher also stops itself
 * once it has shown a terminal stage or the record has clearly been swept.
 *
 * Nothing here can fail a translation. Every network error is swallowed and
 * retried, and the callback is wrapped — this is commentary on work happening
 * elsewhere, and commentary that throws must not take the work with it.
 */
export function watchProgress(id: string, opts: WatchOptions): () => void {
    const pollMs = opts.pollMs ?? POLL_MS;
    const minDwell = opts.minDwellMs ?? MIN_DWELL_MS;

    let stopped = false;
    let since = 0;
    let lost = 0;
    let everKnown = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let dwellTimer: ReturnType<typeof setTimeout> | null = null;

    /** Recorded but not yet shown, oldest first. */
    const pending: ProgressStep[] = [];
    let shown: ProgressStep | null = null;
    let shownAt = 0;

    const stop = () => {
        stopped = true;
        if (pollTimer) clearTimeout(pollTimer);
        if (dwellTimer) clearTimeout(dwellTimer);
        pollTimer = null;
        dwellTimer = null;
    };

    const present = (step: ProgressStep) => {
        shown = step;
        shownAt = Date.now();
        try {
            opts.onStage(viewFor(step));
        } catch {
            /* a render error in the pill is not a reason to stop the request */
        }
        if (isTerminalStage(step.stage)) stop();
    };

    /**
     * Move the display forward as far as the dwell floor allows.
     *
     * Two cases, and the distinction is what makes the render counter feel live:
     * a step whose stage is already on screen is only new *numbers*, so it goes up
     * at once — waiting out a dwell to say "4 of 7" instead of "3 of 7" would make
     * the one moving number in the whole pill stutter. A step with a new stage is
     * a new sentence to read, so it waits until the last one has been legible.
     */
    const pump = () => {
        if (stopped || dwellTimer || pending.length === 0) return;

        const next = pending[0];
        if (shown && next.stage === shown.stage) {
            pending.shift();
            present(next);
            pump();
            return;
        }

        // Behind reality: the request has passed through more stages than have
        // been shown, so shorten the floor rather than narrate a phase that is
        // already over. This is the flicker-through that makes a fast request look
        // fast instead of looking like it skipped straight to the end.
        const dwell = pending.length > 2 ? CATCHUP_DWELL_MS : minDwell;
        const waited = shown ? Date.now() - shownAt : dwell;
        if (waited >= dwell) {
            pending.shift();
            present(next);
            pump();
            return;
        }
        dwellTimer = setTimeout(() => {
            dwellTimer = null;
            pump();
        }, dwell - waited);
    };

    const absorb = (steps: unknown) => {
        if (!Array.isArray(steps)) return;
        for (const raw of steps as ProgressStep[]) {
            if (!raw || typeof raw.seq !== 'number' || typeof raw.stage !== 'string') continue;
            if (raw.seq > since) since = raw.seq;
            // The same collapse the server does to its own list: consecutive marks
            // of one stage are one step with fresher numbers, not a backlog. Without
            // this, a 40-word sentence would queue 40 render steps behind the dwell
            // and the pill would still be counting after the animation had started.
            const last = pending[pending.length - 1];
            if (last && last.stage === raw.stage) pending[pending.length - 1] = raw;
            else pending.push(raw);
        }
        pump();
    };

    const poll = async () => {
        if (stopped) return;
        try {
            const res = await fetch(
                `${SIGN_API_BASE}/api/translate-progress` +
                    `?id=${encodeURIComponent(id)}&since=${since}`,
                { cache: 'no-store' },
            );
            if (res.ok) {
                const data = await res.json();
                if (data && data.known) {
                    everKnown = true;
                    lost = 0;
                    absorb(data.steps);
                } else if (everKnown && ++lost >= LOST_LIMIT) {
                    // It existed and now does not: swept, or the server restarted.
                    // Nothing more will ever arrive, so stop asking rather than
                    // poll a dead id for as long as the page is open.
                    stop();
                    return;
                }
                // Not yet known is the ordinary opening race — this poll can easily
                // beat the server's own parse of the POST body — so it is not
                // counted against the limit at all.
            }
        } catch {
            /* server restarting, offline, or the page is unloading: try again */
        }
        if (!stopped) pollTimer = setTimeout(poll, pollMs);
    };

    // Immediately, not after the first interval: the caller has a placeholder
    // label up and the sooner it is replaced by something true, the better.
    poll();

    return stop;
}
