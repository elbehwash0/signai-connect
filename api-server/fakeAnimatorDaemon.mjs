/**
 * A stand-in for sign_animator_v2.py --daemon.
 *
 * The real animator needs mediapipe, a 2 GB landmark cache and a GPU-ish amount
 * of patience; none of that is needed to prove the Node side sends the right
 * request and assembles the right response. This speaks the same NDJSON protocol
 * over stdin/stdout and records every request it was handed, so a test can assert
 * on what actually crossed the boundary rather than on what the code looks like.
 *
 * Wire it in with SIGNAI_PYTHON pointing at a shell wrapper that execs
 *   node path/to/fakeAnimatorDaemon.mjs
 * and FAKE_DAEMON_LOG at a file to append received requests to.
 *
 * Two knobs let a test ask for a specific outcome, both off unless set:
 *   FAKE_DAEMON_NO_DATA  comma-separated words to report in `skipped`, as though
 *                        the clip could not be fetched. These have to be words
 *                        that really are in the vocabulary — the gloss layer
 *                        drops anything else long before the animator sees it,
 *                        which is a different failure with a different reason.
 *   FAKE_DAEMON_FAIL     a substring; any request containing it fails outright.
 *   FAKE_DAEMON_ACQUIRES comma-separated words that the background worker
 *                        "finds" shortly after they are submitted, so a test can
 *                        exercise the unsolicited `acquired` event — the one
 *                        message the daemon sends without being asked.
 *   FAKE_DAEMON_ACQUIRE_FAILS
 *                        comma-separated words the worker gives up on, after
 *                        recording which hosts it asked. This is what a dictionary
 *                        download failure looks like from the page's side, and the
 *                        `tried` list is the point of it: the UI is supposed to
 *                        name hosts that were actually contacted.
 *   FAKE_DAEMON_ACQUIRE_MS
 *                        how long the stub worker takes, in ms. Default 40, which
 *                        is fast enough that a test does not have to wait and slow
 *                        enough that `queued` is observable first.
 *   FAKE_DAEMON_VOCAB    comma-separated `word:tier` pairs to answer the `vocab`
 *                        command with, standing for the list the real daemon works
 *                        out from what is on disk. Unset means an empty vocabulary,
 *                        which the server treats as "nothing to correct from".
 *   FAKE_DAEMON_PROGRESS set to 1 to emit one `{status:'progress'}` line per word
 *                        before the result, the way build_timeline's hook does. Off
 *                        by default because it is an extra stdout line on every
 *                        request, and the reader has to absorb it without mistaking
 *                        it for a command reply or — far worse — a finished
 *                        animation, which would shift the queue under a live task.
 *   FAKE_DAEMON_DEAD_CLIP
 *                        comma-separated words to skip with reason `dead_clip`: a
 *                        video is on disk and the extractor gets nothing out of it.
 *                        Distinct from NO_DATA because the server treats the two
 *                        oppositely — one is force-enqueued and never described to
 *                        the user as arriving, the other is a plain ask.
 *   FAKE_DAEMON_BUDGET   comma-separated words to skip with reason `render_budget`:
 *                        the clip is here and this request ran out of extraction
 *                        time. Nothing to fetch and nothing wrong with the word, so
 *                        it must be neither enqueued nor cached as missing.
 *   FAKE_DAEMON_HEAL_FILE
 *                        path to a file whose contents are re-read on every render.
 *                        Any word named in it signs normally even if it is listed in
 *                        NO_DATA/DEAD_CLIP/BUDGET. This is how a test moves a word
 *                        from missing to available between two renders, which is the
 *                        only way to prove a cached skip verdict is re-checked
 *                        rather than replayed.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const LOG = process.env.FAKE_DAEMON_LOG || '';
const NO_DATA = new Set(
    (process.env.FAKE_DAEMON_NO_DATA || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
const FAIL_MARK = process.env.FAKE_DAEMON_FAIL || '';
const DEAD_CLIP = new Set(
    (process.env.FAKE_DAEMON_DEAD_CLIP || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
const BUDGET = new Set(
    (process.env.FAKE_DAEMON_BUDGET || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
const HEAL_FILE = process.env.FAKE_DAEMON_HEAL_FILE || '';

/**
 * Words that are available again, re-read per render.
 *
 * Deliberately a file rather than a signal: the point of it is that the *second*
 * render of the same sentence sees a different world from the first, and a test
 * that has to restart the daemon to arrange that would also lose the animation
 * cache it is trying to make a claim about.
 */
