/* ═══════════════════════════════════════════════════════
   Plan pointer cache
   ═══════════════════════════════════════════════════════
   Typed sentence → the animation directory it resolved to last time.

   Why this exists
   ───────────────
   The animation cache is keyed on the animation's identity, and that identity
   depends on the gloss: TOMORROW YOU GO STORE is the same animation however the
   English was phrased. Correct, but it means the server could not ask "do we
   already have this?" until after the gloss had answered — up to 5.2 seconds of
   budget, and a Groq round trip, spent to arrive at frames that were already on
   disk. Retyping the same sentence paid for the same gloss again.

   A pointer breaks the ordering. The key is what the user typed, folded, which
   is available in the first microsecond of the request. It resolves to the
   sessionId that sentence produced last time, and the frames are served straight
   from there — no gloss, no model, no daemon.

   What it is not
   ──────────────
   It is not the identity, and nothing here is trusted. Two sentences can fold to
   one key and later gloss to different things (the vocabulary grows underneath
   them, and an acquired word can change a gloss). So a pointer is a hint: the
   caller verifies it by reading the response out of the directory it names, and
   drops it if that fails. A wrong pointer therefore costs one stat and one
   parse, and self-heals on the same request.

   Two layers, for the same reason gloss.js has two: the memory map answers a
   retyped sentence in microseconds, and the disk copy means restarting the
   server does not throw away pointers that are still perfectly good.
   ═══════════════════════════════════════════════════════ */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Overridable for the same reason the animations directory is: a check harness
// needs pointers that do not name — or outlive — the temp directory it rendered
// into, and must not leave any behind in the cache a dev server is serving from.
const CACHE_DIR = process.env.SIGNAI_PLAN_CACHE_DIR
    || path.join(__dirname, '.cache', 'plan');

// Roughly a demo session's worth of distinct sentences. Small because each entry
// is four short strings and the disk copy is the real store; this is only here
// to keep a retyped sentence off the filesystem entirely.
const MEM_MAX = 500;

const mem = new Map();
const stats = { hits: 0, misses: 0, writes: 0, drops: 0, diskHits: 0 };

function fileFor(key) {
    return path.join(CACHE_DIR, `${key}.json`);
}

/**
 * A record is only usable if it names a session. Anything else is a truncated or
 * hand-edited file, and treating it as a miss is always safe: the request simply
 * does the work it would have done before this cache existed.
 */
function valid(record) {
    return !!(record && typeof record.sessionId === 'string'
        && record.sessionId.startsWith('anim_'));
}

/**
 * @returns {{sessionId:string, sentence?:string, mode?:string, literal?:boolean,
 *            grammar?:string, at?:number}|null}
 */
export function get(key) {
    if (!key) return null;
    if (mem.has(key)) {
        const hit = mem.get(key);
        // Re-inserting moves the key to the end, so the eviction below is a true
        // least-recently-used and not merely least-recently-written.
        mem.delete(key);
        mem.set(key, hit);
        stats.hits += 1;
        return hit;
    }
    let record = null;
    try {
        record = JSON.parse(fs.readFileSync(fileFor(key), 'utf-8'));
    } catch {
        record = null;
    }
    if (!valid(record)) {
        stats.misses += 1;
        return null;
    }
    remember(key, record);
    stats.hits += 1;
    stats.diskHits += 1;
    return record;
}

function remember(key, record) {
    mem.set(key, record);
    if (mem.size > MEM_MAX) mem.delete(mem.keys().next().value);
}

/**
 * Point `key` at `sessionId`. Writing is best-effort by design: a pointer that
 * cannot be stored makes the next identical request slower, not wrong.
 */
export function set(key, sessionId, extra = {}) {
    if (!key || !sessionId) return null;
    const record = { sessionId, at: Date.now(), ...extra };
    if (!valid(record)) return null;
    remember(key, record);
    stats.writes += 1;
    try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        // Temp name then rename, so a process killed mid-write cannot leave a
        // half-written file that every later read has to fail on.
        const tmp = path.join(CACHE_DIR, `.${key}.tmp`);
        fs.writeFileSync(tmp, JSON.stringify(record));
        fs.renameSync(tmp, fileFor(key));
    } catch {
        /* A cache that cannot be written is a slower server, not a broken one. */
    }
    return record;
}

/** Forget one pointer — what the caller does when the hint turned out to be wrong. */
export function remove(key) {
    if (!key) return false;
    const had = mem.delete(key);
    let onDisk = false;
    try {
        fs.unlinkSync(fileFor(key));
        onDisk = true;
    } catch {
        /* Already gone, which is the state we wanted. */
    }
    if (had || onDisk) stats.drops += 1;
    return had || onDisk;
}

/**
 * Forget every pointer aimed at one of these sessions.
 *
 * Called after animation directories are deleted. Skipping it would not serve
 * stale frames — the caller verifies a pointer by reading the directory, so a
 * dangling one is dropped on the next request — but it would leave a clear that
 * "worked" and a first request afterwards that still had to discover the deletion
 * for itself. Cheap enough to just do: one small file per typed sentence.
 *
 * @param {Iterable<string>} sessionIds
 * @returns {number} pointers removed
 */
export function forgetSessions(sessionIds) {
    const targets = new Set([...(sessionIds || [])].filter(Boolean));
    if (targets.size === 0) return 0;

    let removed = 0;
    for (const [key, record] of [...mem.entries()]) {
        if (targets.has(record.sessionId)) {
            mem.delete(key);
            removed += 1;
        }
    }
    let names = [];
    try {
        names = fs.readdirSync(CACHE_DIR);
    } catch {
        return removed;
    }
    for (const name of names) {
        if (!name.endsWith('.json')) continue;
        const file = path.join(CACHE_DIR, name);
        let record = null;
        try {
            record = JSON.parse(fs.readFileSync(file, 'utf-8'));
        } catch {
            record = null;
        }
        // An unreadable pointer goes too: it can never be used again, and this is
        // the only pass that ever looks at these files as a set.
        if (record && !targets.has(record.sessionId)) continue;
        try {
            fs.unlinkSync(file);
            removed += 1;
        } catch {
            /* Nothing to do — it stays, and the next read drops it. */
        }
    }
    stats.drops += removed;
    return removed;
}

/** Drop everything. Used by the clear-cache tool's --all mode and by tests. */
export function clear() {
    const n = mem.size;
    mem.clear();
    let removed = 0;
    try {
        for (const name of fs.readdirSync(CACHE_DIR)) {
            if (!name.endsWith('.json')) continue;
            try {
                fs.unlinkSync(path.join(CACHE_DIR, name));
                removed += 1;
            } catch { /* leave it; a read will drop it later */ }
        }
    } catch {
        /* No directory means nothing to clear. */
    }
    stats.drops += Math.max(n, removed);
    return removed;
}

/** For /api/gloss-status, so "is the pointer cache working" is answerable. */
export function planCacheStats() {
    let onDisk = 0;
    try {
        onDisk = fs.readdirSync(CACHE_DIR).filter(n => n.endsWith('.json')).length;
    } catch {
        onDisk = 0;
    }
    return { ...stats, memory: mem.size, onDisk, dir: CACHE_DIR };
}
