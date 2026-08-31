/* ═══════════════════════════════════════════════════════
   Translation progress
   ═══════════════════════════════════════════════════════
   /api/text-to-sign answers exactly once, at the end. Everything it does in
   between — folding the sentence, checking the cache, the Groq hop, resolving
   words to clips, waiting behind another request, rendering frames, writing the
   payload — is invisible to the browser, which sees one fetch that takes
   somewhere between 40ms and half a minute. A spinner that says the same thing
   for 30 seconds reads as a hang, and the page gets reloaded on a request that
   was about to succeed.

   So the request records where it is, keyed by an id the *client* generates and
   sends along, and a second tiny endpoint reads it back. Two rules shape the
   whole module:

   1. The record only ever holds a stage name and numbers. No sentence text, no
      word, no message crosses this boundary. That is enforced here rather than
      trusted to callers — `mark` copies a fixed set of numeric fields and drops
      everything else — because the status pill is on screen while the user is
      typing and must never quote them back to themselves, and because an id is
      guessable and there is no auth in front of the read.

   2. Nothing is required to be polled. A record is written whether or not
      anyone is listening, survives a short while after the request settles, and
      is swept lazily on the next call. There is no timer, so this module cannot
      hold the process open and a test can drive it entirely by passing `now`.

   Steps, not just a stage: a poll every ~450ms would step straight over a phase
   that took 60ms, and the pill is supposed to *show* the phases. So each new
   stage appends to a short list and the client walks the list forward with its
   own minimum dwell. Re-marking the stage already at the end of the list edits
   that entry in place instead of appending, which is what keeps a per-word
   render counter from growing the list without bound.
   ═══════════════════════════════════════════════════════ */

/**
 * What a client may call itself. Deliberately narrow: the id is echoed into log
 * lines and compared as a Map key, and a narrow class means it can never be
 * mistaken for a path segment, a shell word or an HTML fragment by some later
 * caller. It is never used to name a file.
 */
export const PROGRESS_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** An unfinished record this old is abandoned work — the client is long gone. */
export const PROGRESS_TTL_MS = 120_000;

/**
 * A settled record lingers, so the poll that lands just after the fetch resolves
 * still finds the closing stage instead of a 404 it would have to guess about.
 */
export const PROGRESS_LINGER_MS = 15_000;

/**
 * Ceiling on tracked records. There is no authentication in front of the POST,
 * so the id is attacker-chosen; without a cap a loop of requests with fresh ids
 * would grow this Map for as long as the TTL allows. Oldest goes first.
 */
export const PROGRESS_MAX_TRACKED = 256;

/** Longest step list handed to a client. Distinct stages are ~9; this is slack. */
export const PROGRESS_MAX_STEPS = 24;

/**
 * The stages, in the order a cold request passes through them. Exported because
 * the frontend's label table and the tests both need to agree with this list,
 * and a stage that exists in one and not the other is a pill that goes blank.
 *
 *   folding       — normalising what was typed (sub-millisecond, rarely seen)
 *   checking      — is this sentence already rendered on disk?
 *   cached        — it is; the answer is a file read away
 *   understanding — the Groq hop that reorders English into ASL word order, one
 *                   mark per model attempt (carries index/total)
 *   paraphrasing  — a second, smaller hop: the gloss came back with words this
 *                   vocabulary cannot sign, so the model is asked for synonyms
 *   planning      — resolving each word to a clip, deciding what is signable
 *   queued        — waiting for the animator, which serves one request at a time
 *   rendering     — the animator building frames, per word (carries index/total)
 *   finishing     — assembling and writing the response
 *   done / failed — terminal
 */
export const PROGRESS_STAGES = [
    'folding',
    'checking',
    'cached',
    'understanding',
    'paraphrasing',
    'planning',
    'queued',
    'rendering',
    'finishing',
    'done',
    'failed',
];

const STAGE_SET = new Set(PROGRESS_STAGES);

/**
 * The only fields a stage may carry, all numeric.
 *
 *   index — 1-based position within the stage's own work (word 3 of 7)
 *   total — how many there are, when known
 *   depth — how many requests are ahead of this one in the animator queue
 *
 * A caller that passes a word, a sentence or an error string gets it dropped
 * silently. That silence is the point: the safety property should not depend on
 * every future call site remembering the rule.
 */
const NUMERIC_FIELDS = ['index', 'total', 'depth'];

/** id → record. Insertion-ordered, which is what makes the oldest-first cap work. */
const records = new Map();

let seqCounter = 0;

export function isValidProgressId(id) {
    return typeof id === 'string' && PROGRESS_ID_RE.test(id);
}

/**
 * Pull a progress id out of a request body.
 *
 * Returns null for anything that is not a well-formed id, including absent —
 * progress is strictly opt-in and an old client that never sends one must keep
 * working untouched.
 */
export function progressIdFrom(body) {
    const id = body && body.progressId;
    return isValidProgressId(id) ? id : null;
}

