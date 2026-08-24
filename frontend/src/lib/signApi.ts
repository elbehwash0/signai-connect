/**
 * Client for the sign-animation service (api-server, port 3001).
 *
 * Deliberately separate from `src/api.ts`, which is the authentication backend on
 * port 8000 with JWT interceptors. Sending animation requests through that client
 * attaches auth headers to a service that does not want them and points them at
 * the wrong port.
 */

import type { LandmarkSet, WordBoundary, WordMapping } from './skeleton';

export const SIGN_API_BASE =
    (import.meta as any).env?.VITE_SIGN_API_URL ?? 'http://localhost:3001';

export interface SignResponse {
    status: 'ok' | 'error';
    message?: string;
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
 */
export async function requestSign(
    sentence: string,
    opts: { mode?: 'landmarks' | 'sprite'; literal?: boolean; signal?: AbortSignal } = {},
): Promise<SignResponse> {
    const res = await fetch(`${SIGN_API_BASE}/api/text-to-sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            sentence,
            mode: opts.mode ?? 'landmarks',
            ...(opts.literal ? { literal: true } : {}),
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
