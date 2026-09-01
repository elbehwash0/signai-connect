/* ═══════════════════════════════════════════════════════
   SignAI Velocity — API Bridge Server
   ═══════════════════════════════════════════════════════
   Lightweight Express server that bridges the frontend
   to the local Python ML script via child_process.

   Usage:
     cd api-server
     npm install
     npm run dev        (with --watch auto-reload)
     npm start          (production)

   Endpoint:
     POST /api/start-translator  →  spawns realtime_recognizer.py
     GET  /api/status             →  health check
   ═══════════════════════════════════════════════════════ */

import express from 'express';
import cors from 'cors';
import { spawn, execSync, exec } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import {
    translateToGloss,
    setVocabulary as setGlossVocabulary,
    warmup as warmupGloss,
    glossStatus,
} from './gloss.js';
import { planAnimation, mergeSkipped, mergeMappings } from './glossPlan.js';
import {
    ANIMATION_CACHE_VERSION,
    planKey,
    sessionIdFor,
    stripInvisible,
} from './cacheKeys.js';
import * as planCache from './planCache.js';
import { clearWord, clearAll, describe } from './clear-cache.js';
import {
    ANIMATOR_ACTIONS,
    assertShellSafe,
    isSafeAction,
    localOnly,
    safeWords,
} from './localGuard.js';
import {
    beginProgress,
    markProgress,
    finishProgress,
    readProgress,
    progressIdFrom,
    isValidProgressId,
} from './progress.js';

// ── ESM __dirname polyfill ──
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
// Honour PORT so a check harness can start its own instance alongside a dev
// server already holding 3001. Unset in normal use, so the default stands.
const PORT = Number(process.env.PORT) || 3001;

// ── Middleware ──
app.use(cors({ origin: '*' }));
app.use(express.json());

// ── Resolve paths ──
const candidate1 = path.resolve(__dirname, '..');
const candidate2 = path.resolve(__dirname, '..', '..');
const PROJECT_ROOT = fs.existsSync(path.join(candidate1, 'sign_translator')) ? candidate1 : candidate2;
const SIGN_TRANSLATOR_DIR = path.join(PROJECT_ROOT, 'sign_translator');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
// Honoured for the same reason as PORT: a check harness needs somewhere to write
// that is not the cache a running dev server is serving from. Unset in normal
// use, so the default stands.
const ANIMATIONS_DIR = process.env.SIGNAI_ANIMATIONS_DIR || path.join(PUBLIC_DIR, 'animations');

// The animation cache version and the sessionId format live in cacheKeys.js, so
// the tool that deletes cached animations computes the same names this server
// writes. It did not, which is why clearing a word's cache never changed
// anything on screen.
const PYTHON_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'sign_to_arabic', 'realtime_recognizer.py');
// Overridable alongside SIGNAI_PYTHON so a check harness can put a stub daemon
// behind the same NDJSON protocol without needing mediapipe installed.
const SIGN_ANIMATOR_SCRIPT = process.env.SIGNAI_ANIMATOR_SCRIPT
    || path.join(SIGN_TRANSLATOR_DIR, 'arabic_to_sign', 'sign_animator_v2.py');
// A venv puts its interpreter in a different place per platform: Scripts\python.exe
// on Windows, bin/python on Linux and macOS. Only the Windows path used to be
// looked for, so a clone that followed the README on Linux built a perfectly good
// venv and then never used it — PYTHON_BIN fell through to bare `python`, an
// interpreter with none of the deps, and every sign feature failed with an import
// error pointing nowhere near the cause. Both layouts are checked on every
// platform now, first match wins, so a venv made under WSL or Git Bash counts too.
const PYTHON_VENV_CANDIDATES = [
    path.join(SIGN_TRANSLATOR_DIR, 'venv', 'Scripts', 'python.exe'),
    path.join(SIGN_TRANSLATOR_DIR, 'venv', 'bin', 'python'),
];

// Create animations directory if it doesn't exist
if (!fs.existsSync(ANIMATIONS_DIR)) {
    fs.mkdirSync(ANIMATIONS_DIR, { recursive: true });
}

// ── Serve static files ──
app.use(express.static(PUBLIC_DIR));
// Fallback to system python if venv doesn't exist. SIGNAI_PYTHON overrides both,
// which is how a check harness stands in a stub for the animator daemon — and
// also the escape hatch for anyone whose interpreter is not on PATH as `python`.
const PYTHON_BIN = process.env.SIGNAI_PYTHON
    || PYTHON_VENV_CANDIDATES.find((p) => fs.existsSync(p))
    || 'python';

// ── Track the translator (OpenCV) process ──
let translatorProcess = null;
let processStatus = 'stopped'; // 'stopped' | 'running' | 'error'
let processLogs = [];
const MAX_LOG_LINES = 100;

// ── Track the WebSocket server process ──
const WS_SERVER_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'ws_server.py');
let wsServerProcess = null;
let wsServerStatus = 'stopped';

// ── Track the Animator Daemon ──
let animatorDaemon = null;
const animatorQueue = [];
let isAnimating = false;
const inflightRequests = new Map(); // sentenceKey -> Promise for deduplication
// Pending control-command replies, keyed by the command each one is waiting for.
// Positional matching was fine while the daemon only ever spoke when spoken to;
// it now also volunteers "acquired" events from its background fetch worker, and
// a positional shift would hand one of those to whoever was waiting on `vocab`.
const daemonCommandWaiters = [];    // [{ command, fn }]
let renderableWords = null;         // loaded from renderable-words.json at startup
let lastReconcile = null;           // what the daemon corrected in that file, if anything

function addLog(source, message) {
    const entry = {
        timestamp: new Date().toISOString(),
        source,
        message: message.toString().trim(),
    };
    processLogs.push(entry);
    if (processLogs.length > MAX_LOG_LINES) {
        processLogs = processLogs.slice(-MAX_LOG_LINES);
    }
    console.log(`[${source}] ${entry.message}`);
}

