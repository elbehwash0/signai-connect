/**
 * Client for the sign-animation service (api-server, port 3001).
 *
 * Deliberately separate from `src/api.ts`, which is the authentication backend on
 * port 8000 with JWT interceptors. Sending animation requests through that client
 * attaches auth headers to a service that does not want them and points them at
 * the wrong port.
 */

import type { GrammarMode } from './grammarMode';
import type { LandmarkSet, WordBoundary, WordMapping } from './skeleton';
import { SIGN_HTTP_BASE } from './serviceOrigin';

/**
 * Re-exported under the name the call sites already use, so the address itself
 * is decided in one place. `http://localhost:3001` when the page is served
 * locally — unchanged — and a same-origin prefix otherwise.
 */
export const SIGN_API_BASE = SIGN_HTTP_BASE;

export interface SignResponse {
    status: 'ok' | 'error';
    message?: string;
    /**
     * On a failure, which kind. The one the UI branches on is
     * `gloss-unavailable`: every model was asked and none answered, so nothing was
     * signed rather than signing it in English word order. `retryable` says whether
     * pressing the button again is worth anything.
     */
    reason?: string;
    retryable?: boolean;
    mode?: 'landmarks' | 'sprite';
    sessionId?: string;
    fps: number;
    totalFrames: number;
    /** One entry per rendered sign, in playback order. */
    words: string[];
    arabic_words: string[];
    word_boundaries: WordBoundary[];
    /** Words that resolved but whose clip could not be built. */
    skipped: { word: string; reason?: string }[];
    /** Every input token and what became of it — including the dropped ones. */
    word_mappings: WordMapping[];
    /**
     * How this sentence reached the word order it was signed in. Present on every
     * successful text-to-sign response and never written into the server's
     * animation cache, so it always describes *this* request.
     *
     * `source` is the honest part. `groq` is a round trip that just happened and
     * `model` names which one answered; `cache` / `rules-cache` are that answer
     * being remembered; `rules` is the offline engine, reachable only with no API
     * key at all or an explicit server-side opt-in; `literal` and `phrase` are fast
     * paths that skip the layer by design; `plan-cache` means this exact wording was
     * already rendered, so nothing was glossed at all; `shared` means another
     * in-flight request for the same wording answered it.
     *
     * There is no longer a source for "asked the model but gave up waiting". The
     * gloss is awaited now, and a sentence that cannot be glossed comes back as a
     * 503 with `reason: 'gloss-unavailable'` rather than as an animation in English
     * word order.
     *
     * It exists so an instant translation can say why it was instant instead of
     * looking identical to one where the AI layer was never wired up.
     */
    gloss?: {
        source: string | null;
        model: string | null;
        provider: string | null;
        latencyMs: number | null;
        cached: boolean;
        rewritten: boolean;
        /**
         * One plain-English sentence: what the model decided the input was saying,
         * written before it chose the gloss. Null on the paths that never asked a
         * model. This is the step that lets a misspelled or Arabic sentence be
         * glossed from its meaning rather than its spelling.
         */
        meaning?: string | null;
        /**
         * Which grammar this answer is written in — `'english'` for natural English
         * word order, `'asl'` for ASL structure. Reported rather than assumed: the
         * translator re-runs when the switch moves, so a response has to say which
         * position produced it and not be read as belonging to whichever position is
         * selected by the time it lands.
         */
        grammar?: GrammarMode | null;
    };
    /**
     * Words in `skipped` that a background worker is now downloading a clip for.
     *
     * Most of the vocabulary is like this: the word is known, the sign exists on
     * some dictionary site, and no clip for it has been fetched yet. Before this
     * field the UI could only say "no sign for this", which read as permanent and
     * was wrong — replaying the same sentence a minute later often works, because
     * asking for it is what started the download.
     *
     * Like `gloss`, it is attached at send time and never stored, so it describes
     * what is happening now rather than what was missing on the day the animation
     * was first rendered.
     */
    acquiring?: string[];

    // landmarks mode
    frames?: LandmarkSet[];

    // sprite mode
    frameBaseUrl?: string;
    frameWidth?: number;
    frameHeight?: number;
    spriteCols?: number;
    spriteRows?: number;
    spriteUrl?: string;
}

export interface DictionaryWord {
    word: string;            // Arabic
    english: string;
    category?: string;
    /** ready = plays instantly · fetch = downloads on first play · unavailable = no clip */
    tier: 'ready' | 'fetch' | 'unavailable';
    source: string | null;
    [key: string]: unknown;  // dictionary.json carries extra per-entry fields
}

export interface DictionaryResponse {
    status: 'ok' | 'error';
    counts: Partial<Record<DictionaryWord['tier'], number>>;
    total: number;
    words: DictionaryWord[];
}

