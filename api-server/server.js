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
import crypto from 'crypto';

// ── ESM __dirname polyfill ──
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3001;

// ── Middleware ──
app.use(cors({ origin: '*' }));
app.use(express.json());

// ── Resolve paths ──
const candidate1 = path.resolve(__dirname, '..');
const candidate2 = path.resolve(__dirname, '..', '..');
const PROJECT_ROOT = fs.existsSync(path.join(candidate1, 'sign_translator')) ? candidate1 : candidate2;
const SIGN_TRANSLATOR_DIR = path.join(PROJECT_ROOT, 'sign_translator');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const ANIMATIONS_DIR = path.join(PUBLIC_DIR, 'animations');
const PYTHON_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'sign_to_arabic', 'realtime_recognizer.py');
const SIGN_ANIMATOR_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'arabic_to_sign', 'sign_animator_v2.py');
const PYTHON_VENV = path.join(SIGN_TRANSLATOR_DIR, 'venv', 'Scripts', 'python.exe');

// Create animations directory if it doesn't exist
if (!fs.existsSync(ANIMATIONS_DIR)) {
    fs.mkdirSync(ANIMATIONS_DIR, { recursive: true });
}

// ── Serve static files ──
app.use(express.static(PUBLIC_DIR));
// Fallback to system python if venv doesn't exist
const PYTHON_BIN = fs.existsSync(PYTHON_VENV) ? PYTHON_VENV : 'python';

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
    });
});