// ═══════════════════════════════════════════════════════
// GET /api/tts
// Proxies Google TTS to bypass Referer blocks
// ═══════════════════════════════════════════════════════
app.get('/api/tts', async (req, res) => {
    try {
        const text = req.query.text;
        if (!text) return res.status(400).send('No text provided');
        
        const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=ar&client=tw-ob&q=${encodeURIComponent(text)}`;
        const response = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0'
            }
        });
        
        if (!response.ok) {
            throw new Error(`Google TTS responded with status ${response.status}`);
        }
        
        res.set({
            'Content-Type': 'audio/mpeg',
            'Cache-Control': 'no-cache'
        });
        
        const buffer = await response.arrayBuffer();
        res.send(Buffer.from(buffer));
    } catch (err) {
        addLog('ERROR', `TTS Proxy failed: ${err.message}`);
        res.status(500).send(err.message);
    }
});

// ═══════════════════════════════════════════════════════
// POST /api/start-translator
// Spawns the Python realtime_recognizer.py script
// and responds immediately so the frontend doesn't hang.
// ═══════════════════════════════════════════════════════
app.post('/api/start-translator', (req, res) => {
    // ── Guard: already running ──
    if (translatorProcess && processStatus === 'running') {
        return res.status(200).json({
            status: 'already_running',
            message: 'Translation engine is already running.',
            pid: translatorProcess.pid,
        });
    }

    // ── Validate that the script exists ──
    if (!fs.existsSync(PYTHON_SCRIPT)) {
        addLog('ERROR', `Python script not found: ${PYTHON_SCRIPT}`);
        return res.status(500).json({
            status: 'error',
            message: `Python script not found at: ${PYTHON_SCRIPT}`,
        });
    }

    // ── Validate that the python binary exists ──
    if (PYTHON_BIN !== 'python' && !fs.existsSync(PYTHON_BIN)) {
        addLog('ERROR', `Python binary not found: ${PYTHON_BIN}`);
        return res.status(500).json({
            status: 'error',
            message: `Python virtual environment not found. Expected at: ${PYTHON_BIN}`,
        });
    }

    addLog('SERVER', `Starting translator with: ${PYTHON_BIN}`);
    addLog('SERVER', `Script: ${PYTHON_SCRIPT}`);
    addLog('SERVER', `Working directory: ${SIGN_TRANSLATOR_DIR}`);

    try {
        // ── Spawn the process ──
        // cwd is set to sign_translator/ so that relative imports work
        // 'detached' is NOT set so the child dies when Node exits
        translatorProcess = spawn(PYTHON_BIN, [PYTHON_SCRIPT], {
            cwd: SIGN_TRANSLATOR_DIR,
            env: { ...process.env },
            stdio: ['ignore', 'pipe', 'pipe'],
            // On Windows, windowsHide: false so the OpenCV window can show
            windowsHide: false,
        });

        processStatus = 'running';
        addLog('SERVER', `Process spawned with PID: ${translatorProcess.pid}`);

        // ── Capture stdout ──
        translatorProcess.stdout.on('data', (data) => {
            addLog('STDOUT', data);
        });

        // ── Capture stderr ──
        translatorProcess.stderr.on('data', (data) => {
            addLog('STDERR', data);
        });

        // ── Handle process exit ──
        translatorProcess.on('close', (code) => {
            addLog('SERVER', `Process exited with code ${code}`);
            processStatus = 'stopped';
            translatorProcess = null;
        });

        // ── Handle spawn errors (e.g., ENOENT if python not found) ──
        translatorProcess.on('error', (err) => {
            addLog('ERROR', `Failed to start process: ${err.message}`);
            processStatus = 'error';
            translatorProcess = null;
        });

        // ── Respond immediately ──
        return res.status(200).json({
            status: 'running',
            message: 'Translation engine started successfully. The OpenCV window should appear shortly.',
            pid: translatorProcess.pid,
        });

    } catch (err) {
        addLog('ERROR', `Spawn exception: ${err.message}`);
        processStatus = 'error';
        translatorProcess = null;

        return res.status(500).json({
            status: 'error',
            message: `Failed to start the translation engine: ${err.message}`,
        });
    }
});

// ═══════════════════════════════════════════════════════
// POST /api/stop-translator
// Kills the running Python process.
// ═══════════════════════════════════════════════════════
app.post('/api/stop-translator', (req, res) => {
    if (!translatorProcess || processStatus !== 'running') {
        return res.status(200).json({
            status: 'stopped',
            message: 'No translator process is currently running.',
        });
    }

    try {
        addLog('SERVER', `Stopping process PID: ${translatorProcess.pid}`);
        translatorProcess.kill('SIGTERM');
        processStatus = 'stopped';
        translatorProcess = null;

        return res.status(200).json({
            status: 'stopped',
            message: 'Translation engine stopped.',
        });
    } catch (err) {
        addLog('ERROR', `Failed to stop process: ${err.message}`);
        return res.status(500).json({
            status: 'error',
            message: `Failed to stop: ${err.message}`,
        });
    }
});

// ═══════════════════════════════════════════════════════
// GET /api/status
// Returns current engine status + recent logs.
// ═══════════════════════════════════════════════════════
app.get('/api/status', (req, res) => {
    res.json({
        status: processStatus,
        pid: translatorProcess?.pid || null,
        pythonBin: PYTHON_BIN,
        scriptPath: PYTHON_SCRIPT,
        logs: processLogs.slice(-20),
        // Which Groq model is answering, what is rate-limited right now, and the
        // last error — enough to tell "the key is missing" from "the fast model is
        // cooling off" without reading the log. Never includes the key itself.
        gloss: glossStatus(),
        // Enough to answer "is the cache working" without reading the log: how
        // many typed sentences resolve without a gloss call, and which animation
        // version the directories on disk belong to.
        cache: { version: ANIMATION_CACHE_VERSION, plan: planCache.planCacheStats() },
    });
});

// ═══════════════════════════════════════════════════════
// POST /api/text-to-sign
// Generate sign language skeleton animation frames
// ═══════════════════════════════════════════════════════

/**
 * Read an already-rendered animation back out of its directory, or null.
 *
 * This is the one place that knows how a cached animation is turned into a
 * response, and it exists because there used to be two: the pointer path and the
 * post-gloss path each had their own copy of the manifest parsing, and only one
 * of them rejected a manifest written before `word_boundaries` existed. The
 * duplicate is also what makes the pointer safe — a pointer is only a hint, and
 * "verify it" means exactly "this returned something".
 *
 * Anything unreadable is a miss, never an error: the request then does the work
 * it would have done if the cache had been empty.
 *
 * @param {string} sessionId  `anim_<md5>` directory name
 * @param {boolean} landmarksMode
 * @returns {object|null} the response payload
 */
function readCachedResponse(sessionId, landmarksMode) {
    if (!sessionId || typeof sessionId !== 'string' || !sessionId.startsWith('anim_')) {
        return null;
    }
    const dir = path.join(ANIMATIONS_DIR, sessionId);

    if (landmarksMode) {
        // Landmarks payloads are written whole, so the file *is* the response.
        try {
            const data = JSON.parse(fs.readFileSync(path.join(dir, 'landmarks.json'), 'utf8'));
            // A truncated write can still parse as JSON. Frames are what the
            // caller came for, so their absence is a miss.
            if (!data || !Array.isArray(data.frames) || data.frames.length === 0) return null;
            return data;
        } catch {
            return null;
        }
    }

    try {
        const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
        // A manifest written before word_boundaries existed cannot drive caption
        // sync, and its totalFrames may overcount the sprite. Regenerate instead
        // of serving a stale shape.
        if (!Array.isArray(manifest.word_boundaries) || manifest.word_boundaries.length === 0) {
            addLog('API', `Cache for ${sessionId} predates word_boundaries, regenerating...`);
            return null;
        }
        const spritePath = path.join(dir, 'sprite.jpg');
        return {
            status: 'ok',
            sessionId,
            fps: manifest.fps || 30,
            totalFrames: manifest.totalFrames || 0,
            words: manifest.words || [],
            arabic_words: manifest.arabic_words || [],
            word_boundaries: manifest.word_boundaries || [],
            skipped: manifest.skipped || [],
            word_mappings: manifest.word_mappings || [],
            frameBaseUrl: `/animations/${sessionId}/`,
            frameWidth: manifest.frameWidth,
            frameHeight: manifest.frameHeight,
            spriteCols: manifest.spriteCols,
            spriteRows: manifest.spriteRows,
            spriteUrl: fs.existsSync(spritePath) ? `/animations/${sessionId}/sprite.jpg` : undefined,
        };
    } catch {
        return null;
    }
}

/**
 * Skip verdicts in a cached animation that the vocabulary no longer agrees with.
 *
 * A rendered animation stores the words it could not sign, and that list is
 * replayed verbatim on every later cache hit. Most of the reasons are statements
 * about a moment rather than about the word — `no_data` and `acquiring` were true
 * when the clip had not landed yet, `render_budget` only ever meant the request
 * ran out of extraction time — so once the clip is on disk the stored answer is
 * simply wrong, and nothing invalidated it. That is how `stay` kept disappearing
 * from "If it rains tomorrow, we should stay home." for as long as the pointer
 * lived: one early render missed it, every later one replayed the miss, and the
 * word had been renderable the whole time.
 *
 * `tier: 'ready'` is the whole test, and it is what makes the list of reasons below
 * shorter than it looks. The tier is what the daemon reconciles its own clip index
 * against at startup, so it cannot disagree with the renderer about a word being
 * present — and it is the tier, not the reason, that carries the new information. A
 * word still at `fetch` is left alone whatever it was skipped for: the cached verdict
 * is the truth for it, and re-rendering would only reproduce it.
 *
 * That is why `dead_clip` and `no_valid_frames` are listed too, though they are
 * durable facts about bytes rather than about a moment. The daemon tiers a word whose
 * only clip is dead at `fetch`, so those skips are not re-checked while they are
 * still true; the day a better source lands the word turns `ready` and the stored
 * verdict has to go. `if` is exactly that case — its one clip extracts to nothing,
 * four downloads had failed, and every animation that dropped the conditional would
 * have gone on dropping it after a working clip arrived.
 *
 * @param {Array<{word: string, reason?: string}>} skipped
 * @param {string} sessionId  the animation the list came from, for the re-check ledger
 * @returns {string[]} words the cached animation calls unsignable that are not
 */
const RECHECK_REASONS = new Set([
    'no_data', 'acquiring', 'render_budget', 'dead_clip', 'no_valid_frames',
]);

/**
 * Animation/word pairs already re-checked once in this process.
 *
 * The tier and the renderer can disagree durably: reconcile only corrects tiers for
 * words the daemon named, so a word the export calls `ready` and the daemon has
 * since lost keeps its optimistic tier for as long as the file is stale. Without a
 * ledger every cache hit on such a sentence would re-render, get the same skip back,
 * store it, and re-render again on the next request — a permanent cache miss for the
 * words most likely to be asked for repeatedly. One re-check per pair is all the
 * information there is to gain: if the clip really did land, the re-render picks it
 * up; if it did not, the stored verdict was right and replaying it is correct.
 *
 * A restart clears it, which is the right cadence — a restart is also when the
 * vocabulary is re-read and reconciled, so there is genuinely something new to learn.
 */
const recheckedSkips = new Set();
const RECHECK_LEDGER_MAX = 5000;

function outdatedSkips(skipped, sessionId) {
    if (!Array.isArray(skipped) || skipped.length === 0) return [];
    if (!renderableWords || !Array.isArray(renderableWords.words)) return [];
    const out = [];
    for (const s of skipped) {
        if (!s || !s.word || !RECHECK_REASONS.has(s.reason)) continue;
        const w = String(s.word).trim().toLowerCase();
        if (!w || out.includes(w)) continue;
        const entry = renderableWords.words.find(e => e.english === w);
        if (!entry || entry.tier !== 'ready') continue;
        if (recheckedSkips.has(`${sessionId || '?'}|${w}`)) continue;
        out.push(w);
    }
    return out;
}

/**
 * Spend the re-check for these words, so the next request replays instead.
 *
 * Deliberately not done inside `outdatedSkips`: one request consults it twice — the
 * plan pointer first, then the animation directory — and those two very often name
 * the same animation. Claiming on the first consultation made the second one report
 * "nothing stale here" and serve the very file the first had just rejected, which is
 * how the healed word stayed missing. Both checks have to see the same world; the
 * claim belongs after them, at the point the request has committed to re-rendering.
 */
function noteRecheck(sessionId, words) {
    if (!sessionId || !Array.isArray(words) || words.length === 0) return;
    if (recheckedSkips.size > RECHECK_LEDGER_MAX) recheckedSkips.clear();
    for (const w of words) recheckedSkips.add(`${sessionId}|${w}`);
}

/**
 * Point every key this request answered for at the animation it produced.
 *
 * The session is passed explicitly rather than read off the payload because a
 * landmarks response is the daemon's own message, written to disk verbatim, and
 * it does not carry one — taking it from the payload silently skipped the
 * pointer for every landmarks request, which is half the traffic.
 *
 * @param {string[]} keys      plan-pointer keys (not gloss identities)
 * @param {string} sessionId   the `anim_<md5>` directory the answer came from
 * @param {object} meta        stored alongside for debugging: sentence, mode,
 *                             literal, grammar
 */
function rememberPlan(keys, sessionId, meta) {
    if (!Array.isArray(keys) || keys.length === 0 || !sessionId) return;
    for (const key of keys) planCache.set(key, sessionId, meta || {});
}

/**
 * Turn a rejected async handler into a normal Express error.
 *
 * Express 4 does not await handlers, so a throw anywhere after the first `await`
 * is an unhandled rejection and the request simply never answers — the client
 * waits for its own timeout and the server logs nothing. That was survivable
 * while the handler registered its dedup entry as its last act; it is not now
 * that the entry is registered first, because a stranded entry makes every later
 * request for the same sentence wait on a promise nothing will ever settle.
 */
const guard = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.post('/api/text-to-sign', guard(async (req, res) => {
    const { sentence, mode, literal, grammar } = req.body;
    if (!sentence || typeof sentence !== 'string') {
        return res.status(400).json({ error: 'Sentence is required' });
    }

    // Where this request will report its stages, if the client asked for that by
    // sending an id. Opt-in and validated: an old client that sends nothing gets
    // the same behaviour it always had, and `track` is a no-op it costs nothing
    // to sprinkle through the paths below. See progress.js for why the record can
    // only ever hold a stage name and numbers.
    const progressId = progressIdFrom(req.body);
    if (progressId) beginProgress(progressId);
    const track = (stage, detail) => {
        if (progressId) markProgress(progressId, stage, detail);
    };
    // Only the exits that answer here need this; once the task is queued,
    // settleTask closes the record out for every remaining path.
    const trackDone = (ok) => {
        if (progressId) finishProgress(progressId, ok);
    };

    // Keep Arabic characters, strip only invisible directional markers. Shared
    // with the clear-cache tool so both fold the text the same way.
    const sentenceTrimmed = stripInvisible(sentence).trim();
    if (sentenceTrimmed.length === 0) {
        trackDone(false);
        return res.status(400).json({ error: 'Sentence cannot be empty' });
    }

    const isLandmarksMode = mode === 'landmarks';
    // Dictionary lookups resolve literally: "a" and "u" there mean the
    // fingerspelled letters, while the same tokens inside a sentence mean an
    // article and the word "you". The two produce different animations for the
    // same text, so the flag belongs in both keys below or one caller gets the
    // other's cached frames.
    const isLiteral = literal === true;
    // Which grammar the answer is written in: 'english' keeps natural English word
    // order, anything else is ASL. Read leniently for the same reason `mode` and
    // `literal` are — every existing caller sends nothing and must keep behaving
    // exactly as it does today. Only one representation is ever generated: the
    // gloss layer picks one system prompt from this and asks for that one.
    const grammarMode = grammar === 'english' ? 'english' : 'asl';

    // ── The pointer, before anything expensive ────────────────────────────────
    // What the user typed is enough to find the animation it produced last time.
    // The animation's own identity is not: that depends on the gloss, and waiting
    // for the gloss to discover the frames were already on disk is what made a
    // retyped sentence cost a model round trip and up to 5.2s of budget. The
    // pointer is a hint, so it is verified by reading the directory it names and
    // dropped if that fails. See planCache.js.
    const pKey = planKey({
        sentence: sentenceTrimmed,
        literal: isLiteral,
        landmarks: isLandmarksMode,
        grammar: grammarMode,
    });
    track('checking');
    const pointer = planCache.get(pKey);
    let pointerStale = [];
    if (pointer) {
        const hit = readCachedResponse(pointer.sessionId, isLandmarksMode);
        const stale = hit ? outdatedSkips(hit.skipped, pointer.sessionId) : [];
        if (hit && stale.length > 0) {
            // The frames are readable, but they are short of words that sign
            // today. Serving them would repeat a miss the vocabulary has already
            // moved past, so the pointer is dropped and the sentence re-rendered.
            // Cheaper than it looks: the gloss for it is still cached, so this
            // costs the animator and not the model.
            addLog('API', `Cached animation for "${sentenceTrimmed}" predates a clip ` +
                `for ${stale.join(', ')} — re-rendering instead of replaying the skip`);
            pointerStale = stale;
            planCache.remove(pKey);
        } else if (hit) {
            addLog('API', `Cache hit, no gloss needed, for: ${sentenceTrimmed}`);
            // 'cached' then 'done' rather than straight to 'done': a hit answers in
            // a few milliseconds, so the pill will almost certainly receive both in
            // its first poll — and it is the step list, not the live stage, that
            // lets it show the user *why* it was instant.
            track('cached');
            trackDone(true);
            // A hit skips the gloss *and* the animator, so neither of the enqueue
            // calls further down runs — and a cached answer still names the words
            // it could not sign. Without this, the sentences most likely to be
            // retried are the only ones that never ask for their missing clips
            // again, which is the "it says acquiring forever" case.
            enqueueSkipped(hit.skipped, 'a remembered animation');
            // Say why it was instant. This is the path behind "the translation
            // takes almost no time, so I don't think it uses the AI" — and the
            // truthful answer is that this exact wording was glossed and rendered
            // on an earlier request and neither step ran again. A response that
            // simply omitted the receipt would leave that indistinguishable from a
            // gloss layer that is switched off.
            return res.json(tagOutgoing(hit, {
                glossMeta: {
                    source: 'plan-cache', model: null, provider: 'none',
                    latencyMs: 0, cached: true, rewritten: false,
                    // Which switch position this animation belongs to. The pointer
                    // is keyed by grammar, so a hit is always this request's mode.
                    grammar: grammarMode,
                    // What the model understood, from the request that earned these
                    // frames. A pointer written before this field existed has no
                    // meaning to report, and null is how the receipt already says
                    // "there is nothing to show here".
                    meaning: pointer.meaning ? String(pointer.meaning) : null,
                },
            }, 200));
        } else {
            // The frames it named are gone: a cleared cache, a version bump, or a
            // directory that never finished being written. Wrong exactly once.
            planCache.remove(pKey);
        }
    }

    // ── Request deduplication ─────────────────────────────────────────────────
    // Keyed on what was typed and checked before the gloss, so two clients asking
    // at the same moment share one gloss call as well as one animation. A second
    // key derived from the gloss is registered further down: two different
    // phrasings can gloss to the same sentence, and they must not both drive the
    // daemon into the same output directory.
    if (inflightRequests.has(pKey)) {
        addLog('API', `Dedup: waiting for in-flight request for: ${sentenceTrimmed}`);
        // Reported as queue depth rather than as its own stage. From the user's
        // side this *is* waiting for the animator; that the wait is on someone
        // else's identical request is an implementation detail, and inventing a
        // stage for it would mean a label nobody can act on.
        track('queued', { depth: 1 });
        try {
            const shared = await inflightRequests.get(pKey);
            trackDone(true);
            // `shared` is the other request's payload, undecorated — tagOutgoing
            // only ever copies for the response it is sending, so that request's
            // receipt never reached this object. Naming this one 'shared' keeps it
            // from being read as a gloss that ran here and found nothing.
            return res.json(tagOutgoing(shared, {
                glossMeta: {
                    source: 'shared', model: null, provider: 'none',
                    latencyMs: 0, cached: false, rewritten: false,
                    // Safe to state: `pKey` carries the grammar, so the request
                    // being shared is one in this same mode.
                    grammar: grammarMode,
                },
            }, 200));
        } catch (e) {
            trackDone(false);
            return res.status(500).json({
                status: 'error',
                message: e && e.message ? e.message : 'Animation failed',
            });
        }
    }

    // One promise for everyone waiting on this request, however they arrived and
    // whether it ends up answered from the cache, by the daemon, or by a failure.
    let dedupResolve, dedupReject;
    const dedupPromise = new Promise((resolve, reject) => {
        dedupResolve = resolve;
        dedupReject = reject;
    });
    // Nobody may ever await this promise. Without a no-op handler its rejection
    // would surface as an unhandledRejection on every failed animation.
    dedupPromise.catch(() => {});
    // Two lists, because the two key spaces are not interchangeable. `dedupKeys`
    // is every key a waiter could be parked under and must all be released;
    // `planKeys` is only the keys a future request will *look up* — the gloss
    // identity is not one of them, and writing pointers under it would leave a
    // file per request that nothing ever reads.
    const dedupKeys = [pKey];
    const planKeys = [pKey];
    inflightRequests.set(pKey, dedupPromise);

    const planMeta = {
        sentence: sentenceTrimmed,
        mode: isLandmarksMode ? 'landmarks' : 'sprite',
        literal: isLiteral,
        grammar: grammarMode,
    };

    // Last-resort release. Every deliberate exit clears its own keys, and once the
    // task is queued settleTask owns them — so this only fires when the handler
    // ended without doing either, which means something threw and the guard above
    // turned it into a 500. Left alone, those keys would make every later request
    // for the same sentence wait on a promise nothing will settle.
    //
    // The identity check matters: by the time this runs a *later* request may
    // legitimately own the same key, and deleting that one would undo its dedup.
    let queued = false;
    res.on('close', () => {
        if (queued) return;
        let stranded = false;
        for (const k of dedupKeys) {
            if (inflightRequests.get(k) === dedupPromise) {
                inflightRequests.delete(k);
                stranded = true;
            }
        }
        if (stranded) {
            dedupReject(new Error('Request ended before the animation resolved'));
            // Only reachable when nothing answered — `reply` clears the keys, so a
            // request that replied is never stranded — and finishProgress ignores an
            // already-closed record anyway.
            trackDone(false);
            addLog('API', `Released a stranded dedup entry for: ${sentenceTrimmed}`);
        }
    });

    // Every exit that answers here rather than through the daemon goes through
    // this, so a waiter is never left holding a promise nothing will settle — the
    // bug that used to hang landmarks requests until the client gave up.
    const reply = (statusCode, payload, sid) => {
        for (const k of dedupKeys) inflightRequests.delete(k);
        if (statusCode >= 200 && statusCode < 300) {
            rememberPlan(planKeys, sid, planMeta);
            dedupResolve(payload);
        } else {
            dedupReject(new Error(
                payload && payload.message ? payload.message : 'Animation failed'));
        }
        trackDone(statusCode >= 200 && statusCode < 300);
        try {
            // Both flags go on the outgoing response and nowhere else. `payload` is
            // also the value every deduplicated waiter receives and, on the daemon
            // path, the object written to landmarks.json — and readCachedResponse
            // returns that file verbatim, so a baked-in `gloss` would keep crediting
            // a model that answered once, months ago. A shallow copy keeps the claim
            // scoped to the one request that can actually make it.
            res.status(statusCode).json(tagOutgoing(payload, {
                glossMeta: glossReceipt(gloss, glossMissReason),
            }, statusCode));
        } catch (e) {
            addLog('API', `Failed to send response: ${e.message}`);
        }
    };

    // ── Sentence → ASL gloss ──────────────────────────────────────────────────
    // ASL is not English with different vocabulary: "are you going to the store
    // tomorrow" signs as TOMORROW YOU GO STORE. Rewriting here, before the
    // animator sees anything, is what makes the animation a sentence rather than
    // a row of individually-correct words. gloss.js short-circuits the cases
    // where there is nothing to rewrite (dictionary lookups, single words,
    // sentences it has already answered), so the common paths cost nothing.
    //
    // Awaited, with no grace window in front of it. There used to be one: 700 ms,
    // after which this handler signed the sentence in the order it was typed and
    // left the gloss running so the *next* play would have it. A real Groq round
    // trip is 707 ms at best and 2.4-5.0 s typically, so that window closed on
    // nearly every fresh sentence — which is why the same phrase translated one way
    // and then differently on retry, and why translating felt instant. gloss.js is
    // now internally bounded (12 s per model attempt, 40 s overall, every model
    // tried twice) and reports its progress, so waiting for it is a wait the user
    // can see rather than a hang.
    let gloss = null;
    // Why there is no gloss object, when there is no gloss object. Feeds the
    // response receipt. Only one case reaches it now — the layer threw — because a
    // gloss that cannot be produced is answered as a failure rather than signed
    // around.
    let glossMissReason = null;
    // The one stage with a genuinely variable cost — a cache miss here is a network
    // round trip to Groq — so it is the stage most worth naming on screen. gloss.js
    // short-circuits mean it is often over instantly, which is exactly why the step
    // list exists rather than only a current stage.
    track('understanding');
    try {
        gloss = await translateToGloss(sentenceTrimmed, {
            literal: isLiteral,
            // One mode per request. The layer selects a single system prompt from
            // this and asks for that representation only — asking for both and
            // discarding one would pay for a gloss list nobody reads.
            grammar: grammarMode,
            // Per-model-attempt and paraphrase marks, straight from the layer that
            // knows which try is in flight. `track` filters to a fixed set of
            // numeric fields, so nothing about the sentence can leak through here.
            onStage: track,
        });
    } catch (err) {
        // Every model, twice, and none of them answered. Signing the words as typed
        // is the thing this change exists to stop doing: it produces a wrong
        // animation, caches frames under a key the real gloss will never ask for,
        // and reads to the user as a translation that simply lost some words. A 503
        // with no plan pointer written means a retry is a clean retry.
        glossMissReason = 'unavailable';
        addLog('ERROR', `Gloss unavailable for "${sentenceTrimmed}": ${err.message}`);
        trackDone(false);
        return res.status(503).json({
            status: 'error',
            reason: 'gloss-unavailable',
            message: 'The translator could not reach the AI that puts your sentence '
                + 'into sign order. Nothing was signed, because signing it in the '
                + 'wrong order would be worse. Please try again.',
            retryable: true,
        });
    }
    // Carried on the pointer so a cache hit can still say what the sentence was
    // understood to mean. The page shows that line under the stage as the evidence
    // that English mode produced English and ASL mode produced ASL structure, and
    // the interaction most likely to hit the pointer is exactly the one where it
    // matters — switching back to a mode already translated. Without this the
    // caption vanished on the switch back while the signs stayed, which reads as
    // the mode having lost its answer.
    planMeta.meaning = gloss && gloss.meaning ? String(gloss.meaning) : '';

    track('planning');
    const plan = planAnimation({
        sentence: sentenceTrimmed,
        gloss,
        literal: isLiteral,
        landmarks: isLandmarksMode,
    });
    if (plan.rewritten) {
        addLog('API', `Gloss [${gloss.source}${gloss.model ? ` ${gloss.model}` : ''} ` +
            `${gloss.latencyMs}ms]: ${gloss.words.join(' ')}`);
    }

    // Words the gloss layer had to drop are the ones nothing in the system can
    // sign. Hand them to the daemon's background worker now, before the cache and
    // dedup checks below can return early: a cached animation that says "no sign
    // for this" would otherwise keep saying it forever, since the request that
    // could have triggered a search never reaches the daemon again. The write is
    // fire-and-forget and only happens when there is something to look for.
    if (plan.glossSkipped) {
        enqueueSkipped(plan.glossSkipped, 'the gloss');
    }

    // The dedup/cache key has to include the mode. Landmarks and sprite requests
    // for the same sentence produce completely different payload shapes, so a
    // mode-blind key let a landmarks caller receive a sprite response (or wait on
    // a promise that would settle with the wrong thing).
    const sentenceKey = plan.sentenceKey;
    // The animation's identity: the gloss words when the sentence was rewritten,
    // the sentence itself when it was not, hashed with the cache version so an
    // animator change retires what is already on disk. cacheKeys.js owns the
    // format because the tool that deletes these directories has to agree with it.
    const sessionId = sessionIdFor(plan.cacheBody, isLiteral);

    // ── Deduplication on the gloss identity ──
    // The typed sentence was checked above. This catches the other case: a
    // different phrasing that glosses to the same thing, already in flight.
    if (inflightRequests.has(sentenceKey)) {
        addLog('API', `Dedup: waiting for the same gloss, in flight for: ${sentenceTrimmed}`);
        track('queued', { depth: 1 });
        try {
            // Same gloss identity means the same directory, so the pointer this
            // wording gets is the one that request is about to fill.
            return reply(200, await inflightRequests.get(sentenceKey), sessionId);
        } catch (e) {
            return reply(500, {
                status: 'error',
                message: e && e.message ? e.message : 'Animation failed',
            });
        }
    }
    dedupKeys.push(sentenceKey);
    inflightRequests.set(sentenceKey, dedupPromise);

    const framesDir = path.join(ANIMATIONS_DIR, sessionId);

    // ── Check Cache ──
    // The pointer missed but the animation may still be here: a sentence phrased
    // differently, or typed for the first time since the pointer cache was
    // cleared. Serving it also writes the pointer, so the next time this wording
    // is typed it never reaches the gloss at all.
    const cached = readCachedResponse(sessionId, isLandmarksMode);
    const cachedStale = cached ? outdatedSkips(cached.skipped, sessionId) : [];
    if (cached && cachedStale.length === 0) {
        addLog('API', `Cache hit for: ${sentenceTrimmed}`);
        track('cached');
        // Same reasoning as the pointer hit above: the animator does not run, so
        // its skip list has to be re-offered from here or it is only ever acted on
        // the very first time this animation was built.
        enqueueSkipped(cached.skipped, 'a cached animation');
        return reply(200, cached, sessionId);
    }
    if (cached) {
        // Readable frames that are missing a word which signs now. The directory is
        // the animation's identity, so re-rendering overwrites it in place and the
        // stale verdict is gone for every pointer that names it, not just this one.
        addLog('API', `Stored animation ${sessionId} predates a clip for ` +
            `${cachedStale.join(', ')} — rebuilding it`);
    }
    // Committed to re-rendering now, so the re-check is spent. If the animator still
    // cannot play these words, the verdict it writes this time is the one that gets
    // replayed — one extra render per animation and word, not one per request.
    noteRecheck(pointer && pointer.sessionId, pointerStale);
    noteRecheck(sessionId, cachedStale);

    addLog('API', `Queuing frame animation for: ${sentenceTrimmed}`);

    // Set a 60-second timeout so the HTTP request doesn't hang forever
    const timeoutId = setTimeout(() => {
        const idx = animatorQueue.findIndex(t => t.sessionId === sessionId && t.sentenceKey === sentenceKey);
        if (idx !== -1) {
            const task = animatorQueue.splice(idx, 1)[0];
            if (idx === 0) isAnimating = false;
            addLog('API', `Timeout: animation for "${sentenceTrimmed}" took too long`);
            settleTask(task, 504, { status: 'error', message: 'Animation generation timed out (60s)' });
            processAnimatorQueue();
        }
    }, 60000);

    animatorQueue.push({
        request: {
            ...plan.request,
            output_frames_dir: framesDir,
            mode: isLandmarksMode ? 'landmarks' : undefined,
        },
        res,
        sessionId,
        sentenceKey,
        // Every key this request is answering for: the typed sentence's pointer
        // key and the gloss identity. settleTask releases all of them, because a
        // caller waiting on either one is waiting on this same promise. Only
        // `planKeys` get a pointer written — see the two-list note above.
        dedupKeys,
        planKeys,
        planMeta,
        sentence: sentenceTrimmed,
        // Words the gloss layer could not sign at all. The animator never sees
        // them, so it cannot report them — they are merged into `skipped` on the
        // way out, which is what drives the "not available" caption.
        glossSkipped: plan.glossSkipped,
        glossTokens: plan.glossTokens,
        timeoutId,
        dedupResolve,
        dedupReject,
        // Carried so the daemon's per-word progress and settleTask can both find
        // the record without a lookup table: the animator serves one request at a
        // time, so whatever it reports belongs to animatorQueue[0].
        progressId,
        // The gloss receipt, resolved here rather than in settleTask because `gloss`
        // is a handler local and the task outlives the handler. It is only ever read
        // on the way out.
        glossMeta: glossReceipt(gloss, glossMissReason),
    });
    // Depth is read after the push, so it counts the requests genuinely ahead of
    // this one — including the one the animator is rendering right now. Zero means
    // it goes straight to the daemon, which is the common case and the one where a
    // "waiting" label would be a lie.
    track('queued', { depth: animatorQueue.length - 1 });
    // From here the queued task owns the dedup keys, so the safety net above must
    // stand down: a client that hangs up mid-animation should still deduplicate a
    // retry onto the render already in progress.
    queued = true;

    processAnimatorQueue();
}));

/**
 * GET /api/translate-progress?id=<progressId>&since=<seq>
 *
 * The read side of progress.js. Polled while a translation is in flight, roughly
 * twice a second, and answers in microseconds from a Map.
 *
 * An unknown id is 200 with `known:false`, not 404. The race is normal and
 * harmless — the poller can easily fire before Express has finished parsing the
 * POST body that creates the record, and again after the record has been swept —
 * and a 404 for a normal condition means a red line in devtools on every
 * successful translation, which trains people to ignore the console.
 *
 * There is deliberately nothing sensitive to protect here: the payload is a stage
 * name and up to three integers, never the sentence, never a word, never an error
 * message. That is what makes it safe to serve on a server that has no auth in
 * front of it — an id-guesser learns that *someone* is at "rendering 3 of 7" and
 * nothing whatsoever about what is being translated.
 */
app.get('/api/translate-progress', (req, res) => {
    const id = req.query && req.query.id;
    if (!isValidProgressId(id)) {
        return res.status(400).json({ status: 'error', message: 'A valid id is required' });
    }
    const since = Number(req.query.since);
    const snapshot = readProgress(id, Number.isFinite(since) ? since : 0);
    // Polled, so it must never be cached — by the browser, or by anything a user
    // has put in front of this in a dev proxy.
    res.set('Cache-Control', 'no-store');
    if (!snapshot) {
        return res.json({ status: 'ok', known: false });
    }
    res.json({ status: 'ok', known: true, ...snapshot });
});

/**
 * Finish a queued animation task exactly once.
 *
 * Every exit path goes through here — success, daemon error, and timeout — so
 * the dedup entry can never be left behind. It used to be released only on the
 * sprite-mode success path: a landmarks request or any error left its promise
 * pending and its key in the map, so the next identical sentence awaited a
 * promise nothing would ever settle and the request hung until the client
 * gave up.
 *
 * On success it also writes the plan pointer, which is the only place the
 * pointer for a *newly built* animation can be written: the handler had already
 * returned by the time the daemon answered.
 */
/**
 * Tag a successful response with how it was reached, without touching the object
 * it was built from.
 *
 * Two claims travel out here, and neither may be written down anywhere.
 *
 * `gloss` is the receipt: which layer answered, which model, how long it took,
 * whether the sign order actually changed, and what the model understood the
 * sentence to mean. It exists because "the translation takes almost no time, so I
 * don't think it uses the AI at all" is not a question this API could answer before
 * — a Groq answer, a cached Groq answer and the offline rule engine all came back
 * looking identical. Now a fast reply says *why* it was fast.
 *
 * `acquiring` is the second, and it is what stops the UI calling a word permanently
 * unavailable while a worker is downloading it. Every word in `skipped` has just
 * been handed to that worker — see enqueueSkipped — so the honest report is "being
 * looked for", not "no sign for this". Derived here rather than passed in so that
 * the cache hits and the deduplicated waiters get it too, which is where it
 * matters most: those are the requests that skip both enqueue call sites' local
 * variables and still carry the skip list.
 *
 * There used to be a third, `provisional`, meaning "these are the words in the order
 * they were typed and the ASL reordering is still on its way". Nothing can produce
 * that state any more: the gloss is awaited, and a gloss that fails is a 503 rather
 * than an animation with a disclaimer on it.
 *
 * A shallow copy, because the payload it is handed is shared. Deduplicated waiters
 * resolve with that same object, and on the daemon path it is what gets serialised
 * into landmarks.json — which readCachedResponse then returns verbatim. Setting
 * either field on it would make every later cache hit for that animation repeat
 * this request's story: a model credited that in fact only ever answered once, and a
 * word reported as downloading months after it landed.
 *
 * Failures are never tagged: a request that could not answer has nothing to upgrade,
 * and its message is what the client acts on.
 */
function tagOutgoing(payload, { glossMeta }, statusCode) {
    const ok = statusCode >= 200 && statusCode < 300;
    if (!ok || !payload || typeof payload !== 'object') return payload;
    const acquiring = acquiringFrom(payload);
    if (!glossMeta && !acquiring) return payload;
    const out = { ...payload };
    if (glossMeta) out.gloss = glossMeta;
    if (acquiring) out.acquiring = acquiring;
    return out;
}

/**
 * The receipt itself, from whatever translateToGloss returned — or, when the layer
 * produced nothing, from the reason it produced nothing.
 *
 * `source` is the honest one: 'groq' is a round trip that just happened, 'cache'
 * and 'rules-cache' are that round trip being remembered, 'rules' is the offline
 * engine behind SIGNAI_GLOSS_ALLOW_RULES, and 'literal'/'phrase' are the fast paths
 * that skip the layer by design. 'unavailable' is the one case with no gloss object
 * at all — every model was tried twice and none answered — and it only ever appears
 * on a 503, which is not tagged, so in practice it is here for the logs.
 */
function glossReceipt(gloss, missReason = null) {
    if (!gloss) {
        if (!missReason) return null;
        return {
            source: missReason, model: null, provider: 'none',
            latencyMs: null, cached: false, rewritten: false, meaning: null,
            grammar: null,
        };
    }
    return {
        source: gloss.source || null,
        model: gloss.model || null,
        provider: gloss.provider || null,
        latencyMs: typeof gloss.latencyMs === 'number' ? gloss.latencyMs : null,
        cached: gloss.cached === true,
        rewritten: gloss.rewritten === true,
        // Which grammar produced what is on screen. The page has a switch with two
        // positions and re-runs the translation when it moves, so it needs the
        // answer to say which position it came from rather than assuming the
        // response it is holding is for the position now selected.
        grammar: gloss.grammar || null,
        // What the model decided the sentence was saying, in one plain sentence,
        // written before it chose the gloss. Safe in the response — the client
        // already has the sentence it typed — unlike the progress channel, which
        // carries stage names and numbers only.
        meaning: gloss.meaning ? String(gloss.meaning) : null,
    };
}

function settleTask(task, statusCode, payload) {
    if (task.settled) return;
    task.settled = true;

    if (task.timeoutId) clearTimeout(task.timeoutId);
    // Closes the progress record for every path a queued task can end on —
    // success, daemon error, timeout, and daemon crash — which is why the handler
    // above only has to do it for the exits that never reach the queue.
    if (task.progressId) {
        finishProgress(task.progressId, statusCode >= 200 && statusCode < 300);
    }
    // Release every key this task was registered under, not just the gloss one.
    // The typed-sentence key is registered before the gloss runs, so a task that
    // only cleared `sentenceKey` left the first key parked forever and every
    // later request for that exact wording awaited a settled-but-forgotten
    // promise. `dedupKeys` already contains sentenceKey; the fallback is for
    // tasks constructed by older code paths or by a test.
    const keys = Array.isArray(task.dedupKeys) && task.dedupKeys.length
        ? task.dedupKeys
        : [task.sentenceKey];
    for (const k of keys) if (k) inflightRequests.delete(k);

    const ok = statusCode >= 200 && statusCode < 300;
    if (ok) {
        rememberPlan(task.planKeys, task.sessionId, task.planMeta);
        if (task.dedupResolve) task.dedupResolve(payload);
    } else if (task.dedupReject) {
        // Rejected, not resolved: a waiting duplicate must surface the failure
        // rather than receive an error object as if it were a result.
        task.dedupReject(new Error(payload && payload.message ? payload.message : 'Animation failed'));
    }

    try {
        // Same shallow copy as in `reply`, and for the same reason: `payload` here is
        // usually the raw daemon message that has already been written to
        // landmarks.json.
        task.res.status(statusCode).json(tagOutgoing(payload, {
            glossMeta: task.glossMeta,
        }, statusCode));
    } catch (e) {
        addLog('API', `Failed to send response: ${e.message}`);
    }
}

function processAnimatorQueue() {
    if (isAnimating || animatorQueue.length === 0 || !animatorDaemon || !animatorDaemon.stdin || !animatorDaemon.stdin.writable) return;
    isAnimating = true;
    const task = animatorQueue[0]; // peek
    // The head is now genuinely in the animator, and everyone behind it has moved
    // up one. Restating the depth is what turns a static "waiting" into a countdown
    // — the difference between a pill that looks stuck and one that looks busy.
    if (task.progressId) markProgress(task.progressId, 'rendering');
    for (let i = 1; i < animatorQueue.length; i++) {
        const waiting = animatorQueue[i];
        if (waiting.progressId) markProgress(waiting.progressId, 'queued', { depth: i });
    }
    try {
        animatorDaemon.stdin.write(JSON.stringify(task.request) + '\n');
    } catch (err) {
        addLog('API', `Failed to write to animator daemon: ${err.message}`);
        isAnimating = false;
    }
}

function startAnimatorDaemon() {
    if (animatorDaemon) return;
    addLog('API', 'Starting SignAnimator Daemon...');
    try {
        animatorDaemon = spawn(PYTHON_BIN, [SIGN_ANIMATOR_SCRIPT, '--daemon'], {
            cwd: SIGN_TRANSLATOR_DIR,
            env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
        });
    } catch (err) {
        addLog('ERROR', `Failed to spawn SignAnimator Daemon: ${err.message}`);
        return;
    }

    if (animatorDaemon.stdin) {
        animatorDaemon.stdin.on('error', (err) => {
            addLog('API', `SignAnimator stdin error: ${err.message}`);
        });
    }

    let buffer = '';
    animatorDaemon.stdout.on('data', (data) => {
        buffer += data.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop(); // keep remainder

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            
            // Allow python logs to print, but intercept JSON messages
            if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
                try {
                    const msg = JSON.parse(trimmed);
                    if (msg.status === 'ready') {
                        addLog('API', `SignAnimator Daemon Ready (${msg.vocabCount || '?'} words, ${msg.readyCount || '?'} instant)`);
                        // It has just worked out for itself which words it can
                        // render, from what is on disk right now. That beats the
                        // exported snapshot, which is only as fresh as the last time
                        // anyone ran the exporter.
                        reconcileVocabularyWithDaemon().catch(() => { /* file stands */ });
                    } else if (msg.status === 'progress') {
                        // Per-word render progress, checked before both branches
                        // below so it can never be mistaken for a command reply or —
                        // far worse — for an animation result, which would shift the
                        // queue and drop a real task's response on the floor.
                        //
                        // No correlation id is needed or wanted: the daemon renders
                        // one request at a time, so this belongs to the head of the
                        // queue by construction. Only the two counts are read; a
                        // word, were the daemon ever to send one, is ignored here
                        // rather than relied on not to arrive.
                        const head = animatorQueue[0];
                        if (head && head.progressId) {
                            markProgress(head.progressId, 'rendering', {
                                index: msg.index,
                                total: msg.total,
                            });
                        }
                    } else if (msg.command) {
                        // Control-command traffic (vocab, ping, acquire) and
                        // unsolicited events from the daemon's fetch worker. Never
                        // an animation result — shifting the animation queue for
                        // these would drop a real task's response on the floor.
                        const i = daemonCommandWaiters.findIndex(w => w.command === msg.command);
                        if (i !== -1) {
                            const waiter = daemonCommandWaiters.splice(i, 1)[0];
                            waiter.fn(msg);
                        } else if (msg.command === 'acquired') {
                            onWordAcquired(msg);
                        }
                    } else if (msg.status === 'ok' || msg.status === 'error') {
                        // Response for current task
                        if (animatorQueue.length > 0) {
                            const task = animatorQueue.shift();
                            isAnimating = false;
                            // Frames exist; what is left is merging the gloss's own
                            // skip list and writing landmarks.json — a synchronous
                            // stringify of every frame in the animation, which for a
                            // long sentence is not a rounding error.
                            if (task.progressId) markProgress(task.progressId, 'finishing');

                            // Words the gloss layer could not sign at all never
                            // reached the animator, so only this side knows they
                            // were dropped. Folding them in before anything is
                            // written means the response *and* the landmarks.json
                            // / manifest.json saved below carry the whole list,
                            // so a later cache hit reports them too.
                            if (msg.status === 'ok' && task.glossSkipped) {
                                msg.skipped = mergeSkipped(msg.skipped, task.glossSkipped);
                            }
                            // Same for the per-word account the UI reads to say
                            // "these words were not signed". Applied on failures
                            // too, because that is when it matters most.
                            if (task.glossTokens) {
                                msg.word_mappings = mergeMappings(msg.word_mappings, task.glossTokens);
                            }

                            // The other half of the pairing above, and the one that
                            // was missing. `msg.skipped` is the animator's own
                            // account of words it was handed and could not sign —
                            // the fetch tier, overwhelmingly: in the vocabulary,
                            // planned, no clip on disk. It was merged, written to
                            // manifest.json and returned, and never once handed to
                            // the worker that could go and get it. So the response
                            // said `acquiring` about words nothing was acquiring.
                            //
                            // After the merges, so one call covers both lists, and
                            // only on success: an animator error means the sentence
                            // never got far enough for its skip list to mean
                            // anything about which clips are missing.
                            if (msg.status === 'ok') {
                                enqueueSkipped(msg.skipped, 'the animation');
                            }

                            if (msg.status === 'error') {
                                settleTask(task, 500, {
                                    status: 'error',
                                    message: msg.message,
                                    word_mappings: msg.word_mappings || [],
                                });
                            } else if (msg.mode === 'landmarks') {
                                try {
                                    const landmarksPath = path.join(task.request.output_frames_dir, 'landmarks.json');
                                    if (!fs.existsSync(task.request.output_frames_dir)) {
                                        fs.mkdirSync(task.request.output_frames_dir, { recursive: true });
                                    }
                                    fs.writeFileSync(landmarksPath, JSON.stringify(msg), 'utf8');
                                } catch (e) {
                                    addLog('API', 'Failed to save landmarks.json');
                                }
                                settleTask(task, 200, msg);
                            } else {
                                let manifestData = {};
                                try {
                                    const manifestPath = path.join(task.request.output_frames_dir, 'manifest.json');
                                    if (fs.existsSync(manifestPath)) {
                                        manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                                    }
                                } catch (e) {
                                    addLog('API', 'Failed to read manifest after generation');
                                }

                                // Persist the mappings alongside the manifest so a
                                // later cache hit can serve them too — they only
                                // exist in this one message otherwise. Same for the
                                // merged skip list: the animator wrote its own, which
                                // is missing the words the gloss layer dropped.
                                if ((msg.word_mappings || msg.skipped) && manifestData.totalFrames) {
                                    try {
                                        if (msg.word_mappings) manifestData.word_mappings = msg.word_mappings;
                                        if (msg.skipped) manifestData.skipped = msg.skipped;
                                        fs.writeFileSync(
                                            path.join(task.request.output_frames_dir, 'manifest.json'),
                                            JSON.stringify(manifestData),
                                            'utf8'
                                        );
                                    } catch (e) { /* non-fatal */ }
                                }

                                settleTask(task, 200, {
                                    status: 'ok',
                                    sessionId: task.sessionId,
                                    fps: msg.fps || manifestData.fps || 30,
                                    totalFrames: msg.totalFrames || manifestData.totalFrames || 0,
                                    words: msg.words || manifestData.words || [],
                                    arabic_words: msg.arabic_words || manifestData.arabic_words || [],
                                    word_boundaries: msg.word_boundaries || manifestData.word_boundaries || [],
                                    skipped: msg.skipped || manifestData.skipped || [],
                                    word_mappings: msg.word_mappings || [],
                                    frameBaseUrl: `/animations/${task.sessionId}/`,
                                    frameWidth: manifestData.frameWidth,
                                    frameHeight: manifestData.frameHeight,
                                    spriteCols: manifestData.spriteCols,
                                    spriteRows: manifestData.spriteRows,
                                    spriteUrl: fs.existsSync(path.join(task.request.output_frames_dir, 'sprite.jpg')) ? `/animations/${task.sessionId}/sprite.jpg` : undefined,
                                });
                            }

                            processAnimatorQueue(); // Do next task
                        }
                    }
                } catch(e) {
                    // Not valid JSON, just ignore
                }
            }
        }
    });

    animatorDaemon.stderr.on('data', (data) => {
        addLog('ANIMATOR_ERR', data.toString().trim());
    });

    animatorDaemon.on('close', () => {
        addLog('API', 'SignAnimator Daemon exited. Restarting...');
        animatorDaemon = null;
        isAnimating = false;

        // Fail every queued task. Leaving them in place meant a daemon crash
        // stranded their dedup entries, so the same sentence could never be
        // requested again for the lifetime of the server.
        while (animatorQueue.length > 0) {
            const task = animatorQueue.shift();
            settleTask(task, 503, {
                status: 'error',
                message: 'Animator daemon exited before the animation finished',
            });
        }
        daemonCommandWaiters.length = 0;

        setTimeout(startAnimatorDaemon, 2000);
    });
}

// ═══════════════════════════════════════════════════════
// Renderable vocabulary
//
// Loaded once from renderable-words.json, which
// sign_translator/tools/export_renderable.py generates. The previous version
// spawned a fresh Python process per request just to import SignAnimator and
// print a word list — 5-10 seconds of MediaPipe startup on every page load, for
// data that only changes when new recordings are added.
//
// Regenerate with:  python tools/export_renderable.py
// ═══════════════════════════════════════════════════════
const RENDERABLE_PATH = path.join(__dirname, 'renderable-words.json');

function loadRenderableWords() {
    try {
        const raw = fs.readFileSync(RENDERABLE_PATH, 'utf-8');
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.words)) throw new Error('malformed file');
        renderableWords = parsed;
        // The gloss layer validates every word it produces against this list, so
        // it has to be told whenever the list is (re)loaded. Its cache key
        // includes a hash of the vocabulary, so growing the list retires glosses
        // that were built when a word was still unavailable.
        setGlossVocabulary(parsed.words);
        addLog('API', `Renderable vocabulary loaded: ${parsed.counts.total} words (${parsed.counts.ready} instant)`);
    } catch (e) {
        renderableWords = null;
        addLog('ERROR', `Could not load renderable-words.json (${e.message}). ` +
            'Run: python tools/export_renderable.py');
    }
    return renderableWords;
}

loadRenderableWords();

// Discover which Groq models exist now, in the background, so the first
// translated sentence does not pay for it.
if (warmupGloss()) {
    addLog('API', 'Sentence gloss layer enabled (Groq)');
} else {
    addLog('API', 'No GROQ_API_KEY — sentences will be reordered by the offline rules');
}

/**
 * Send a control command to the daemon and wait for the reply that names it.
 *
 * Resolves null rather than rejecting when the daemon is down or slow, because
 * every caller has a file-backed fallback and none of them should turn a missing
 * daemon into a failed HTTP request.
 *
 * `payload` is merged into the message for the commands that take arguments
 * (`forget` takes a word list). It cannot overwrite `command`, so a caller
 * passing one by mistake cannot make the reply match a different waiter.
 */
function sendDaemonCommand(command, timeoutMs = 5000, payload = null) {
    return new Promise((resolve) => {
        if (!animatorDaemon || !animatorDaemon.stdin || !animatorDaemon.stdin.writable) {
            return resolve(null);
        }
        let done = false;
        const timer = setTimeout(() => {
            if (done) return;
            done = true;
            // Drop the waiter, or a late reply would be handed to the next caller
            // that happens to use the same command.
            const i = daemonCommandWaiters.findIndex(w => w.command === command);
            if (i !== -1) daemonCommandWaiters.splice(i, 1);
            resolve(null);
        }, timeoutMs);
        daemonCommandWaiters.push({
            command,
            fn: (msg) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve(msg);
            },
        });
        try {
            animatorDaemon.stdin.write(
                JSON.stringify({ ...(payload || {}), command }) + '\n');
        } catch (e) {
            if (!done) { done = true; clearTimeout(timer); resolve(null); }
        }
    });
}

/** Ask the running daemon for its live vocabulary; falls back to the file. */
function fetchDaemonVocab(timeoutMs = 5000) {
    return sendDaemonCommand('vocab', timeoutMs);
}

/**
 * Correct the exported word list against the daemon's live one.
 *
 * renderable-words.json is a snapshot taken by tools/export_renderable.py. The
 * daemon works the same list out for itself at startup from what is actually on
 * disk, so wherever the two disagree the daemon is right and the file is simply
 * old — which is how 56 words ended up advertised as "needs fetching" long after
 * their landmarks had been extracted into data/processed/landmarks.
 *
 * What that cost was the dictionary, not the animator: the animator checks the
 * landmark cache before it considers fetching anything, so those words always
 * played instantly. The UI sorted them below the ready words, badged them as
 * needing a download, and warned about a wait that was never going to happen.
 *
 * Deliberately unequal in what it will act on. Tiers are corrected for words the
 * daemon named, and words the daemon has that the file lacks are added — both
 * bounded by what the daemon can actually prove. Words the *file* has and the
 * daemon does not are reported and left alone: a daemon that came up with a
 * half-built index would otherwise quietly delete most of the vocabulary, and
 * over-advertising one word is a far smaller fault than losing a thousand.
 */
async function reconcileVocabularyWithDaemon() {
    const data = renderableWords || loadRenderableWords();
    if (!data || !Array.isArray(data.words)) return null;

    const live = await fetchDaemonVocab(8000);
    if (!live || !Array.isArray(live.words) || live.words.length === 0) {
        // No answer, or an answer with nothing in it. Either way there is nothing
        // here that the file can be corrected *from*, so leave it as it is.
        return null;
    }

    const byWord = new Map(data.words.map(w => [w.english, w]));
    const liveSet = new Set();
    const retieredWords = [];
    const addedWords = [];
    let retiered = 0;
    let added = 0;

    for (const lw of live.words) {
        const word = String(lw && lw.word || '').trim().toLowerCase();
        if (!word) continue;
        liveSet.add(word);
        const existing = byWord.get(word);
        if (!existing) {
            const entry = {
                english: word,
                tier: lw.tier || 'fetch',
                source: lw.source || 'daemon',
                arabic: [],
                gloss: word,
            };
            data.words.push(entry);
            byWord.set(word, entry);
            addedWords.push(word);
            added++;
        } else if (lw.tier && existing.tier !== lw.tier) {
            retieredWords.push(`${word}: ${existing.tier}→${lw.tier}`);
            existing.tier = lw.tier;
            if (lw.source) existing.source = lw.source;
            retiered++;
        }
    }

    const onlyInFile = data.words.filter(w => !liveSet.has(w.english)).map(w => w.english);

    if (data.counts) {
        data.counts.ready = data.words.filter(w => w.tier === 'ready').length;
        data.counts.total = data.words.length;
        data.counts.fetch = data.counts.total - data.counts.ready;
    }

    // Only membership feeds the gloss layer's vocabulary hash, so re-seeding for a
    // tier change alone would throw away the whole gloss disk cache on every boot
    // for no gain.
    if (added > 0) setGlossVocabulary(data.words);

    if (retiered || added) {
        addLog('API', `Vocabulary reconciled with the daemon: ${retiered} retiered, ` +
            `${added} added (${data.counts ? data.counts.ready : '?'} instant). ` +
            'Run python tools/export_renderable.py to make it permanent.');
    }
    if (onlyInFile.length) {
        addLog('API', `${onlyInFile.length} exported words the daemon does not have ` +
            `(kept, not renderable): ${onlyInFile.slice(0, 8).join(', ')}` +
            (onlyInFile.length > 8 ? '…' : ''));
    }
    // Kept so /api/vocab-status can say how far the file on disk has drifted from
    // what is being served, without re-reading and re-diffing 300 KB of JSON.
    lastReconcile = {
        at: new Date().toISOString(),
        retiered,
        added,
        retieredWords: retieredWords.slice(0, 100),
        addedWords: addedWords.slice(0, 100),
        onlyInFile: onlyInFile.length,
        daemonCount: liveSet.size,
    };
    return lastReconcile;
}

// ═══════════════════════════════════════════════════════
// Background clip acquisition
//
// The daemon keeps one worker thread that goes looking for clips for words it
// could not sign. Two things have to happen on this side of the pipe:
//
//   * Words the *gloss layer* dropped never reach the daemon at all — it is only
//     ever sent words that are already in the vocabulary — so nothing would ever
//     look for them unless this file asks. `enqueueAcquire` is that ask, and it
//     is deliberately fire-and-forget: a write on a pipe, no waiter, no await, so
//     a response never waits on it.
//
//   * Words the *animator* could not sign are the larger half, and were the half
//     nobody was asking for. 1771 of the 2001 words in renderable-words.json are
//     at tier `fetch`: in the vocabulary, so the gloss layer keeps them and plans
//     them, with no clip on disk. The animator reported them as skipped with
//     reason `acquiring` — which was a promise nothing kept, because the only
//     `enqueueAcquire` calls were on gloss-layer skips. A word like "on" or "me"
//     could be typed every day and never be looked for.
//
//   * When the worker lands a clip it volunteers an `acquired` event. Until the
//     gloss layer is told, it keeps rewriting that word out of every sentence as
//     unsignable, and the exported manifest keeps calling it missing.
// ═══════════════════════════════════════════════════════

/**
 * When each word was last handed over, so a retyped sentence is not a pipe write.
 *
 * The queue on the other side already dedupes (`_seen`) and cools failures
 * (`_failed`/`RETRY_AFTER`), so correctness does not need this — asking twice is
 * harmless. What it needs it for is volume: the skips now come from cache hits
 * too, and the two-stage response means one typed sentence can reach this three
 * times in a second. Deliberately shorter than the queue's own cooldown, so the
 * queue stays the authority on when to retry a word and this is only ever a
 * cheap first filter. Env-overridable so a test can prove both halves: that a
 * fast repeat is absorbed here, and that a repeat after the window does reach the
 * daemon.
 */
const ASK_AGAIN_AFTER_MS = Number(process.env.SIGNAI_ACQUIRE_REASK_MS ?? 90_000);
const lastAsked = new Map();

/**
 * @param {string[]} words
 * @param {{force?: boolean}} opts  force goes looking even for a word that counts
 *   as renderable — for a clip that exists and yields no frames.
 * @returns {string[]} the words actually sent, for the log line
 */
function enqueueAcquire(words, { force = false } = {}) {
    if (!Array.isArray(words) || words.length === 0) return [];
    if (!animatorDaemon || !animatorDaemon.stdin || !animatorDaemon.stdin.writable) return [];
    const now = Date.now();
    const clean = [];
    const seen = new Set();
    for (const word of words) {
        const w = String(word || '').trim().toLowerCase();
        if (!w || w.length > 40 || seen.has(w)) continue;
        seen.add(w);
        // Keyed by intent as well as word: a plain ask that was throttled must not
        // swallow the forced re-download that follows it, since they are different
        // requests about the same word.
        const key = force ? `force:${w}` : w;
        const at = lastAsked.get(key);
        if (at !== undefined && now - at < ASK_AGAIN_AFTER_MS) continue;
        lastAsked.set(key, now);
        clean.push(w);
    }
    if (clean.length === 0) return [];
    if (lastAsked.size > 4000) {
        for (const [k, at] of lastAsked) {
            if (now - at >= ASK_AGAIN_AFTER_MS) lastAsked.delete(k);
        }
    }
    try {
        animatorDaemon.stdin.write(JSON.stringify({
            command: 'acquire',
            words: clean,
            ...(force ? { force: true } : {}),
        }) + '\n');
    } catch (e) { /* the daemon is restarting; the words will be resubmitted next time */ }
    return clean;
}

/**
 * Hand a skip list to the background worker, splitting it by why it was skipped.
 *
 * Every caller of this has a list of words a user just asked to see signed and
 * did not get. That is the only signal in the system about which of 1771
 * unfetched words anybody actually wants, so it is the one thing that should
 * drive downloads — the user's instruction was that clicking a word starts a
 * real download, not that a list somebody else prioritised gets walked in the
 * background. Typing a sentence is the same signal.
 *
 * Two reasons need `force`, because for both of them a file for the word is
 * already on disk and every check the queue makes would conclude there is nothing
 * to do:
 *
 *   `no_valid_frames` — landmarks exist and trimmed away to nothing.
 *   `dead_clip`       — the video is here and the extractor gets nothing out of
 *                       it, recorded by extract_log so it is not re-attempted.
 *                       This one used to arrive as `acquiring`, which told the
 *                       user a download was on its way for a word that had
 *                       already been downloaded; what it actually needs is a
 *                       *different* source, which is what force asks for.
 *
 * @param {Array<{word: string, reason?: string}>} skipped
 * @param {string} where  named in the log, because "which of these paths asked"
 *   is the first question when a word is or is not being looked for.
 */
const NEEDS_ANOTHER_SOURCE = new Set(['no_valid_frames', 'dead_clip']);

/**
 * Reasons that must never be reported to the user as a download in flight.
 *
 * `dead_clip` is force-enqueued so the queue goes looking for a different source,
 * and that ask used to be enough to put the word in `acquiring` — which the page
 * reads as "coming soon" and hides from the "no sign for this" notice. For `if`
 * that was the worst of both: four source attempts had already failed, so the
 * conditional marker vanished from the sentence with nothing on screen to say so.
 * A forced re-search is a real ask and still worth making; it is not a promise,
 * so the word stays named.
 *
 * `render_budget` is never enqueued at all — the clip is on disk, there is nothing
 * to fetch — and is listed here so a stale `lastAsked` entry from an earlier plain
 * ask cannot speak for it either.
 */
const NEVER_PROMISED = new Set(['dead_clip', 'render_budget']);

function enqueueSkipped(skipped, where) {
    if (!Array.isArray(skipped) || skipped.length === 0) return;
    const plain = [];
    const again = [];
    for (const s of skipped) {
        if (!s || !s.word) continue;
        // Nothing to acquire: the clip is here and this request just ran out of
        // time for it. Asking the queue would spend a download on a word that
        // already has one.
        if (s.reason === 'render_budget') continue;
        (NEEDS_ANOTHER_SOURCE.has(s.reason) ? again : plain).push(s.word);
    }
    const asked = enqueueAcquire(plain).concat(enqueueAcquire(again, { force: true }));
    if (asked.length === 0) return;
    addLog('API', `Acquiring ${asked.length} unsigned word(s) from ${where}: ` +
        asked.slice(0, 8).join(', ') + (asked.length > 8 ? ` +${asked.length - 8} more` : ''));
}

/**
 * The queue's own rule for a token worth searching for, from acquire_queue.py.
 * Duplicated deliberately and only for the claim below: an Arabic token or
 * punctuation is refused on the other side, so promising the user it is being
 * downloaded would be false. The pipe write itself is not filtered — the Python
 * side stays the single authority on what it accepts, and counts what it refused.
 */
const SEARCHABLE_WORD = /^[a-z][a-z0-9 \-']*$/;

/**
 * Which of a response's skipped words a download is actually running for.
 *
 * Read out of `lastAsked` rather than inferred from the skip list, and that is the
 * whole point of it. Every path that can produce a skip list calls enqueueSkipped
 * before it replies, so a word that reached the worker is recorded here — and a
 * word that did not, because the daemon was restarting and the pipe was not
 * writable, is not. Trusting the skip list alone would promise a download in
 * precisely the case where nothing is downloading.
 *
 * Lives beside the record it reads rather than beside tagOutgoing, its only
 * caller, which reaches it by hoisting.
 */
function acquiringFrom(payload) {
    if (!payload || !Array.isArray(payload.skipped) || payload.skipped.length === 0) return null;
    const now = Date.now();
    const out = [];
    for (const s of payload.skipped) {
        const w = String((s && s.word) || '').trim().toLowerCase();
        if (!w || !SEARCHABLE_WORD.test(w) || out.includes(w)) continue;
        // A word whose own clip is the problem is never described as arriving,
        // however recently the queue was asked to find another source for it.
        if (s && NEVER_PROMISED.has(s.reason)) continue;
        // Either intent counts: what the user is being told is that a clip is on
        // its way, and a forced re-download is one.
        const plainAt = lastAsked.get(w);
        const forcedAt = lastAsked.get(`force:${w}`);
        const asked = Math.max(plainAt === undefined ? -1 : plainAt, forcedAt === undefined ? -1 : forcedAt);
        if (asked < 0 || now - asked >= ASK_AGAIN_AFTER_MS) continue;
        out.push(w);
    }
    return out.length ? out : null;
}

function onWordAcquired(msg) {
    const word = String(msg.word || '').trim().toLowerCase();
    if (!word) return;
    if (renderableWords && Array.isArray(renderableWords.words)) {
        const existing = renderableWords.words.find(w => w.english === word);
        if (existing) {
            existing.tier = 'ready';
            existing.source = msg.source || existing.source;
        } else {
            renderableWords.words.push({
                english: word,
                tier: 'ready',
                source: msg.source || 'acquired',
                arabic: [],
                gloss: word,
            });
            if (renderableWords.counts) renderableWords.counts.total += 1;
        }
        if (renderableWords.counts) {
            renderableWords.counts.ready = renderableWords.words
                .filter(w => w.tier === 'ready').length;
            renderableWords.counts.fetch = renderableWords.words.length -
                renderableWords.counts.ready;
        }
        // Re-seeding the vocabulary changes its hash, which retires exactly the
        // cached glosses that were built while this word was still unsignable.
        // Glosses that never mentioned it keep their entries.
        setGlossVocabulary(renderableWords.words);
    }
    addLog('API', `Acquired a clip for "${word}" from ${msg.source || 'a new source'}`);
}

// ═══════════════════════════════════════════════════════
// GET /api/available-words
// Words the animator can actually sign, with availability tier.
//   ?tier=ready  -> only words whose landmarks are already on disk
// ═══════════════════════════════════════════════════════
app.get('/api/available-words', (req, res) => {
    const data = renderableWords || loadRenderableWords();
    if (!data) {
        return res.status(503).json({
            status: 'error',
            words: [],
            message: 'Renderable vocabulary not exported yet. Run: python tools/export_renderable.py',
        });
    }

    const onlyReady = req.query.tier === 'ready';
    const words = onlyReady ? data.words.filter(w => w.tier === 'ready') : data.words;

    res.json({
        status: 'ok',
        generatedAt: data.generatedAt,
        counts: data.counts,
        // Plain string list for callers that only need names.
        words: words.map(w => w.english),
        entries: words,
    });
});

// ═══════════════════════════════════════════════════════
// GET /api/acquire-status
// What the daemon's background clip hunter is doing: how many words are waiting,
// which one it is on, what it has found lately.
// ═══════════════════════════════════════════════════════
app.get('/api/acquire-status', async (req, res) => {
    const msg = await sendDaemonCommand('acquire-status', 4000);
    if (!msg) {
        return res.status(503).json({
            status: 'error',
            message: 'Animator daemon is not answering',
        });
    }
    res.json(msg);
});

// ═══════════════════════════════════════════════════════
// Downloading one word, because somebody asked for it
//
// This is the endpoint that used not to exist, and its absence was the whole of
// "the words in dictionary that isn't downloaded yet can't be downloaded". The
// dictionary played a word by calling /api/text-to-sign, and item #4 deliberately
// took downloading out of that path — so a `fetch`-tier word could never arrive.
// The message the page then showed ("signstock did not answer") was assembled from
// the static source label in renderable-words.json, describing a request nobody
// had made.
//
// So: a POST asks the daemon's acquisition queue to go and get one word now, and a
// GET reports what it found or which hosts it asked. Two things make this
// different from the background submissions the translation path already does:
//
//   * `urgent` — the queue puts it ahead of the warm-start walk, ignores the
//     twelve-hour failure cooldown (pressing replay has to mean something) and
//     tries every source rather than the first six.
//   * `force` — the person clicked a word that did not play, so the queue's own
//     "you already have this" is known to be wrong. This is also what gets a word
//     whose only clip is a shared lesson video a clip of its own.
//
// Left open to the LAN rather than wrapped in localOnly, unlike the four operator
// tools: this is a page feature, and VITE_SIGN_API_URL pointing at a LAN address
// so the app can be demoed from a phone is a case that has to keep working. What
// it must not become is a way to make this server do unbounded network work, so
// there is a ceiling on how many words a minute can be asked for at all — the
// queue's own dedupe, cooldown and per-word budget do the rest.
// ═══════════════════════════════════════════════════════
const ACQUIRE_WINDOW_MS = 60 * 1000;
const ACQUIRE_MAX_PER_WINDOW = 40;
const acquireHits = [];

function acquireRateOk() {
    const now = Date.now();
    while (acquireHits.length && now - acquireHits[0] > ACQUIRE_WINDOW_MS) acquireHits.shift();
    if (acquireHits.length >= ACQUIRE_MAX_PER_WINDOW) return false;
    acquireHits.push(now);
    return true;
}

/**
 * The word out of a request body or query string, or null if it is not a gloss.
 *
 * Shape only, and deliberately the same validator the operator tools use: a word
 * on its way to the queue is not going near a shell, but "letters, with an inner
 * hyphen or apostrophe at most" is exactly what a gloss looks like, and the queue
 * itself refuses anything else a moment later. Two words are allowed because real
 * entries are phrases ("ice cream", "thank you"); more than four is not a word.
 */
function glossFromRequest(value) {
    const words = safeWords(typeof value === 'string' ? value : '', 4);
    return words ? words.join(' ').toLowerCase() : null;
}

/**
 * The last jobs snapshot, briefly cached.
 *
 * Every client polling this endpoint would otherwise be a round trip down the
 * daemon's stdin pipe, and the pipe is shared with translation. One snapshot
 * covers every word, so a poll for a different word is answered from the same
 * read — which is also why the daemon sends all of them.
 */
const JOBS_TTL_MS = 400;
let jobsSnapshot = { at: 0, msg: null };
// The read that is already on its way down the pipe. A snapshot only lands after
// the daemon answers, so eight polls arriving inside one round trip all missed the
// cache and all wrote to the pipe — which is the exact pressure the cache exists to
// remove, and worst on the busiest daemon. They wait on the read in flight instead.
let jobsInFlight = null;

async function acquireJobs() {
    if (jobsSnapshot.msg && Date.now() - jobsSnapshot.at < JOBS_TTL_MS) {
        return jobsSnapshot.msg;
    }
    if (jobsInFlight) return jobsInFlight;
    jobsInFlight = (async () => {
        try {
            const msg = await sendDaemonCommand('acquire-jobs', 4000);
            if (msg) jobsSnapshot = { at: Date.now(), msg };
            return msg;
        } finally {
            jobsInFlight = null;
        }
    })();
    return jobsInFlight;
}

/**
 * The tier the server currently believes a word has, for the UI's next step.
 *
 * The in-memory list, not the file, because `onWordAcquired` flips a word to
 * `ready` there the moment the daemon lands its clip — that flip is precisely the
 * signal a poller is waiting for, and re-reading the file would miss it.
 */
function tierOf(word) {
    const data = renderableWords || loadRenderableWords();
    if (!data || !Array.isArray(data.words)) return null;
    const entry = data.words.find(w => w.english === word);
    return entry ? entry.tier : null;
}

app.post('/api/acquire-word', async (req, res) => {
    const word = glossFromRequest((req.body || {}).word);
    if (!word) {
        return res.status(400).json({
            status: 'error',
            message: 'A word is required, in letters, with an inner hyphen or apostrophe at most.',
        });
    }
    if (!animatorDaemon || !animatorDaemon.stdin || !animatorDaemon.stdin.writable) {
        return res.status(503).json({
            status: 'error',
            word,
            message: 'The animation service is not running, so nothing can be downloaded yet.',
        });
    }
    if (!acquireRateOk()) {
        return res.status(429).json({
            status: 'error',
            word,
            message: 'Too many download requests at once. Try again in a minute.',
        });
    }

    const msg = await sendDaemonCommand('acquire', 6000, {
        words: [word],
        urgent: true,
        // Known-false by construction: this is only ever called for a word that
        // did not play. See the block comment above.
        force: true,
    });
    if (!msg) {
        // The daemon did not answer inside six seconds — which, far more often than
        // it means anything is wrong, means it is midway through a render. The
        // stdin loop is single-threaded, so a twenty-second animation delays the
        // reply to a command it has already read and acted on. Reporting "the
        // animation service did not answer" for that is a lie about a submission
        // that went through: `submit` is idempotent, the word is queued, and the
        // GET poll the page is about to start will find the job.
        //
        // `confirmed: false` is the honest part. If the daemon really is gone the
        // poll answers 503 a moment later and the page says so then, one poll
        // later than before and without inventing a failure for a busy server.
        addLog('API', `Download requested for "${word}" (unconfirmed — daemon busy)`);
        return res.json({
            status: 'ok',
            word,
            state: 'queued',
            confirmed: false,
            job: null,
            tier: tierOf(word),
            message: 'The animation service is busy. This word is queued.',
        });
    }
    // Not read off `queued`: the daemon correlates replies by command name, and the
    // translation path writes `acquire` too, so this reply may be the answer to a
    // submission of its own. Every reply carries every job, which is what makes it
    // usable either way — and a word missing from it is one whose own reply is
    // still in flight, not one that was refused.
    const job = (msg.jobs || {})[word] || null;
    addLog('API', `Download requested for "${word}"` +
        (job ? ` (${job.state})` : ''));
    res.json({
        status: 'ok',
        word,
        state: job ? job.state : 'queued',
        confirmed: true,
        job,
        tier: tierOf(word),
        pending: msg.pending,
        current: msg.current,
    });
});

app.get('/api/acquire-word', async (req, res) => {
    const word = glossFromRequest(req.query.word);
    if (!word) {
        return res.status(400).json({
            status: 'error',
            message: 'A word is required, in letters, with an inner hyphen or apostrophe at most.',
        });
    }
    const msg = await acquireJobs();
    if (!msg) {
        return res.status(503).json({
            status: 'error',
            word,
            message: 'The animation service is not answering.',
        });
    }
    const job = (msg.jobs || {})[word] || null;
    res.json({
        status: 'ok',
        word,
        // No job at all is not a failure: the word may have landed before this
        // queue was built, or the daemon may have restarted since. The tier is
        // what the UI acts on, and "unknown" tells it to just try playing.
        state: job ? job.state : 'unknown',
        job,
        tier: tierOf(word),
        pending: msg.pending,
        current: msg.current,
    });
});

// ═══════════════════════════════════════════════════════
// GET /api/dictionary-words
// The Arabic dictionary joined against the renderable vocabulary, so the UI can
// tell "this sign plays instantly" from "this word has no clip at all" instead
// of listing 2000 entries of which a fraction work.
//   ?renderable=1  -> drop entries with no clip
// ═══════════════════════════════════════════════════════
app.get('/api/dictionary-words', (req, res) => {
    const dictPath = path.join(__dirname, 'dictionary.json');
    if (!fs.existsSync(dictPath)) {
        return res.json({ status: 'error', words: [] });
    }

    let entries;
    try {
        entries = JSON.parse(fs.readFileSync(dictPath, 'utf-8'));
    } catch (e) {
        return res.json({ status: 'error', words: [] });
    }

    const data = renderableWords || loadRenderableWords();
    const tierByWord = new Map();
    if (data) {
        for (const w of data.words) tierByWord.set(w.english, w);
    }

    const joined = entries.map(e => {
        const key = (e.english || '').trim().toLowerCase();
        const hit = tierByWord.get(key);
        return {
            ...e,
            // "ready" plays instantly, "fetch" downloads on first play,
            // "unavailable" has no clip anywhere.
            tier: hit ? hit.tier : 'unavailable',
            source: hit ? hit.source : null,
        };
    });

    // Words that can be signed but have no dictionary row (mostly WLASL-only
    // vocabulary). Without these the dictionary hides signs that do work.
    const seen = new Set(joined.map(e => (e.english || '').trim().toLowerCase()));
    const extras = data
        ? data.words
            .filter(w => !seen.has(w.english))
            .map(w => ({
                word: w.arabic[0] || w.gloss,
                english: w.gloss,
                category: 'Vocabulary',
                tier: w.tier,
                source: w.source,
            }))
        : [];

    let words = joined.concat(extras);
    if (req.query.renderable === '1') {
        words = words.filter(w => w.tier !== 'unavailable');
    }

    const counts = words.reduce((acc, w) => {
        acc[w.tier] = (acc[w.tier] || 0) + 1;
        return acc;
    }, {});

    res.json({ status: 'ok', counts, total: words.length, words });
});

// ═══════════════════════════════════════════════════════
// GET /api/vocab-status
// Compare the exported word list against the live daemon's, so a stale
// renderable-words.json is visible instead of silently wrong.
//
// Two kinds of drift, and the second is the one that cost real time: a word can be
// missing from one side entirely, or it can be present on both while the file
// claims it still needs fetching and the clip has in fact been on disk for weeks.
// The daemon corrects the second kind in memory at startup, so what is served is
// already right — `stale` here means the file itself has not caught up.
// ═══════════════════════════════════════════════════════
app.get('/api/vocab-status', async (req, res) => {
    const data = renderableWords || loadRenderableWords();
    const live = await fetchDaemonVocab();

    if (!live || !Array.isArray(live.words)) {
        return res.json({
            status: 'ok',
            daemon: 'unavailable',
            file: data ? data.counts : null,
            stale: null,
            message: 'Daemon did not answer; reporting the exported file only.',
        });
    }

    const fileSet = new Set((data ? data.words : []).map(w => w.english));
    const liveSet = new Set(live.words.map(w => w.word));
    const missingFromFile = [...liveSet].filter(w => !fileSet.has(w));
    const missingFromDaemon = [...fileSet].filter(w => !liveSet.has(w));
    const corrected = lastReconcile || { retiered: 0, added: 0, retieredWords: [] };
    const fileIsStale = missingFromFile.length > 0 || missingFromDaemon.length > 0 ||
        corrected.retiered > 0 || corrected.added > 0;

    res.json({
        status: 'ok',
        daemon: 'ok',
        file: data ? data.counts : null,
        daemonCount: live.count,
        stale: fileIsStale,
        missingFromFile: missingFromFile.slice(0, 50),
        missingFromDaemon: missingFromDaemon.slice(0, 50),
        // What the daemon corrected on the way up. A non-zero `retiered` is the
        // "downloaded but still treated as not downloaded" case: those words were
        // being offered as needing a fetch when their clips were already cached.
        corrected: {
            at: corrected.at || null,
            retiered: corrected.retiered,
            added: corrected.added,
            examples: (corrected.retieredWords || []).slice(0, 12),
        },
        hint: fileIsStale ? 'Run: python tools/export_renderable.py' : undefined,
    });
});

// ═══════════════════════════════════════════════════════
// Graceful Shutdown
// ═══════════════════════════════════════════════════════
app.get('/api/health', (req, res) => {
    res.json({ ok: true, uptime: process.uptime() });
});

// Turns a dead daemon's stderr into something the person looking at the page can
// act on. A missing dependency is by far the most common reason the recognizer
// never comes up on a fresh install, and the traceback buries the one line that
// matters at the bottom.
function engineFailureMessage(stderr, exitCode) {
    const missing = /ModuleNotFoundError: No module named '([^']+)'/.exec(stderr);
    if (missing) {
        return `The recognition engine could not start: Python is missing the "${missing[1]}" `
            + `package. Install the sign engine's dependencies — `
            + `pip install -r sign_translator/requirements.txt — and try again.`;
    }
    const lastLine = stderr.trim().split(/\r?\n/).filter(Boolean).pop();
    return `The recognition engine exited with code ${exitCode}`
        + (lastLine ? `: ${lastLine}` : '. Its output is in the api-server log.');
}

// ═══════════════════════════════════════════════════════
// POST /api/start-ws-server
// Spawns the Python ws_server.py WebSocket bridge.
// ═══════════════════════════════════════════════════════
app.post('/api/start-ws-server', (req, res) => {
    if (wsServerProcess && wsServerStatus === 'running') {
        return res.json({ status: 'already_running', message: 'WS server already running.' });
    }

    if (!fs.existsSync(WS_SERVER_SCRIPT)) {
        return res.status(500).json({ status: 'error', message: `ws_server.py not found at: ${WS_SERVER_SCRIPT}` });
    }

    if (PYTHON_BIN !== 'python' && !fs.existsSync(PYTHON_BIN)) {
        return res.status(500).json({ status: 'error', message: `Python venv not found: ${PYTHON_BIN}` });
    }

    try {
        wsServerProcess = spawn(PYTHON_BIN, [WS_SERVER_SCRIPT, '--port', '8002'], {
            cwd: SIGN_TRANSLATOR_DIR,
            env: { ...process.env },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });

        wsServerStatus = 'running';
        addLog('WS-SERVER', `Started WS server PID: ${wsServerProcess.pid}`);

        // The answer used to be an unconditional "running" on a 1.5 s timer, so a
        // daemon that died on the way up still reported that it had started. The
        // browser then opened a socket to a port nobody was listening on and, when
        // the retries ran out, blamed the bridge on port 3001 — the one process
        // that was demonstrably fine. Keep the tail of stderr and let whichever
        // comes first, the timer or the child's exit, answer.
        let stderrTail = '';
        let settled = false;
        let readyTimer = null;
        const reply = (body, code = 200) => {
            if (settled) return;
            settled = true;
            if (readyTimer) clearTimeout(readyTimer);
            res.status(code).json(body);
        };

        wsServerProcess.stdout.on('data', (d) => addLog('WS-STDOUT', d));
        wsServerProcess.stderr.on('data', (d) => {
            addLog('WS-STDERR', d);
            stderrTail = (stderrTail + d.toString()).slice(-2000);
        });
        wsServerProcess.on('close', (code) => {
            addLog('WS-SERVER', `WS server exited with code ${code}`);
            wsServerStatus = 'stopped';
            wsServerProcess = null;
            reply({ status: 'error', message: engineFailureMessage(stderrTail, code) }, 500);
        });
        wsServerProcess.on('error', (err) => {
            addLog('WS-ERROR', err.message);
            wsServerStatus = 'error';
            wsServerProcess = null;
            reply({ status: 'error', message: `Could not run Python at ${PYTHON_BIN}: ${err.message}` }, 500);
        });

        // Give Python a moment to start listening
        readyTimer = setTimeout(() => {
            reply({ status: 'running', message: 'WebSocket server started on ws://localhost:8002', pid: wsServerProcess?.pid });
        }, 1500);

    } catch (err) {
        return res.status(500).json({ status: 'error', message: err.message });
    }
});

// ═══════════════════════════════════════════════════════
// POST /api/stop-ws-server
// Stops the Python WebSocket server.
// ═══════════════════════════════════════════════════════
app.post('/api/stop-ws-server', (req, res) => {
    if (!wsServerProcess) {
        return res.json({ status: 'stopped', message: 'WS server not running.' });
    }
    try {
        if (process.platform === 'win32') {
            // execSync is imported at the top. This used to call
            // `require('child_process')` here, which is not defined in an ES
            // module, so stopping the WS server threw a ReferenceError and
            // answered 500 every time on the one platform it was written for.
            execSync(`taskkill /pid ${wsServerProcess.pid} /T /F`);
        } else {
            wsServerProcess.kill('SIGKILL');
        }
        wsServerStatus = 'stopped';
        wsServerProcess = null;
        return res.json({ status: 'stopped', message: 'WS server stopped.' });
    } catch (err) {
        return res.status(500).json({ status: 'error', message: err.message });
    }
});

// ═══════════════════════════════════════════════════════
// GET /api/ws-status
// Check if the WS server is running.
// ═══════════════════════════════════════════════════════
app.get('/api/ws-status', (req, res) => {
    res.json({ status: wsServerStatus, pid: wsServerProcess?.pid || null });
});

// ═══════════════════════════════════════════════════════
// Admin AI Training & Dataset Management Endpoints
//
// All four are local-only. None of them is translation: they open a camera window,
// delete rendered frames, run the animator CLI and start the sfix recorder — three
// of them as a process on this machine's own desktop — and the server listens on
// every interface, so until now anyone who could reach port 3001 could do all four.
// Two of them also pasted `req.body.word` into a cmd.exe command line, which made
// that "anyone who could reach port 3001 could run commands here". localGuard.js
// holds both halves of the answer, and says why the check reads the socket address
// rather than req.ip.
// ═══════════════════════════════════════════════════════

// Logged where the operator will see it, because the request this turns away most
// often is their own admin page pointed at the wrong host.
const refusedFrom = endpoint => address =>
    addLog('SERVER', `Refused ${endpoint} from ${address} — operator tools answer this machine only`);

// 1. Collect Custom Data
app.post('/api/collect-data', localOnly((req, res) => {
    const COLLECT_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'sign_to_arabic', 'data_collector.py');
    // `start` returns as soon as the window exists, so "launched" can never mean
    // "it worked" — but it can at least stop meaning "a window opened and printed
    // that the script is missing", which is all the operator used to be told.
    if (!fs.existsSync(COLLECT_SCRIPT)) {
        return res.status(500).json({
            status: 'error',
            message: 'data_collector.py is not where the server expects it.',
        });
    }
    const cmd = `"${PYTHON_BIN}" "${COLLECT_SCRIPT}"`;

    try {
        exec(`start "SignAI" cmd.exe /k "${cmd}"`, { cwd: SIGN_TRANSLATOR_DIR });
        addLog('SERVER', `Collect Custom Data launched: ${cmd}`);
        return res.json({ status: 'ok', message: 'Data Collector launched in a new terminal window.' });
    } catch (err) {
        addLog('ERROR', `Data Collector failed: ${err.message}`);
        return res.status(500).json({ status: 'error', message: err.message });
    }
}, refusedFrom('/api/collect-data')));