export interface AvailableWordsResponse {
    status: 'ok' | 'error';
    generatedAt?: string;
    counts?: { ready: number; fetch: number; total: number };
    words: string[];
    entries?: {
        english: string;
        tier: 'ready' | 'fetch';
        source: string;
        arabic: string[];
        gloss: string;
    }[];
    message?: string;
}

async function getJson<T>(pathname: string, signal?: AbortSignal): Promise<T> {
    const res = await fetch(`${SIGN_API_BASE}${pathname}`, { signal });
    if (!res.ok) throw new Error(`${pathname} failed (${res.status})`);
    return res.json() as Promise<T>;
}

/**
 * Request an animation.
 *
 * `mode: 'landmarks'` is the default and the fast path: the server returns raw
 * joint positions as JSON and the browser draws them. Sprite mode makes Python
 * render 800x600 OpenCV frames and pack them into a JPEG grid — several times
 * slower for a picture the canvas can draw itself.
 *
 * `literal` turns off the sentence-level reading of a token. The dictionary sets
 * it, because looking up "a" or "u" there means the fingerspelled letter, while
 * the same tokens inside a sentence mean an article (dropped) and "you".
 *
 * `progressId` opts this request into stage reporting: the server records where
 * it has got to under that id and `GET /api/translate-progress` reads it back.
 * It is generated by the caller rather than returned by the server for one
 * reason — this response does not arrive until the work is over, so anything the
 * server handed back would be useless for watching the work happen.
 *
 * `grammar` picks which grammar the sentence is signed in, and only that one is
 * ever generated. It is omitted rather than defaulted here so that a caller which
 * has no switch — the dictionary, the lesson player — sends the same body it sent
 * before the option existed and gets the server's `asl` default.
 */