function healed() {
    if (!HEAL_FILE) return new Set();
    try {
        return new Set(fs.readFileSync(HEAL_FILE, 'utf8')
            .split(/[\s,]+/).map(s => s.trim().toLowerCase()).filter(Boolean));
    } catch {
        return new Set();
    }
}

/** The skip reason for `word` on this render, or null when it signs. */
function skipReasonFor(word, well) {
    if (well.has(word)) return null;
    if (DEAD_CLIP.has(word)) return 'dead_clip';
    if (BUDGET.has(word)) return 'render_budget';
    if (NO_DATA.has(word)) return 'no_data';
    return null;
}
const WILL_ACQUIRE = new Set(
    (process.env.FAKE_DAEMON_ACQUIRES || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
const WILL_FAIL_ACQUIRE = new Set(
    (process.env.FAKE_DAEMON_ACQUIRE_FAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
const ACQUIRE_MS = Number(process.env.FAKE_DAEMON_ACQUIRE_MS || 40);
// The live vocabulary this daemon claims. The real one builds it from the landmark
// dirs and the WLASL index; here it is declared, so a test can set up a file/daemon
// disagreement on purpose.
const VOCAB = (process.env.FAKE_DAEMON_VOCAB || '').split(',')
    .map(s => s.trim()).filter(Boolean)
    .map((s) => {
        const [word, tier] = s.split(':');
        return { word: String(word).trim().toLowerCase(), tier: (tier || 'fetch').trim(), source: 'stub-vocab' };
    })
    .filter(e => e.word);
const REPORT_PROGRESS = process.env.FAKE_DAEMON_PROGRESS === '1';
const FRAMES_PER_WORD = 3;

// Mirrors AcquireQueue's own bookkeeping closely enough for the Node side to be
// tested against it: submitted words are deduped, and a word that has already
// been "found" is not taken on again.
const acquireSeen = new Set();
const acquireQueued = [];
const acquireDone = [];

/**
 * Per-word job records, in the shape the real queue keeps them.
 *
 * The dictionary's download button is watching one word, so the useful reply is
 * not a count of what was queued but what happened to *that* word — including
 * which hosts were asked, in order. `urgent` and `force` are recorded rather than
 * acted on: the assertion worth making on this side of the pipe is that they
 * crossed it at all.
 */
const acquireJobs = new Map();

function noteJob(word, state, extra = {}) {
    const now = Date.now() / 1000;
    let job = acquireJobs.get(word);
    if (!job) {
        job = {
            word, state, urgent: false, force: false,
            queued_at: now, started_at: null, finished_at: null,
            tried: [], source: null, reason: null,
        };
        acquireJobs.set(word, job);
    }
    job.state = state;
    if (state === 'working' && job.started_at === null) job.started_at = now;
    if (state === 'done' || state === 'failed') job.finished_at = now;
    Object.assign(job, extra);
    return job;
}

/** The stub's idea of asking a host: recorded, never sent. */
function noteAttempt(word, source, ok) {
    const job = acquireJobs.get(word);
    if (job) job.tried.push({ source, url: `https://${source}.example/${word}`, ok });
}

function jobsObject() {
    return Object.fromEntries([...acquireJobs].map(([w, j]) => [w, { ...j, tried: [...j.tried] }]));
}

function record(obj) {
    if (!LOG) return;
    try { fs.appendFileSync(LOG, JSON.stringify(obj) + '\n'); } catch { /* ignore */ }
}

function send(obj) {
    process.stdout.write(JSON.stringify(obj) + '\n');
}

/** One landmark frame: the shapes the frontend indexes into, filled with zeros. */
function blankFrame(seed) {
    const pt = (i) => ({ x: (seed % 10) / 10 + i / 1000, y: 0.5, z: 0 });
    return {
        pose: Array.from({ length: 33 }, (_, i) => pt(i)),
        left_hand: Array.from({ length: 21 }, (_, i) => pt(i)),
        right_hand: Array.from({ length: 21 }, (_, i) => pt(i)),
    };
}

function handle(req) {
    record(req);

    if (req.command === 'ping') return send({ status: 'ok', command: 'ping' });
    if (req.command === 'vocab') {
        // Acquired words join the live vocabulary in the real daemon, so they have
        // to show up here too or a reconcile would undo the learning.
        const words = VOCAB.concat(
            acquireDone.filter(w => !VOCAB.some(v => v.word === w))
                .map(w => ({ word: w, tier: 'ready', source: 'stub-source' }))
        );
        return send({ status: 'ok', command: 'vocab', count: words.length, words });
    }
    if (req.command === 'acquire') {
        let queued = 0;
        for (const raw of req.words || []) {
            const w = String(raw || '').trim().toLowerCase();
            if (!w) continue;
            // `force` is a caller saying "I know you think you have this" — the
            // dictionary click, for a word whose only clip is a shared lesson
            // video. Without honouring it here the second half of the download
            // flow could not be tested at all, because the first success would
            // make every later request a no-op.
            if (!req.force && (acquireSeen.has(w) || acquireDone.includes(w))) continue;
            acquireSeen.add(w);
            if (!acquireQueued.includes(w)) acquireQueued.push(w);
            queued++;
            noteJob(w, 'queued', {
                urgent: !!req.urgent, force: !!req.force,
                started_at: null, finished_at: null, tried: [], source: null, reason: null,
            });

            const settle = () => {
                acquireSeen.delete(w);
                const i = acquireQueued.indexOf(w);
                if (i !== -1) acquireQueued.splice(i, 1);
            };
            if (WILL_FAIL_ACQUIRE.has(w)) {
                setTimeout(() => {
                    noteJob(w, 'working');
                    noteAttempt(w, 'spreadthesign', false);
                    noteAttempt(w, 'aslbricks', false);
                    settle();
                    // No event: a failure is not something the real worker
                    // volunteers. The page finds out by polling, which is the
                    // path worth exercising.
                    noteJob(w, 'failed', { reason: 'no-source' });
                }, ACQUIRE_MS);
                continue;
            }
            if (WILL_ACQUIRE.has(w)) {
                // Deliberately unsolicited and deliberately late: the real worker
                // takes seconds to minutes, and this is the message that used to
                // be mis-delivered to whoever was waiting on `vocab`.
                setTimeout(() => {
                    noteJob(w, 'working');
                    noteAttempt(w, 'spreadthesign', true);
                    settle();
                    if (!acquireDone.includes(w)) acquireDone.push(w);
                    noteJob(w, 'done', { source: 'stub-source' });
                    // No count is sent. The real daemon folds an acquired word into
                    // its vocabulary on its request thread, not on the worker, so at
                    // the moment this event goes out the new total has not happened
                    // yet — the API keeps its own tally instead.
                    send({ status: 'ok', command: 'acquired', word: w, source: 'stub-source' });
                }, ACQUIRE_MS);
            }
        }
        return send({
            status: 'ok', command: 'acquire', queued,
            pending: acquireQueued.length, jobs: jobsObject(),
        });
    }
    if (req.command === 'acquire-jobs') {
        // Every job, not the one that was asked about — the API correlates daemon
        // replies by command name alone, so a reply that carries all of them is
        // correct for whichever caller receives it.
        return send({
            status: 'ok', command: 'acquire-jobs', jobs: jobsObject(),
            pending: acquireQueued.length, current: acquireQueued[0] || null,
        });
    }
    if (req.command === 'acquire-status') {
        return send({
            status: 'ok', command: 'acquire-status', running: true,
            pending: acquireQueued.length, current: acquireQueued[0] || null,
            recent: acquireDone.map(w => ({ word: w, source: 'stub-source' })),
            queued: acquireSeen.size + acquireDone.length,
            acquired: acquireDone.length, failed: 0, skipped: 0, cooling: 0,
        });
    }

    // Mirror the daemon's own precedence: sentence wins over words.
    let words = [];
    let arabic = [];
    if (req.sentence) {
        words = String(req.sentence).toLowerCase().split(/\s+/).filter(Boolean);
        arabic = words.slice();
    } else if (Array.isArray(req.words)) {
        words = req.words.slice();
        const supplied = req.arabic_words || [];
        arabic = words.map((w, i) => supplied[i] || w);
    }

    if (FAIL_MARK && JSON.stringify([req.sentence || '', ...words]).includes(FAIL_MARK)) {
        return send({ status: 'error', message: 'Simulated animator failure', word_mappings: [] });
    }

    const skipped = [];
    const kept = [];
    const keptArabic = [];
    const word_mappings = [];
    const well = healed();
    words.forEach((w, i) => {
        // Where the real hook sits: before the clip lookup, not after, because the
        // lookup is the slow part and a word announced afterwards is a word the
        // user waited through in silence.
        if (REPORT_PROGRESS) {
            send({ status: 'progress', stage: 'rendering', index: i + 1, total: words.length });
        }
        const reason = skipReasonFor(w, well);
        if (reason) {
            skipped.push({ word: w, reason });
            // `no_animation` rather than `unknown` for the two reasons that mean
            // "the vocabulary has this word, the clip does not play" — that is the
            // status the real animator reports for them, and the page's unsigned
            // list is keyed on it.
            const status = reason === 'no_data' ? 'unknown' : 'no_animation';
            word_mappings.push({ input: w, english: reason === 'no_data' ? null : w,
                                 arabic: arabic[i], status, via: null });
            return;
        }
        kept.push(w);
        keptArabic.push(arabic[i]);
        word_mappings.push({ input: w, english: w, arabic: arabic[i], status: 'exact', via: null });
    });

    if (kept.length === 0) {
        return send({ status: 'error', message: 'No signable words found', word_mappings });
    }

    const word_boundaries = kept.map((w, i) => ({
        word: w,
        arabic: keptArabic[i],
        start: i * FRAMES_PER_WORD,
        holdStart: i * FRAMES_PER_WORD + 1,
        end: (i + 1) * FRAMES_PER_WORD,
    }));
    const totalFrames = kept.length * FRAMES_PER_WORD;

    if (req.mode === 'landmarks') {
        return send({
            status: 'ok',
            mode: 'landmarks',
            fps: 30,
            totalFrames,
            words: kept,
            arabic_words: keptArabic,
            word_boundaries,
            skipped,
            frames: Array.from({ length: totalFrames }, (_, i) => blankFrame(i)),
            word_mappings,
        });
    }

    // Sprite mode reads its numbers back out of the manifest the animator wrote,
    // so the stub has to write one or the server has nothing to serve.
    try {
        fs.mkdirSync(req.output_frames_dir, { recursive: true });
        fs.writeFileSync(
            path.join(req.output_frames_dir, 'manifest.json'),
            JSON.stringify({
                fps: 30,
                totalFrames,
                words: kept,
                arabic_words: keptArabic,
                word_boundaries,
                skipped,
                frameWidth: 400,
                frameHeight: 300,
                spriteCols: totalFrames,
                spriteRows: 1,
            }),
            'utf8'
        );
    } catch (e) {
        return send({ status: 'error', message: `stub could not write manifest: ${e.message}` });
    }
    send({
        status: 'ok',
        fps: 30,
        totalFrames,
        words: kept,
        arabic_words: keptArabic,
        word_boundaries,
        skipped,
        word_mappings,
    });
}

send({ status: 'ready', vocabCount: 2001, readyCount: 230 });

readline.createInterface({ input: process.stdin }).on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try { req = JSON.parse(trimmed); } catch { return; }
    try { handle(req); } catch (e) { send({ status: 'error', message: String(e && e.message) }); }
});