// 2. Clear Word Cache
//
// In process, for two reasons. It used to shell out to `node clear-cache.js
// "${req.body.word}"`, which put an unauthenticated request body on a command
// line — a word containing a quote was arbitrary command execution. And a
// subprocess can only clear what is on disk: the caches that actually decide
// what the user sees next live in *this* process's memory, so a clear that could
// not reach them left the server answering from a map it had just been told to
// forget.
//
// The same argument applies one process further along, which is what the
// `forget` command is for. The animator daemon is long-lived and keeps a word's
// finished clip in memory; deleting files while it runs used to leave it serving
// the clip it had already post-processed, which is exactly why "clear the cache,
// then record an sfix, then apply it" changed nothing on screen. The reply is
// not awaited for correctness — the daemon's own signature check catches a
// changed source on its own — so a daemon that is down or slow cannot fail this.
app.post('/api/clear-cache', localOnly(guard(async (req, res) => {
    const { word, all } = req.body;

    if (all === true) {
        const { animations, pointers } = clearAll();
        // The gloss cache is keyed on the sentence, not the animation, so it
        // survives — but the vocabulary version has to be re-applied or entries
        // resolved against an older vocabulary stay trusted.
        const daemon = await sendDaemonCommand('forget', 4000, { words: [] });
        addLog('SERVER', `Cache wiped: ${animations} animations, ${pointers} pointers`
            + `${daemon ? `, ${daemon.dropped} word clips` : ''}`);
        return res.json({
            status: 'ok',
            message: `Deleted ${animations} cached animation(s) and ${pointers} pointer(s). `
                + (daemon ? `Dropped ${daemon.dropped} per-word clip(s). ` : '')
                + 'Extracted landmarks were kept.',
        });
    }

    if (!word || typeof word !== 'string' || !word.trim()) {
        return res.status(400).json({ status: 'error', message: 'Word is required' });
    }

    try {
        const result = clearWord(stripInvisible(word).trim());
        // Every spelling, not just the one typed: the daemon keys its in-memory
        // clips on the resolved English gloss, which is not what a user typing
        // Arabic gave us.
        const daemon = await sendDaemonCommand('forget', 4000,
            { words: result.equivalents });
        const lines = describe(result);
        if (daemon && daemon.dropped > 0) {
            lines.push(`Dropped ${daemon.dropped} per-word clip(s) from the running animator.`);
        }
        addLog('SERVER', `Cache cleared for "${result.word}": `
            + `${result.animations.length} animations, ${result.landmarkDirs.length} landmark dirs`);
        return res.json({ status: 'ok', message: lines.join('\n'), detail: result });
    } catch (err) {
        addLog('ERROR', `Clear Cache failed: ${err.message}`);
        return res.status(500).json({ status: 'error', message: err.message });
    }
}), refusedFrom('/api/clear-cache')));