export async function requestSign(
    sentence: string,
    opts: {
        mode?: 'landmarks' | 'sprite';
        literal?: boolean;
        grammar?: GrammarMode;
        progressId?: string;
        signal?: AbortSignal;
    } = {},
): Promise<SignResponse> {
    const res = await fetch(`${SIGN_API_BASE}/api/text-to-sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            sentence,
            mode: opts.mode ?? 'landmarks',
            ...(opts.literal ? { literal: true } : {}),
            ...(opts.grammar ? { grammar: opts.grammar } : {}),
            ...(opts.progressId ? { progressId: opts.progressId } : {}),
        }),
        signal: opts.signal,
    });

    let data: SignResponse;
    try {
        data = await res.json();
    } catch {
        throw new Error(`Animation service returned ${res.status}`);
    }
    if (!res.ok || data.status === 'error') {
        const err = new Error(data?.message || `Animation failed (${res.status})`) as
            Error & { payload?: SignResponse };
        // Failures still carry word_mappings, which is how the UI can say
        // *which* word had no sign instead of just "failed".
        err.payload = data;
        throw err;
    }
    return data;
}

/** The Arabic dictionary joined against the renderable vocabulary. */
export function fetchDictionaryWords(
    opts: { renderableOnly?: boolean; signal?: AbortSignal } = {},
) {
    const q = opts.renderableOnly ? '?renderable=1' : '';
    return getJson<DictionaryResponse>(`/api/dictionary-words${q}`, opts.signal);
}

/** Words the animator can actually sign. `tier: 'ready'` excludes downloads. */
export function fetchAvailableWords(
    opts: { readyOnly?: boolean; signal?: AbortSignal } = {},
) {
    const q = opts.readyOnly ? '?tier=ready' : '';
    return getJson<AvailableWordsResponse>(`/api/available-words${q}`, opts.signal);
}

export function absoluteSignUrl(pathname?: string) {
    if (!pathname) return undefined;
    if (/^https?:\/\//.test(pathname)) return pathname;
    return `${SIGN_API_BASE}${pathname.startsWith('/') ? '' : '/'}${pathname}`;
}

/** One host the acquirer asked for a word, and whether it had it. */
export interface AcquireAttempt {
    source: string;
    url: string | null;
    ok: boolean;
}

export interface AcquireJob {
    word: string;
    /** queued → working → done | failed. `unknown` means the server has no record. */
    state: 'queued' | 'working' | 'done' | 'failed';
    urgent: boolean;
    queued_at: number;
    started_at: number | null;
    finished_at: number | null;
    /** Hosts actually contacted, in the order they were tried. */
    tried: AcquireAttempt[];
    /** Where the clip came from, once one is found. */
    source: string | null;
    /** `no-source` = every source was asked · `out-of-time` = the budget ran out. */
    reason: string | null;
    /**
     * Which step of the acquisition is in flight, or null once it has settled.
     * `resolving` works out where the clip might be · `probing` asks several hosts
     * at once · `downloading` pulls the winner · `extracting` runs the landmark
     * pass, which is what makes `done` mean playable · `searching` is the last
     * resort. A wait with one of these on it reads as work; the same wait without
     * one reads as a hang.
     */
    stage: 'resolving' | 'probing' | 'downloading' | 'extracting' | 'searching' | null;
}

export interface AcquireResponse {
    status: 'ok' | 'error';
    word: string;
    state: AcquireJob['state'] | 'unknown';
    job: AcquireJob | null;
    /** The tier the server now holds — `ready` is the cue to replay. */
    tier: 'ready' | 'fetch' | 'unavailable' | null;
    /**
     * False when the POST went through but the daemon had not acknowledged it yet —
     * it is single-threaded and any render in flight delays the reply. The word is
     * queued either way, so this is a note rather than a failure; if the service is
     * genuinely gone, the first poll says so.
     */
    confirmed?: boolean;
    pending?: number;
    current?: string | null;
    message?: string;
}

/**
 * Ask the server to go and download one word, now.
 *
 * Separate from `requestSign` on purpose. The translation endpoint never downloads
 * anything — a request has to answer in about a second, and a clip hunt across
 * half a dozen video sites does not fit in a second — so pressing a word in the
 * dictionary used to fail with a message naming a host nobody had contacted. This
 * hands the word to the same acquisition queue the background worker uses, but at
 * the front of it, and `pollAcquire` reports what happens.
 *
 * Resolves rather than throwing on a refusal, because every refusal here has
 * something worth showing the person: the service being down, or too many
 * downloads at once, are both states that pass and are worth wording differently
 * from "this word does not exist".
 */
export async function startAcquire(
    word: string,
    opts: { signal?: AbortSignal } = {},
): Promise<AcquireResponse> {
    const res = await fetch(`${SIGN_API_BASE}/api/acquire-word`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word }),
        signal: opts.signal,
    });
    try {
        return (await res.json()) as AcquireResponse;
    } catch {
        return {
            status: 'error',
            word,
            state: 'unknown',
            job: null,
            tier: null,
            message: `The animation service returned ${res.status}.`,
        };
    }
}

/** Where that download has got to. Cheap: the server caches the snapshot. */
export function pollAcquire(word: string, opts: { signal?: AbortSignal } = {}) {
    return getJson<AcquireResponse>(
        `/api/acquire-word?word=${encodeURIComponent(word)}`, opts.signal);
}

/**
 * The hosts a failed job actually asked, deduped, in order — for the message.
 *
 * Worth having in one place because the whole point of the job record is that the
 * UI stops guessing. `renderable-words.json` carries one static `source` label per
 * word, and a page that reads it says "signstock did not answer" whether or not
 * signstock was ever opened.
 */
export function triedHosts(job: AcquireJob | null | undefined): string[] {
    if (!job || !Array.isArray(job.tried)) return [];
    const seen: string[] = [];
    for (const attempt of job.tried) {
        const host = (attempt?.source || '').trim();
        if (host && !seen.includes(host)) seen.push(host);
    }
    return seen;
}

/**
 * What to say while a download is happening, from the job's own stage.
 *
 * Deliberately about the work rather than about the machine: "asking four sign
 * dictionaries" is a sentence somebody waiting can read, and it is also true — the
 * probes really do go out together. Falls back to the state when there is no stage,
 * which is the gap between the click and the worker picking the word up.
 */
export function acquireStageLabel(job: AcquireJob | null | undefined): string {
    switch (job?.stage) {
        case 'resolving': return 'Working out where this sign lives';
        case 'probing': return 'Asking several sign dictionaries at once';
        case 'downloading': return 'Downloading the clip';
        case 'extracting': return 'Reading the hands and body from the video';
        case 'searching': return 'Searching more widely for this sign';
        default:
            return job?.state === 'working' ? 'Looking for this sign' : 'Waiting its turn';
    }
}

/**
 * When this browser first saw each live job. See acquireElapsedSeconds — the server
 * has no "now" in the record, and the two clocks are not the same clock.
 */
const firstSeen = new Map<string, number>();

/** How long this job has been going, in whole seconds. */
export function acquireElapsedSeconds(job: AcquireJob | null | undefined): number {
    if (!job || !job.queued_at) return 0;
    // The server's clock, not the browser's: queued_at comes from Python's
    // time.time() and comparing it against a client Date.now() would show whatever
    // the two machines disagree by. finished_at is the end for a settled job; for a
    // live one there is no server "now", so the elapsed time is counted from the
    // first poll that saw it instead.
    const end = job.finished_at ?? null;
    if (end !== null) return Math.max(0, Math.round(end - job.queued_at));
    const seenAt = firstSeen.get(job.word);
    if (seenAt === undefined) {
        firstSeen.set(job.word, Date.now());
        return 0;
    }
    return Math.max(0, Math.round((Date.now() - seenAt) / 1000));
}

/** Forget a word's elapsed clock, so the next click on it starts from zero. */
export function resetAcquireClock(word: string) {
    firstSeen.delete(word);
}
