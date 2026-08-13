"""
SignAI — WebSocket Bridge Server
=================================
Port 8002

Two WebSocket paths:
  ws://localhost:8002/ws/sign-to-text  →  receives JPEG frames, returns landmarks + predictions
  ws://localhost:8002/ws/text-to-sign  →  receives {word}, returns stored landmark frames for animation

Usage:
    python ws_server.py
"""

import asyncio
import websockets
import websockets.server
import json
import base64
import cv2
import numpy as np
import time
import logging
import socket
from pathlib import Path
from collections import deque

import sys
sys.path.append(str(Path(__file__).parent))

logging.basicConfig(
    level=logging.INFO,
    format="[%(asctime)s] %(levelname)s — %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("ws_server")

# ─── Lazy model state ──────────────────────────────────────────────────────────
_extractor   = None
_recognizer  = None
_model_loaded = False
_landmarks_db: dict = {}   # word → list of (30, 225) landmark arrays


def load_sign_to_text_model():
    """Load MediaPipe + GestureRecognizer for sign→text."""
    global _extractor, _recognizer, _model_loaded
    if _model_loaded:
        return True
    try:
        from data.preprocessing.pose_extractor import PoseExtractor
        from sign_to_arabic.realtime_recognizer import RealtimeRecognizer

        logger.info("Loading sign→text model …")
        _recognizer = RealtimeRecognizer()
        _recognizer.auto_add_enabled = True
        _extractor  = _recognizer.extractor

        ok = _recognizer.load_model()
        if not ok:
            logger.warning("No trained model — running in landmark-only mode.")

        _recognizer.start()
        _model_loaded = True
        logger.info("Sign→text model ready ✓")
        return True
    except Exception as e:
        logger.error(f"Failed to load sign→text model: {e}", exc_info=True)
        return False


def load_landmarks_db():
    """
    Load per-word landmark sequences from processed/landmarks/ or X_data.npy.
    Builds a dict: word (English) → list of numpy arrays (30, 225).
    """
    global _landmarks_db
    if _landmarks_db:
        return

    processed = Path(__file__).parent / "data" / "processed"
    label_file = processed / "label_mapping.json"
    x_file     = processed / "X_data.npy"
    y_file     = processed / "y_data.npy"

    try:
        if label_file.exists() and x_file.exists() and y_file.exists():
            with open(label_file, encoding='utf-8') as f:
                data = json.load(f)
                
            label_map = data.get("word_to_idx", data)  # Fallback to flat dict if needed

            X = np.load(str(x_file))   # (N, 30, 225)
            y = np.load(str(y_file))   # (N,)

            idx_to_word = {int(v): k for k, v in label_map.items()}

            for idx, word in idx_to_word.items():
                mask = (y == idx)
                seqs = X[mask]
                if len(seqs) > 0:
                    _landmarks_db[word.lower()] = seqs
                    _landmarks_db[word]          = seqs

            logger.info(f"Landmark DB loaded: {len(idx_to_word)} words, {len(X)} samples")
        else:
            logger.warning("No processed data found for text→sign. Directory: " + str(processed))
    except Exception as e:
        logger.error(f"Failed to load landmarks DB: {e}", exc_info=True)


# ─── Helpers ───────────────────────────────────────────────────────────────────
def decode_jpeg(b64: str):
    try:
        raw  = base64.b64decode(b64)
        arr  = np.frombuffer(raw, dtype=np.uint8)
        return cv2.imdecode(arr, cv2.IMREAD_COLOR)
    except Exception:
        return None


def landmarks_to_list(mp_lm, visibility=False):
    if mp_lm is None:
        return []
    out = []
    for lm in mp_lm.landmark:
        e = [round(lm.x, 4), round(lm.y, 4), round(lm.z, 4)]
        if visibility and hasattr(lm, "visibility"):
            e.append(round(lm.visibility, 3))
        out.append(e)
    return out


def flat_to_landmark_lists(flat: np.ndarray):
    """
    Convert a (225,) flat landmark vector → dict with pose / left_hand / right_hand
    Each as list of [x,y,z] entries (normalised 0-1).
    Pose:       indices 0..98   → 33 × 3
    Left hand:  indices 99..161 → 21 × 3
    Right hand: indices 162..224 → 21 × 3
    """
    pose_flat  = flat[:99].reshape(33, 3)
    lh_flat    = flat[99:162].reshape(21, 3)
    rh_flat    = flat[162:225].reshape(21, 3)

    def to_list(arr):
        return [[round(float(x), 4), round(float(y), 4), round(float(z), 4)]
                for x, y, z in arr]

    # Zero arrays mean "not detected" → return []
    pose  = to_list(pose_flat)  if np.any(pose_flat)  else []
    lh    = to_list(lh_flat)    if np.any(lh_flat)    else []
    rh    = to_list(rh_flat)    if np.any(rh_flat)    else []
    return {"pose": pose, "left_hand": lh, "right_hand": rh}


# ─── Sign→Text session ─────────────────────────────────────────────────────────
class SignToTextSession:
    def __init__(self):
        self.last_confirmed = ""

    def process(self, frame: np.ndarray) -> dict:
        """
        Process a single frame using the EXACT same pipeline as
        realtime_recognizer.py's main loop:
          1. process_frame()  → appends to frame_buffer, detects movement, extracts landmarks
          2. predict()        → runs model + SmartPredictor + auto-add (uses the buffer filled above)
        
        IMPORTANT: Do NOT manually call frame_buffer.append() or detect_movement()
        because process_frame() already does both internally. Calling them twice
        was the root cause of words confirming 2× too fast.
        """
        if not _model_loaded:
            return {"type": "error", "message": "Model not loaded"}
        try:
            # Step 1: process_frame handles everything — landmark extraction,
            # frame_buffer.append, and movement detection.
            _annotated, landmarks_arr = _recognizer.process_frame(frame)
            mp_results = _extractor._last_results
        except Exception as e:
            return {"type": "error", "message": str(e)}

        payload = {
            "type": "frame_result",
            "landmarks": {
                "pose":       landmarks_to_list(mp_results.pose_landmarks      if mp_results else None, visibility=True),
                "left_hand":  landmarks_to_list(mp_results.left_hand_landmarks  if mp_results else None),
                "right_hand": landmarks_to_list(mp_results.right_hand_landmarks if mp_results else None),
            },
            "isSigning": bool(getattr(_recognizer.predictor, "is_signing", False)),
            "prediction": None,
        }

        # Step 2: predict — runs model inference + SmartPredictor + auto-add.
        # This is called on EVERY frame, exactly like the local recognizer.
        # There is no "predictions_enabled" gate — the SmartPredictor's own
        # stability checks, cooldowns, and movement gating handle all filtering.
        try:
            word, arabic, confidence, top_preds = _recognizer.predict()

            confirmed  = _recognizer.predictor.confirmed_word
            is_new     = confirmed != self.last_confirmed and bool(confirmed)
            if is_new:
                self.last_confirmed = confirmed

            payload["prediction"] = {
                "word": word, "arabic": arabic,
                "confidence": round(float(confidence), 3),
                "confirmedWord": confirmed,
                "confirmedArabic": _recognizer.predictor.confirmed_arabic,
                "isNewWord": is_new,
                "topPredictions": [
                    {"word": w, "arabic": _recognizer.get_arabic(w), "prob": round(float(s), 3)}
                    for w, s in _recognizer.predictor.get_word_scores()[:5]
                ] if _recognizer.predictor.get_word_scores() else [
                    {"word": w, "arabic": a, "prob": round(float(p), 3)}
                    for w, a, p in top_preds[:5]
                ],
                "fullSentenceArabic": _recognizer.get_sentence_arabic(),
                "fullSentenceEnglish": _recognizer.get_sentence_english(),
                "autoAddEnabled": _recognizer.auto_add_enabled,
            }
        except Exception as e:
            payload["predictionError"] = str(e)

        return payload


# ─── Sign→Text WebSocket handler ───────────────────────────────────────────────
async def handle_sign_to_text(ws):
    logger.info(f"[sign→text] Client: {ws.remote_address}")
    session = SignToTextSession()

    if not _model_loaded:
        await ws.send(json.dumps({"type": "status", "message": "Loading AI model…", "loading": True}))
        ok = await asyncio.get_event_loop().run_in_executor(None, load_sign_to_text_model)
        msg = "Model ready" if ok else "No trained model — landmark-only mode"
        await ws.send(json.dumps({"type": "status", "message": msg, "loading": False, "noModel": not ok}))
    else:
        # Reset grammar state for new client so initial greetings aren't blocked
        _recognizer.clear_sentence()
        _recognizer.saved_sentences = []
        _recognizer.saved_sentences_arabic = []

    try:
        async for raw in ws:
            try:
                msg = json.loads(raw)
            except Exception:
                continue

            t = msg.get("type", "")

            if t == "delete_last_word":
                if _model_loaded:
                    _recognizer.remove_last_word()
                await ws.send(json.dumps({"type": "ack", "action": "delete_last_word"}))

            elif t == "clear_sentence":
                if _model_loaded:
                    _recognizer.clear_sentence()
                await ws.send(json.dumps({"type": "ack", "action": "clear_sentence"}))

            elif t == "suppress_predictions":
                if _model_loaded:
                    _recognizer.suppress_predictions(0.5)
                await ws.send(json.dumps({"type": "ack", "action": "suppress_predictions"}))

            elif t == "toggle_auto_add":
                if _model_loaded:
                    _recognizer.auto_add_enabled = not _recognizer.auto_add_enabled
                    _recognizer._auto_add_armed = False
                    _recognizer._auto_add_release_count = 0
                await ws.send(json.dumps({"type": "ack", "action": "toggle_auto_add"}))

            elif t == "preserve_sentence":
                if _model_loaded:
                    _recognizer.preserve_sentence()
                await ws.send(json.dumps({"type": "ack", "action": "preserve_sentence"}))
            elif t == "clear_preserved":
                if _model_loaded:
                    _recognizer.saved_sentences.clear()
                    _recognizer.saved_sentences_arabic.clear()
                await ws.send(json.dumps({"type": "ack", "action": "clear_preserved"}))
            elif t == "sync_preserved":
                if _model_loaded:
                    _recognizer.saved_sentences = msg.get("sentences_en", [])
                    _recognizer.saved_sentences_arabic = msg.get("sentences_ar", [])
                await ws.send(json.dumps({"type": "ack", "action": "sync_preserved"}))
            elif t == "delete_preserved_index":
                if _model_loaded:
                    idx = msg.get("index", -1)
                    if 0 <= idx < len(_recognizer.saved_sentences):
                        _recognizer.saved_sentences.pop(idx)
                        _recognizer.saved_sentences_arabic.pop(idx)
                await ws.send(json.dumps({"type": "ack", "action": "delete_preserved_index"}))

            elif t == "frame":
                frame = decode_jpeg(msg.get("data", ""))
                if frame is None:
                    continue
                result = await asyncio.get_event_loop().run_in_executor(None, session.process, frame)
                await ws.send(json.dumps(result))

            elif t == "ping":
                await ws.send(json.dumps({"type": "pong"}))

    except websockets.exceptions.ConnectionClosedOK:
        pass
    except websockets.exceptions.ConnectionClosedError as e:
        logger.warning(f"[sign→text] connection error: {e}")
    finally:
        logger.info(f"[sign→text] disconnected: {ws.remote_address}")


# ─── Text→Sign WebSocket handler ───────────────────────────────────────────────
async def handle_text_to_sign(ws):
    logger.info(f"[text→sign] Client: {ws.remote_address}")

    # Ensure DB is loaded
    await asyncio.get_event_loop().run_in_executor(None, load_landmarks_db)

    try:
        async for raw in ws:
            try:
                msg = json.loads(raw)
            except Exception:
                continue

            t = msg.get("type", "")

            if t == "animate_word":
                word = str(msg.get("word", "")).strip().lower()
                seqs = _landmarks_db.get(word) or _landmarks_db.get(word.upper())

                if seqs is None or len(seqs) == 0:
                    await ws.send(json.dumps({
                        "type": "word_not_found",
                        "word": word,
                        "availableWords": list(_landmarks_db.keys())[:50],
                    }))
                    continue

                # Pick first sample (most representative)
                seq = seqs[0]   # shape (30, 225)

                # Stream each frame ~33ms apart → ~30fps feel
                total = len(seq)
                await ws.send(json.dumps({"type": "animation_start", "word": word, "frames": total}))

                for i, flat in enumerate(seq):
                    lm = flat_to_landmark_lists(flat)
                    await ws.send(json.dumps({
                        "type":      "animation_frame",
                        "frameIdx":  i,
                        "total":     total,
                        "landmarks": lm,
                    }))
                    await asyncio.sleep(0.033)

                await ws.send(json.dumps({"type": "animation_end", "word": word}))

            elif t == "list_words":
                await ws.send(json.dumps({
                    "type":  "word_list",
                    "words": sorted(_landmarks_db.keys()),
                }))

            elif t == "ping":
                await ws.send(json.dumps({"type": "pong"}))

    except websockets.exceptions.ConnectionClosedOK:
        pass
    except websockets.exceptions.ConnectionClosedError as e:
        logger.warning(f"[text→sign] connection error: {e}")
    finally:
        logger.info(f"[text→sign] disconnected: {ws.remote_address}")


# ─── Route by path ─────────────────────────────────────────────────────────────
async def router(ws):
    path = ws.request.path if hasattr(ws, 'request') and ws.request else "/"
    if "/text-to-sign" in path:
        await handle_text_to_sign(ws)
    else:
        # Default: sign-to-text (also matches /ws/sign-to-text and /)
        await handle_sign_to_text(ws)


# ─── Port check helper ─────────────────────────────────────────────────────────
def is_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("0.0.0.0", port))
            return True
        except OSError:
            return False


# ─── Entry point ───────────────────────────────────────────────────────────────
async def main():
    port = 8002

    if not is_port_free(port):
        logger.warning(f"Port {port} is already in use — assuming server is already running.")
        # Keep process alive so api-server doesn't think we failed
        await asyncio.Future()
        return

    logger.info("Pre-loading sign→text model …")
    await asyncio.get_event_loop().run_in_executor(None, load_sign_to_text_model)

    logger.info("Pre-loading text→sign landmark DB …")
    await asyncio.get_event_loop().run_in_executor(None, load_landmarks_db)

    logger.info(f"WebSocket server → ws://0.0.0.0:{port}")
    logger.info("  /              or /ws/sign-to-text  →  sign recognition")
    logger.info("  /ws/text-to-sign                    →  text→sign animation")

    async with websockets.serve(router, "0.0.0.0", port, max_size=10 * 1024 * 1024):
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