// 3. Animator V2 Utilities
//
// `action` was interpolated straight after `--` with nothing checked at all, which
// made it the worse of the two injection points: `{"action": "x & anything"}` ran
// anything. An allow-list rather than an escape, because the set of useful values
// is seven long and known — ANIMATOR_ACTIONS records which flags are left out and
// why.
app.post('/api/animator-utility', localOnly((req, res) => {
    const { action, word } = req.body || {};
    if (!isSafeAction(action)) {
        return res.status(400).json({
            status: 'error',
            message: `Action must be one of: ${ANIMATOR_ACTIONS.join(', ')}.`,
        });
    }
    // Absent is fine — status and list-fixed take no word. Present but not a list
    // of glosses is not: the utility would run on something the operator never
    // typed, and for unsfix that difference deletes a hand-recorded clip.
    let words = [];
    if (typeof word === 'string' && word.trim() !== '') {
        words = safeWords(word) || [];
        if (words.length === 0) {
            return res.status(400).json({
                status: 'error',
                message: 'Words must be letters, with an inner hyphen or apostrophe at most.',
            });
        }
    }

    const ANIMATOR_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'arabic_to_sign', 'sign_animator_v2.py');
    if (!fs.existsSync(ANIMATOR_SCRIPT)) {
        return res.status(500).json({
            status: 'error',
            message: 'sign_animator_v2.py is not where the server expects it.',
        });
    }
    let cmd = `"${PYTHON_BIN}" "${ANIMATOR_SCRIPT}" --${assertShellSafe(action, 'action')}`;
    if (words.length) cmd += ` ${assertShellSafe(words.join(' '), 'word list')}`;

    try {
        exec(`start "SignAI" cmd.exe /k "${cmd}"`, { cwd: SIGN_TRANSLATOR_DIR });
        addLog('SERVER', `Animator Utility launched: ${cmd}`);
        return res.json({ status: 'ok', message: `Animator Utility (--${action}) launched in a new terminal window.` });
    } catch (err) {
        addLog('ERROR', `Animator Utility failed: ${err.message}`);
        return res.status(500).json({ status: 'error', message: err.message });
    }
}, refusedFrom('/api/animator-utility')));