function numbersFrom(detail) {
    const out = {};
    if (!detail || typeof detail !== 'object') return out;
    for (const field of NUMERIC_FIELDS) {
        const value = detail[field];
        // Number.isFinite rejects NaN, Infinity and every non-number, so a string
        // that happens to look numeric does not slip through as a string.
        if (Number.isFinite(value)) out[field] = Math.trunc(value);
    }
    return out;
}

/**
 * Drop records nobody can still want: settled ones past the linger, unfinished
 * ones past the TTL. Called from every entry point, so the Map is bounded by
 * traffic rather than by uptime.
 */
export function sweepProgress(now = Date.now()) {
    let dropped = 0;
    for (const [id, record] of records) {
        const age = now - record.updatedAt;
        if (record.done ? age > PROGRESS_LINGER_MS : age > PROGRESS_TTL_MS) {
            records.delete(id);
            dropped++;
        }
    }
    return dropped;
}

/**
 * Start tracking. Re-beginning an id resets it, which is the honest reading of a
 * client that reused an id for a second translation.
 */
export function beginProgress(id, now = Date.now()) {
    if (!isValidProgressId(id)) return null;
    sweepProgress(now);
    // Reusing an id replaces its record rather than counting as a second one.
    records.delete(id);

    // Sweeping first means a burst of dead ids does not cost a live one its slot.
    while (records.size >= PROGRESS_MAX_TRACKED) {
        const oldest = records.keys().next();
        if (oldest.done) break; // iterator exhausted — the Map is empty
        records.delete(oldest.value);
    }

    const record = {
        id,
        stage: 'folding',
        done: false,
        ok: null,
        seq: ++seqCounter,
        startedAt: now,
        updatedAt: now,
        steps: [{ stage: 'folding', at: now, seq: seqCounter }],
    };
    records.set(id, record);
    return record;
}

/**
 * Record that the request has reached `stage`.
 *
 * Unknown ids and unknown stages are ignored rather than thrown: a stage mark is
 * decoration on a request that has real work to do, and a typo in a stage name
 * must not be able to fail a translation. Marks after the record settled are
 * ignored too, so a late daemon message cannot reopen a finished request.
 */
export function markProgress(id, stage, detail = null, now = Date.now()) {
    if (!isValidProgressId(id) || !STAGE_SET.has(stage)) return null;
    const record = records.get(id);
    if (!record || record.done) return null;

    const numbers = numbersFrom(detail);
    const last = record.steps[record.steps.length - 1];
    record.stage = stage;
    record.updatedAt = now;
    record.seq = ++seqCounter;

    if (last && last.stage === stage) {
        // Same stage, new numbers — the render counter ticking. Edit in place so
        // 40 words do not become 40 steps.
        Object.assign(last, numbers, { at: now, seq: record.seq });
    } else {
        record.steps.push({ stage, at: now, seq: record.seq, ...numbers });
        // Trimming from the front can only lose steps the client has already been
        // handed, because a client that has seen nothing polls within 450ms and
        // there are far fewer than PROGRESS_MAX_STEPS stages in a request.
        if (record.steps.length > PROGRESS_MAX_STEPS) record.steps.shift();
    }
    return record;
}

/**
 * Terminal mark. `ok` decides between the `done` and `failed` stages; no reason
 * or message is stored, because the fetch itself is what reports failure to the
 * user and it can do so with the real error.
 */
export function finishProgress(id, ok = true, now = Date.now()) {
    if (!isValidProgressId(id)) return null;
    const record = records.get(id);
    if (!record || record.done) return null;

    const stage = ok ? 'done' : 'failed';
    record.stage = stage;
    record.ok = !!ok;
    record.updatedAt = now;
    record.seq = ++seqCounter;
    record.steps.push({ stage, at: now, seq: record.seq });
    if (record.steps.length > PROGRESS_MAX_STEPS) record.steps.shift();
    record.done = true;
    return record;
}

/**
 * Read a record back, optionally only the steps newer than `since`.
 *
 * `since` is the client's high-water seq. Handing back everything above it —
 * rather than just the current stage — is what lets the pill replay a phase that
 * came and went between two polls, and it makes the first poll self-repairing: a
 * client that starts late still receives the whole history in one answer.
 */
export function readProgress(id, since = 0, now = Date.now()) {
    if (!isValidProgressId(id)) return null;
    sweepProgress(now);
    const record = records.get(id);
    if (!record) return null;

    const floor = Number.isFinite(since) ? since : 0;
    return {
        id: record.id,
        stage: record.stage,
        done: record.done,
        ok: record.ok,
        seq: record.seq,
        elapsedMs: Math.max(0, now - record.startedAt),
        steps: record.steps.filter(step => step.seq > floor),
    };
}

/** Test seam. Nothing in the server calls this. */
export function resetProgress() {
    records.clear();
    seqCounter = 0;
}

/** Introspection for tests and for the /api/status payload if it ever wants it. */
export function progressCount() {
    return records.size;
}