// ═══════════════════════════════════════════════════════
// POST /api/text-to-sign
// Generate sign language skeleton animation frames
// ═══════════════════════════════════════════════════════
app.post('/api/text-to-sign', async (req, res) => {
    const { sentence, mode } = req.body;
    if (!sentence || typeof sentence !== 'string') {
        return res.status(400).json({ error: 'Sentence is required' });
    }

    // Keep Arabic characters, strip only invisible directional markers
    const cleaned = sentence.replace(/[\u200E\u200F\u200B\u200C\u200D\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
    const sentenceTrimmed = cleaned.trim();
    if (sentenceTrimmed.length === 0) {
        return res.status(400).json({ error: 'Sentence cannot be empty' });
    }

    function normalizeArabic(text) {
        let t = text.replace(/[\u0617-\u061A\u064B-\u0652]/g, ''); // strip diacritics
        t = t.replace(/[أإآ]/g, 'ا');
        t = t.replace(/ى/g, 'ي');
        return t;
    }

    const sentenceKey = normalizeArabic(sentenceTrimmed);
    const sessionHash = crypto.createHash('md5').update(sentenceKey).digest('hex');
    const sessionId = `anim_${sessionHash}`;
    
    // ── Request deduplication ──
    if (inflightRequests.has(sentenceKey)) {
        addLog('API', `Dedup: waiting for in-flight request for: ${sentenceTrimmed}`);
        try {
            const result = await inflightRequests.get(sentenceKey);
            return res.json(result);
        } catch (e) {
            return res.status(500).json({ status: 'error', message: 'Dedup failed' });
        }
    }
    
    const framesDir = path.join(ANIMATIONS_DIR, sessionId);

    const isLandmarksMode = mode === 'landmarks';

    // ── Check Cache ──
    if (isLandmarksMode) {
        const landmarksPath = path.join(framesDir, 'landmarks.json');
        if (fs.existsSync(landmarksPath)) {
            try {
                const landmarksData = JSON.parse(fs.readFileSync(landmarksPath, 'utf8'));
                addLog('API', `Landmarks cache hit for: ${sentenceTrimmed}`);
                return res.json(landmarksData);
            } catch (e) {
                addLog('API', `Landmarks cache read failed for ${sessionId}, regenerating...`);
            }
        }
    } else {
        const manifestPath = path.join(framesDir, 'manifest.json');
        if (fs.existsSync(manifestPath)) {
            try {
                const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                addLog('API', `Cache hit for: ${sentenceTrimmed}`);
                const result = {
                    status: 'ok',
                    sessionId: sessionId,
                    fps: manifest.fps || 30,
                    totalFrames: manifest.totalFrames || 0,
                    words: manifest.words || [],
                    arabic_words: manifest.arabic_words || [],
                    frameBaseUrl: `/animations/${sessionId}/`,
                    frameWidth: manifest.frameWidth,
                    frameHeight: manifest.frameHeight,
                    spriteCols: manifest.spriteCols,
                    spriteUrl: fs.existsSync(path.join(framesDir, 'sprite.jpg')) ? `/animations/${sessionId}/sprite.jpg` : undefined,
                };
                return res.json(result);
            } catch (e) {
                addLog('API', `Cache read failed for ${sessionId}, regenerating...`);
            }
        }
    }

    addLog('API', `Queuing frame animation for: ${sentenceTrimmed}`);

    // Set a 60-second timeout so the HTTP request doesn't hang forever
    const timeoutId = setTimeout(() => {
        const idx = animatorQueue.findIndex(t => t.sessionId === sessionId);
        if (idx !== -1) {
            const task = animatorQueue.splice(idx, 1)[0];
            if (idx === 0) isAnimating = false;
            addLog('API', `Timeout: animation for "${sentenceTrimmed}" took too long`);
            task.res.status(504).json({ status: 'error', message: 'Animation generation timed out (60s)' });
            processAnimatorQueue();
        }
    }, 60000);

    // Create dedup promise
    let dedupResolve, dedupReject;
    const dedupPromise = new Promise((resolve, reject) => {
        dedupResolve = resolve;
        dedupReject = reject;
    });
    inflightRequests.set(sentenceKey, dedupPromise);

    animatorQueue.push({
        request: { sentence: sentenceTrimmed, output_frames_dir: framesDir, mode: isLandmarksMode ? 'landmarks' : undefined },
        res,
        sessionId,
        sentenceKey,
        sentence: sentenceTrimmed,
        timeoutId,
        dedupResolve,
        dedupReject,
    });
    
    processAnimatorQueue();
});

function processAnimatorQueue() {
    if (isAnimating || animatorQueue.length === 0 || !animatorDaemon || !animatorDaemon.stdin || !animatorDaemon.stdin.writable) return;
    isAnimating = true;
    const task = animatorQueue[0]; // peek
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
                        addLog('API', 'SignAnimator Daemon Ready');
                    } else if (msg.status === 'ok' || msg.status === 'error') {
                        // Response for current task
                        if (animatorQueue.length > 0) {
                            const task = animatorQueue.shift();
                            isAnimating = false;

                            // Clear the timeout since we got a response
                            if (task.timeoutId) clearTimeout(task.timeoutId);
                            
                            if (msg.status === 'ok') {
                                if (msg.mode === 'landmarks') {
                                    try {
                                        const landmarksPath = path.join(task.request.output_frames_dir, 'landmarks.json');
                                        if (!fs.existsSync(task.request.output_frames_dir)) {
                                            fs.mkdirSync(task.request.output_frames_dir, { recursive: true });
                                        }
                                        fs.writeFileSync(landmarksPath, JSON.stringify(msg), 'utf8');
                                    } catch (e) {
                                        addLog('API', 'Failed to save landmarks.json');
                                    }
                                    task.res.json(msg); // includes word_mappings from daemon
                                } else {
                                    let manifestWords = [];
                                    let manifestArabicWords = [];
                                    let manifestData = {};
                                    try {
                                        const manifestPath = path.join(task.request.output_frames_dir, 'manifest.json');
                                        if (fs.existsSync(manifestPath)) {
                                            manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                                            manifestWords = manifestData.words || [];
                                            manifestArabicWords = manifestData.arabic_words || [];
                                        }
                                    } catch(e) {
                                        addLog('API', 'Failed to read manifest after generation');
                                    }
    
                                    const result = {
                                        status: 'ok',
                                        sessionId: task.sessionId,
                                        fps: msg.fps || 30,
                                        totalFrames: msg.totalFrames,
                                        words: manifestWords,
                                        arabic_words: manifestArabicWords,
                                        frameBaseUrl: `/animations/${task.sessionId}/`,
                                        frameWidth: manifestData.frameWidth,
                                        frameHeight: manifestData.frameHeight,
                                        spriteCols: manifestData.spriteCols,
                                        spriteUrl: fs.existsSync(path.join(task.request.output_frames_dir, 'sprite.jpg')) ? `/animations/${task.sessionId}/sprite.jpg` : undefined,
                                        word_mappings: msg.word_mappings || [],
                                    };
                                    
                                    // Resolve dedup promise
                                    if (task.dedupResolve) task.dedupResolve(result);
                                    inflightRequests.delete(task.sentenceKey);
                                    
                                    task.res.json(result);
                                }
                            } else {
                                task.res.status(500).json({ status: 'error', message: msg.message, word_mappings: msg.word_mappings || [] });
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
        setTimeout(startAnimatorDaemon, 2000);
    });
}

// ═══════════════════════════════════════════════════════
// GET /api/available-words
// Get list of available words for sign animation
// ═══════════════════════════════════════════════════════
app.get('/api/available-words', (req, res) => {
    const pyCode = `
from sign_translator.arabic_to_sign.sign_animator_v2 import SignAnimator
animator = SignAnimator()
words = set(animator.word_to_videos.keys())
words.update(animator._load_fixed_words())
print(",".join(words))
    `.trim();

    const child = spawn(PYTHON_BIN, ['-c', pyCode], {
        cwd: PROJECT_ROOT,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });

    let out = '';
    child.stdout.on('data', d => out += d.toString());

    child.on('close', code => {
        if (code === 0) {
            const words = out.trim().split(',').filter(w => w);
            res.json({ status: 'ok', words });
        } else {
            res.json({ status: 'error', words: [] });
        }
    });
});

// ═══════════════════════════════════════════════════════
// GET /api/dictionary-words
// Get list of available words for sign animation (Dictionary format)
// ═══════════════════════════════════════════════════════
app.get('/api/dictionary-words', (req, res) => {
    const dictPath = path.join(__dirname, 'dictionary.json');
    if (fs.existsSync(dictPath)) {
        try {
            const data = fs.readFileSync(dictPath, 'utf-8');
            const words = JSON.parse(data);
            res.json({ status: 'ok', words });
        } catch (e) {
            res.json({ status: 'error', words: [] });
        }
    } else {
        res.json({ status: 'error', words: [] });
    }
});

// ═══════════════════════════════════════════════════════
// Graceful Shutdown
// ═══════════════════════════════════════════════════════
app.get('/api/health', (req, res) => {
    res.json({ ok: true, uptime: process.uptime() });
});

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

        wsServerProcess.stdout.on('data', (d) => addLog('WS-STDOUT', d));
        wsServerProcess.stderr.on('data', (d) => addLog('WS-STDERR', d));
        wsServerProcess.on('close', (code) => {
            addLog('WS-SERVER', `WS server exited with code ${code}`);
            wsServerStatus = 'stopped';
            wsServerProcess = null;
        });
        wsServerProcess.on('error', (err) => {
            addLog('WS-ERROR', err.message);
            wsServerStatus = 'error';
            wsServerProcess = null;
        });

        // Give Python a moment to start listening
        setTimeout(() => {
            res.json({ status: 'running', message: 'WebSocket server started on ws://localhost:8002', pid: wsServerProcess?.pid });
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
            const { execSync } = require('child_process');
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
// ═══════════════════════════════════════════════════════

// 1. Collect Custom Data
app.post('/api/collect-data', (req, res) => {
    const COLLECT_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'sign_to_arabic', 'data_collector.py');
    const cmd = `"${PYTHON_BIN}" "${COLLECT_SCRIPT}"`;

    try {
        exec(`start "SignAI" cmd.exe /k "${cmd}"`, { cwd: SIGN_TRANSLATOR_DIR });
        addLog('SERVER', `Collect Custom Data launched: ${cmd}`);
        return res.json({ status: 'ok', message: 'Data Collector launched in a new terminal window.' });
    } catch (err) {
        addLog('ERROR', `Data Collector failed: ${err.message}`);
        return res.status(500).json({ status: 'error', message: err.message });
    }
});

// 2. Clear Word Cache
app.post('/api/clear-cache', (req, res) => {
    const { word } = req.body;
    if (!word) return res.status(400).json({ status: 'error', message: 'Word is required' });

    const CLEAR_SCRIPT = path.join(__dirname, 'clear-cache.js');
    const cmd = `node "${CLEAR_SCRIPT}" "${word}"`;

    try {
        const output = execSync(cmd, { cwd: __dirname }).toString();
        addLog('SERVER', `Cache cleared for: ${word}`);
        return res.json({ status: 'ok', message: output.split('\n').filter(l => l.includes('✅') || l.includes('⚠️')).join('\n') || 'Cache cleared successfully.' });
    } catch (err) {
        addLog('ERROR', `Clear Cache failed: ${err.message}`);
        return res.status(500).json({ status: 'error', message: err.message });
    }
});

// 3. Animator V2 Utilities
app.post('/api/animator-utility', (req, res) => {
    const { action, word } = req.body;
    if (!action) return res.status(400).json({ status: 'error', message: 'Action is required' });

    const ANIMATOR_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'arabic_to_sign', 'sign_animator_v2.py');
    let cmd = `"${PYTHON_BIN}" "${ANIMATOR_SCRIPT}" --${action}`;
    if (word && word.trim() !== '') {
        cmd += ` ${word.trim()}`;
    }

    try {
        exec(`start "SignAI" cmd.exe /k "${cmd}"`, { cwd: SIGN_TRANSLATOR_DIR });
        addLog('SERVER', `Animator Utility launched: ${cmd}`);
        return res.json({ status: 'ok', message: `Animator Utility (--${action}) launched in a new terminal window.` });
    } catch (err) {
        addLog('ERROR', `Animator Utility failed: ${err.message}`);
        return res.status(500).json({ status: 'error', message: err.message });
    }
});

// 4. Record SFIX
app.post('/api/sfix-record', (req, res) => {
    const { word } = req.body;
    if (!word) return res.status(400).json({ status: 'error', message: 'Word is required' });

    const SFIX_SCRIPT = path.join(SIGN_TRANSLATOR_DIR, 'sign_to_arabic', 'sfix_recorder.py');
    const cmd = `"${PYTHON_BIN}" "${SFIX_SCRIPT}" "${word}"`;

    try {
        exec(`start "SignAI" cmd.exe /k "${cmd}"`, { cwd: SIGN_TRANSLATOR_DIR });
        addLog('SERVER', `SFIX Recorder launched: ${cmd}`);
        return res.json({ status: 'ok', message: `SFIX Recorder for "${word}" launched in a new terminal window.` });
    } catch (err) {
        addLog('ERROR', `SFIX Recorder failed: ${err.message}`);
        return res.status(500).json({ status: 'error', message: err.message });
    }
});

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