// 4. Record SFIX
app.post('/api/sfix-record', localOnly((req, res) => {
    const { word } = req.body || {};
    // A gloss, at most three tokens, kept as the single quoted argument
    // sfix_recorder.py reads. The old handler passed `word` into a quoted position
    // in a command line, so one `"` in the body ended the quote and the rest ran.
    const words = safeWords(word, 3);
    if (!words) {
        return res.status(400).json({
            status: 'error',
            message: 'A word is required, in letters, with an inner hyphen or apostrophe at most.',
        });
    }
    const gloss = words.join(' ');

    const SFIX_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'sign_to_arabic', 'sfix_recorder.py');
    if (!fs.existsSync(SFIX_SCRIPT)) {
        return res.status(500).json({
            status: 'error',
            message: 'sfix_recorder.py is not where the server expects it.',
        });
    }
    const cmd = `"${PYTHON_BIN}" "${SFIX_SCRIPT}" "${assertShellSafe(gloss, 'word')}"`;

    try {
        exec(`start "SignAI" cmd.exe /k "${cmd}"`, { cwd: SIGN_TRANSLATOR_DIR });
        addLog('SERVER', `SFIX Recorder launched: ${cmd}`);
        // The second sentence is the whole reason this panel confuses people:
        // recording writes sfix_data and nothing else. The animator does not look
        // there until the word is marked, so "I recorded it and nothing changed" is
        // the expected outcome of stopping here.
        return res.json({
            status: 'ok',
            message: `SFIX Recorder for "${gloss}" launched in a new terminal window. `
                + `Recording only saves the clip — run the sfix utility on "${gloss}" afterwards to use it.`,
        });
    } catch (err) {
        addLog('ERROR', `SFIX Recorder failed: ${err.message}`);
        return res.status(500).json({ status: 'error', message: err.message });
    }
}, refusedFrom('/api/sfix-record')));

startAnimatorDaemon();

// ── Start server ──
app.listen(PORT, () => {
    console.log('');
    console.log('  ╔══════════════════════════════════════════════╗');
    console.log('  ║   SignAI Velocity — API Bridge Server        ║');
    console.log(`  ║   Running on http://localhost:${PORT}            ║`);
    console.log('  ╠══════════════════════════════════════════════╣');
    console.log(`  ║   Python: ${PYTHON_BIN.length > 35 ? '...' + PYTHON_BIN.slice(-32) : PYTHON_BIN.padEnd(35)}║`);
    console.log(`  ║   Script: realtime_recognizer.py             ║`);
    console.log('  ╚══════════════════════════════════════════════╝');
    console.log('');
});

// ── Graceful shutdown ──
process.on('SIGINT', () => {
    console.log('\n  Shutting down...');
    if (translatorProcess) {
        translatorProcess.kill('SIGTERM');
    }
    process.exit(0);
});

process.on('SIGTERM', () => {
    if (translatorProcess) {
        translatorProcess.kill('SIGTERM');
    }
    process.exit(0);
});

process.on('uncaughtException', (err) => {
    console.error('[UNCAUGHT EXCEPTION]', err);
});

process.on('unhandledRejection', (reason) => {
    console.error('[UNHANDLED REJECTION]', reason);
});
