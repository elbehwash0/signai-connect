"""
Real-time sign language recognition from webcam.
Enhanced with:

Bigger 1280x720 UI with professional layout
Smarter prediction smoothing (reduces word confusion)
Movement-based trigger (only predicts when signing)
Confidence-weighted voting
Multi-window ensemble
Visual confidence bars
Sign history panel
Arabic text rendering
Usage:
python sign_to_arabic/realtime_recognizer.py

Controls:
SPACE = Add current word to sentence
C = Clear sentence
B = Backspace (remove last word)
P = Preserve sentence to memory and clear current sentence
+/- = Adjust confidence threshold
M = Toggle movement detection
S = Speak sentence (TTS)
F = Toggle fullscreen
Q = Quit
"""

import cv2
import numpy as np
import torch
import time
from pathlib import Path
from collections import deque, Counter

import sys
sys.path.append(str(Path(__file__).parent.parent))

from config.settings import (
    SEQUENCE_LENGTH,
    FEATURE_DIM,
    MODEL_DIR,
    VOCABULARY_FILE,
    CAMERA_INDEX,
    HAND_EMPHASIS,
    HAND_FEATURE_START,
)

from data.preprocessing.pose_extractor import PoseExtractor
from models.gesture_recognizer import GestureRecognizer
from utils.helpers import (
    setup_logger,
    get_device,
    load_vocabulary,
    english_to_arabic,
    put_arabic_text,
)

logger = setup_logger("RealtimeRecognizer")

# ============================================================
# UI CONFIGURATION
# ============================================================
# Window size
WINDOW_WIDTH = 1280
WINDOW_HEIGHT = 720

# Camera feed area (left side)
CAMERA_X = 20
CAMERA_Y = 20
CAMERA_W = 800
CAMERA_H = 500

# Colors (BGR)
COLOR_BG_DARK = (25, 25, 30)
COLOR_BG_PANEL = (35, 35, 45)
COLOR_BG_HEADER = (45, 45, 60)
COLOR_TEXT_WHITE = (255, 255, 255)
COLOR_TEXT_GRAY = (160, 160, 160)
COLOR_TEXT_DIM = (100, 100, 100)
COLOR_ACCENT_GREEN = (0, 230, 118)
COLOR_ACCENT_CYAN = (230, 216, 0)
COLOR_ACCENT_YELLOW = (0, 215, 255)
COLOR_ACCENT_RED = (80, 80, 255)
COLOR_ACCENT_ORANGE = (0, 165, 255)
COLOR_ACCENT_BLUE = (255, 180, 50)
COLOR_BORDER = (80, 80, 90)
COLOR_BAR_BG = (50, 50, 60)


# ============================================================
# SMART PREDICTOR (reduces confusion)
# ============================================================
class SmartPredictor:
    """
    Advanced prediction smoother that reduces word confusion.

    Techniques:
    1. Confidence-weighted voting (not just majority vote)
    2. Movement-based trigger (only predict during active signing)
    3. Multi-window ensemble (average predictions from shifted windows)
    4. Stability check (word must be stable for N frames)
    5. Per-word confidence tracking
    6. Cooldown after confirmed prediction
    """

    def __init__(self, confidence_threshold=0.15):
        self.confidence_threshold = confidence_threshold

        # Prediction history with confidence weights
        self.history = deque(maxlen=20)

        # Stability tracking
        self.stable_word = ""
        self.stable_count = 0
        self.stability_required = 4  # consecutive same predictions to confirm

        # Movement detection
        self.prev_landmarks = None
        self.movement_history = deque(maxlen=15)
        self.movement_threshold = 0.003
        self.is_signing = False
        self.movement_enabled = True

        # Cooldown after confirmed prediction
        self.last_confirmed_time = 0
        self.prediction_cooldown = 0.4  # seconds

        # Minimum accumulated score required to confirm a word.
        self.score_required = 0.8

        # Per-word confidence accumulator
        self.word_scores = {}
        self.score_decay = 0.85  # Decay old scores

        # Output
        self.confirmed_word = ""
        self.confirmed_arabic = ""
        self.confirmed_confidence = 0.0
        self.raw_word = ""
        self.raw_confidence = 0.0

    def detect_movement(self, landmarks):
        """Detect if the user is actively signing (hands moving)."""

        hand_data = landmarks[99:]  # hands portion

        if self.prev_landmarks is not None:
            prev_hands = self.prev_landmarks[99:]
            # Calculate movement magnitude
            movement = np.mean(np.abs(hand_data - prev_hands))
            self.movement_history.append(movement)
        else:
            self.movement_history.append(0.0)

        self.prev_landmarks = landmarks.copy()

        if len(self.movement_history) >= 3:
            avg_movement = np.mean(list(self.movement_history)[-5:])
            self.is_signing = avg_movement > self.movement_threshold
        else:
            self.is_signing = True

        return self.is_signing

    def update(self, word, confidence, top_predictions):
        """
        Process a new prediction and return smoothed result.

        Args:
            word: predicted word string
            confidence: float 0-1
            top_predictions: list of (word, arabic, prob)

        Returns:
            (confirmed_word, confirmed_confidence, is_new_confirmation)
        """

        self.raw_word = word
        self.raw_confidence = confidence

        # Skip if movement detection says we're not signing (e.g., dropped hands).
        # However, if the prediction confidence is very high, the user might just 
        # be holding a static sign still. In that case, we MUST let it process!
        if self.movement_enabled and not self.is_signing and confidence < self.confidence_threshold:
            # Hand is still / dropped AND low confidence: hard-reset so transition 
            # poses can't confirm and the last word can't be re-committed.
            self.word_scores.clear()
            self.stable_word = ""
            self.stable_count = 0
            self.confirmed_word = ""
            self.confirmed_confidence = 0.0
            return self.confirmed_word, self.confirmed_confidence, False

        # Skip if in cooldown
        if time.time() - self.last_confirmed_time < self.prediction_cooldown:
            return self.confirmed_word, self.confirmed_confidence, False

        # Skip low confidence
        if confidence < self.confidence_threshold:
            return self.confirmed_word, self.confirmed_confidence, False

        # Add to history with confidence weight
        self.history.append((word, confidence, time.time()))

        # ---- Confidence-Weighted Voting ----
        # Decay old scores
        for w in self.word_scores:
            self.word_scores[w] *= self.score_decay

        # Add new weighted score
        if word not in self.word_scores:
            self.word_scores[word] = 0.0
        self.word_scores[word] += confidence

        # Also add top-2 predictions with lower weight (reduces noise)
        for pred_word, _, pred_prob in top_predictions[:3]:
            if pred_prob > 0.1:
                if pred_word not in self.word_scores:
                    self.word_scores[pred_word] = 0.0
                self.word_scores[pred_word] += pred_prob * 0.3

        # ---- Tie-Breaker: "I" vs "Good" ----
        if "i" in self.word_scores and "good" in self.word_scores:
            if self.word_scores["good"] > self.word_scores["i"]:
                # If they are competing but 'good' is not far away, 'i' wins
                if (self.word_scores["good"] - self.word_scores["i"]) < 0.5:
                    self.word_scores["i"] = self.word_scores["good"] + 0.1

        # Find best word by accumulated score
        if self.word_scores:
            best_word = max(self.word_scores, key=self.word_scores.get)
            best_score = self.word_scores[best_word]
        else:
            return self.confirmed_word, self.confirmed_confidence, False

        # ---- Stability Check ----
        if best_word == self.stable_word:
            self.stable_count += 1
        else:
            self.stable_word = best_word
            self.stable_count = 1

        # ---- Confirmation ----
        is_new = False

        if self.stable_count >= self.stability_required and best_score > self.score_required:
            if best_word != self.confirmed_word:
                is_new = True
                self.last_confirmed_time = time.time()

            self.confirmed_word = best_word
            self.confirmed_confidence = min(confidence, 0.99)

        return self.confirmed_word, self.confirmed_confidence, is_new

    def get_word_scores(self):
        """Get current accumulated word scores (for visualization)."""
        if not self.word_scores:
            return []

        sorted_words = sorted(self.word_scores.items(), key=lambda x: x[1], reverse=True)
        # Normalize to 0-1 range
        max_score = sorted_words[0][1] if sorted_words else 1
        if max_score <= 0:
            max_score = 1

        return [(w, s / max_score) for w, s in sorted_words[:8]]

    def reset(self):
        """Reset all prediction state."""
        self.history.clear()
        self.word_scores.clear()
        self.stable_word = ""
        self.stable_count = 0
        self.confirmed_word = ""
        self.confirmed_arabic = ""
        self.confirmed_confidence = 0.0


# ============================================================
# UI DRAWING HELPERS
# ============================================================
def draw_rounded_rect(frame, x, y, w, h, color, radius=10, thickness=-1):
    """Draw a rounded rectangle (approximation using regular rect + circles)."""
    cv2.rectangle(frame, (x + radius, y), (x + w - radius, y + h), color, thickness)
    cv2.rectangle(frame, (x, y + radius), (x + w, y + h - radius), color, thickness)
    cv2.circle(frame, (x + radius, y + radius), radius, color, thickness)
    cv2.circle(frame, (x + w - radius, y + radius), radius, color, thickness)
    cv2.circle(frame, (x + radius, y + h - radius), radius, color, thickness)
    cv2.circle(frame, (x + w - radius, y + h - radius), radius, color, thickness)


def draw_confidence_bar(frame, x, y, width, height, value, color, bg_color=COLOR_BAR_BG):
    """Draw a horizontal confidence bar."""
    cv2.rectangle(frame, (x, y), (x + width, y + height), bg_color, -1)
    bar_w = int(width * min(value, 1.0))
    if bar_w > 0:
        cv2.rectangle(frame, (x, y), (x + bar_w, y + height), color, -1)
    cv2.rectangle(frame, (x, y), (x + width, y + height), COLOR_BORDER, 1)


def draw_panel(frame, x, y, w, h, title="", color=COLOR_BG_PANEL):
    """Draw a panel with optional title."""
    cv2.rectangle(frame, (x, y), (x + w, y + h), color, -1)
    cv2.rectangle(frame, (x, y), (x + w, y + h), COLOR_BORDER, 1)
    if title:
        cv2.rectangle(frame, (x, y), (x + w, y + 28), COLOR_BG_HEADER, -1)
        cv2.putText(frame, title, (x + 10, y + 20),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, COLOR_TEXT_WHITE, 1)


# ============================================================
# MAIN RECOGNIZER CLASS
# ============================================================
class RealtimeRecognizer:
    """Real-time sign language recognizer with enhanced UI and smart prediction."""

    def __init__(self, confidence_threshold=0.45):
        self.device = get_device()

        self.extractor = PoseExtractor()
        self.model = None
        self.idx_to_word = None
        self.vocab = None

        self.frame_buffer = deque(maxlen=SEQUENCE_LENGTH)

        # Smart predictor
        self.predictor = SmartPredictor(confidence_threshold)

        # Sentence builder
        self.sentence_words = []
        self.sentence_arabic = []
        self.saved_sentences = []
        self.saved_sentences_arabic = []
        self.last_added_word = ""
        self.last_added_time = 0
        self.word_cooldown = 1.5

        # Sign history (recent confirmed signs)
        self.sign_history = deque(maxlen=10)

        # UI state
        self.show_landmarks = True
        self.fullscreen = False
        self.flash_timer = 0
        self.flash_color = (0, 255, 0)
        self.flash_text = ""
        self.status_message = ""
        self.status_time = 0
        self.status_color = COLOR_TEXT_WHITE

        # TTS engine (lazy load)
        self.tts = None

        # Grammar / NLP layer (toggle with 'G'). When off, sentences fall back
        # to the original raw word-join behavior. Runs only on the built
        # sentence (not per frame), so it adds zero recognition latency.
        self.grammar_enabled = True
        from sign_to_arabic.grammar_engine import compose as _grammar_compose
        self._grammar_compose = _grammar_compose

        # Auto-add (toggle with 'A'). When ON, confirmed words are appended to
        # the sentence automatically -- no SPACE needed. To keep it HONEST
        # (only real, intentional signs), auto-add fires ONLY on a genuine new
        # confirmation AND requires a stricter confidence than mere detection.
        # A held sign is added once; the word must change/release before the
        # same word can be auto-added again.
        # Auto-add is OFF by default for reliability. Manual SPACE is the safe
        # default; press A only when you explicitly want hands-free adding.
        self.auto_add_enabled = False
        self.auto_add_min_confidence = 0.45  # stricter gate for committing words
        self._auto_add_armed = True          # release latch (prevents repeats)
        self._auto_add_suppress_until = 0.0  # brief hold after a clear
        self._auto_add_last_time = 0.0       # when the last auto-add happened
        self.auto_add_debounce = 1.2         # min seconds between auto-adds
        self._auto_add_release_count = 0     # consecutive empty-confirm frames
        self.auto_add_release_frames = 6     # empty frames needed to re-arm

    def load_model(self):
        """Load the trained model and vocabulary."""

        model_path = MODEL_DIR / "best_model.pth"
        if not model_path.exists():
            logger.error(f"Model not found: {model_path}")
            return False

        self.model, checkpoint = GestureRecognizer.load_model(model_path, self.device)
        idx_to_word_str = checkpoint.get("idx_to_word", {})
        self.idx_to_word = {int(k): v for k, v in idx_to_word_str.items()}

        num_classes = len(self.idx_to_word)
        val_acc = checkpoint.get("val_acc", 0)
        logger.info(f"Model loaded: {num_classes} classes, val_acc: {val_acc:.2%}")

        if VOCABULARY_FILE.exists():
            self.vocab = load_vocabulary(VOCABULARY_FILE)
            logger.info(f"Vocabulary loaded: {self.vocab['total_words']} words")

        return True

    def start(self):
        self.extractor.start()

    def stop(self):
        self.extractor.stop()

    def get_arabic(self, word):
        """Get Arabic translation for a word."""
        if self.vocab:
            return english_to_arabic(word, self.vocab) or ""
        return ""

    def process_frame(self, frame):
        """Extract landmarks and draw on frame."""
        if self.show_landmarks:
            annotated, landmarks = self.extractor.draw_landmarks(frame)
        else:
            landmarks = self.extractor.extract_frame_landmarks(frame)
            annotated = frame.copy()

        self.frame_buffer.append(landmarks)

        # Update movement detection
        self.predictor.detect_movement(landmarks)

        return annotated, landmarks

    def predict(self):
        """Run prediction with smart smoothing."""

        if len(self.frame_buffer) < SEQUENCE_LENGTH:
            return "", "", 0.0, []

        sequence = np.array(list(self.frame_buffer))

        # Check if hands are present at all
        hand_data = sequence[:, HAND_FEATURE_START:]
        if np.mean(np.abs(hand_data)) < 0.001:
            return "", "", 0.0, []

        # Apply hand emphasis (must match training!)
        sequence_emphasized = sequence.copy()
        sequence_emphasized[..., HAND_FEATURE_START:] *= HAND_EMPHASIS

        x = torch.tensor(sequence_emphasized, dtype=torch.float32).unsqueeze(0).to(self.device)

        # Get raw prediction
        pred_idx, confidence, probs = self.model.predict(x)
        word = self.idx_to_word.get(pred_idx, "???")
        arabic = self.get_arabic(word)

        # Get top-K
        top_k = self.model.get_top_k(x, k=5)
        top_predictions = []
        for idx, prob in top_k:
            w = self.idx_to_word.get(idx, "???")
            ar = self.get_arabic(w)
            top_predictions.append((w, ar, prob))

        # Feed to smart predictor
        confirmed, conf_confidence, is_new = self.predictor.update(
            word, confidence, top_predictions
        )

        if is_new and confirmed:
            ar = self.get_arabic(confirmed)
            self.predictor.confirmed_arabic = ar
            self.sign_history.appendleft({
                "word": confirmed,
                "arabic": ar,
                "confidence": conf_confidence,
                "time": time.time(),
            })
            self.set_status(f"Detected: {confirmed} ({ar})", (0, 230, 118))

        if confirmed:
            # ---- Fluent Transition Tracking ----
            # Re-arm automatically if the user seamlessly transitions to a NEW sign
            # without dropping their hands (which would otherwise require empty frames).
            prev_conf = getattr(self, '_prev_confirmed', '')
            if confirmed != prev_conf:
                self._auto_add_armed = True
            self._prev_confirmed = confirmed

            # ---- Honest auto-add ----
            # A confirmation can fire on several consecutive frames while a sign
            # is held. To stay reliable we add a word at most once per "sign
            # event" using a strict state machine.
            now = time.time()
            same_as_last = bool(self.sentence_words) and self.sentence_words[-1] == confirmed
            if self.auto_add_enabled and self._auto_add_armed \
                    and now >= self._auto_add_suppress_until \
                    and (now - self._auto_add_last_time) >= self.auto_add_debounce \
                    and not same_as_last \
                    and conf_confidence >= self.auto_add_min_confidence:
                
                self.add_to_sentence()
                # Disarm regardless of whether it was added or rejected by grammar
                # so we don't spam the UI on every single frame for rejected words.
                self._auto_add_armed = False
                self._auto_add_last_time = now

        # ---- Release tracking (re-arm only after a real release) ----
        # The hand-drop hard-reset in SmartPredictor.update sets confirmed to "".
        # We require a few consecutive empty frames before re-arming, so brief
        # confidence dips mid-sign do NOT count as a release.
        if not confirmed:
            self._auto_add_release_count += 1
            if self._auto_add_release_count >= self.auto_add_release_frames:
                self._auto_add_armed = True
        else:
            self._auto_add_release_count = 0

        return word, arabic, confidence, top_predictions



    def add_to_sentence(self):
        """Add current confirmed word to sentence."""
        w = self.predictor.confirmed_word
        arabic = self.predictor.confirmed_arabic
        now = time.time()

        if not w:
            self.set_status("No word detected yet!", COLOR_ACCENT_RED)
            return False

        if w == self.last_added_word and (now - self.last_added_time) < self.word_cooldown:
            remaining = self.word_cooldown - (now - self.last_added_time)
            self.set_status(f"Cooldown: {remaining:.1f}s (same word)", COLOR_ACCENT_YELLOW)
            return False

        self.sentence_words.append(w)
        self.sentence_arabic.append(arabic if arabic else w)
        
        # If the grammar engine completely rejects this word (e.g. greeting mid-conversation),
        # get_sentence_english() will return an empty string. We should pop the word so it
        # doesn't get permanently stuck in the Recent Signs UI blocking other words.
        en_sentence = self.get_sentence_english().strip()
        if self.grammar_enabled and not en_sentence:
            self.sentence_words.pop()
            self.sentence_arabic.pop()
            self.set_status(f"Grammar rejected: {w}", COLOR_ACCENT_ORANGE)
            return False
        self.last_added_word = w
        self.last_added_time = now

        self.trigger_flash(f"+ {w} ({arabic})", COLOR_ACCENT_GREEN)
        logger.info(f"Added: {w} -> {arabic}")
        return True

    def suppress_predictions(self, duration=0.5):
        """Temporarily pause predictor and auto-add after a UI action to prevent accidental lingering signs."""
        # Save the current confirmed word so it isn't treated as a "new" word when the model wakes up!
        cw = self.predictor.confirmed_word
        ca = self.predictor.confirmed_arabic
        self.predictor.reset()
        self.predictor.confirmed_word = cw
        self.predictor.confirmed_arabic = ca
        self.predictor.last_confirmed_time = time.time() + duration
        self._auto_add_suppress_until = time.time() + duration
        self._auto_add_armed = False
        self._auto_add_release_count = 0
        self.last_added_word = cw

    def remove_last_word(self):
        """Remove last word from sentence."""
        if self.sentence_words:
            removed = self.sentence_words.pop()
            self.sentence_arabic.pop()
            self.set_status(f"Removed: {removed}", COLOR_ACCENT_ORANGE)
            self.suppress_predictions(0.5)
            return True
        return False

    def get_sentence_english(self):
        if self.grammar_enabled and self.sentence_words:
            return self._grammar_compose(
                self.sentence_words,
                self.vocab,
                previous_sentences=self.saved_sentences,
            )[0]
        return " ".join(self.sentence_words)

    def get_sentence_arabic(self):
        if self.grammar_enabled and self.sentence_words:
            return self._grammar_compose(
                self.sentence_words,
                self.vocab,
                previous_sentences=self.saved_sentences,
            )[1]
        return " ".join(self.sentence_arabic)

    def preserve_sentence(self):
        """Save the current sentence to memory, then clear only the builder."""
        en = self.get_sentence_english()
        ar = self.get_sentence_arabic()

        if not en:
            self.set_status("No sentence to preserve!", COLOR_ACCENT_RED)
            return False

        self.saved_sentences.append(en)
        self.saved_sentences_arabic.append(ar)
        self.sentence_words = []
        self.sentence_arabic = []
        self.suppress_predictions(0.5)
        self.set_status(f"Preserved sentence #{len(self.saved_sentences)}", COLOR_ACCENT_GREEN)
        return True

    def clear_sentence(self):
        self.sentence_words = []
        self.sentence_arabic = []
        self.suppress_predictions(0.5)
        self._prev_confirmed = ""
        self.set_status("Sentence cleared", COLOR_ACCENT_YELLOW)

    def speak_sentence(self):
        """Speak the Arabic sentence using TTS."""
        sentence = self.get_sentence_arabic()
        if not sentence:
            self.set_status("Nothing to speak!", COLOR_ACCENT_RED)
            return

        try:
            if self.tts is None:
                from sign_to_arabic.tts_engine import TTSEngine
                self.tts = TTSEngine()

            self.set_status("Speaking...", COLOR_ACCENT_BLUE)
            self.tts.speak(sentence)
        except Exception as e:
            self.set_status(f"TTS error: {e}", COLOR_ACCENT_RED)
            logger.error(f"TTS error: {e}")

    def trigger_flash(self, text, color):
        """Trigger a brief flash notification."""
        self.flash_timer = time.time()
        self.flash_text = text
        self.flash_color = color

    def set_status(self, message, color=COLOR_TEXT_WHITE):
        """Set a status message that fades after a few seconds."""
        self.status_message = message
        self.status_time = time.time()
        self.status_color = color

    # ============================================================
    # UI DRAWING
    # ============================================================

    def draw_ui(self, camera_frame, fps, top_preds):
        """Draw the complete UI layout."""

        # Create dark background canvas
        canvas = np.full((WINDOW_HEIGHT, WINDOW_WIDTH, 3), COLOR_BG_DARK, dtype=np.uint8)

        # ---- 1. Camera Feed (large, left side) ----
        self._draw_camera_panel(canvas, camera_frame)

        # ---- 2. Prediction Panel (right side, top) ----
        self._draw_prediction_panel(canvas)

        # ---- 3. Top Predictions (right side, middle) ----
        self._draw_top_predictions(canvas, top_preds)

        # ---- 4. Word Scores (right side) ----
        self._draw_word_scores(canvas)

        # ---- 5. Sentence Bar (bottom) ----
        canvas = self._draw_sentence_bar(canvas)

        # ---- 6. Status Bar (very bottom) ----
        self._draw_status_bar(canvas, fps)

        # ---- 7. Sign History (below camera) ----
        self._draw_sign_history(canvas)

        # ---- 8. Flash notification ----
        canvas = self._draw_flash(canvas)

        return canvas

    def _draw_camera_panel(self, canvas, camera_frame):
        """Draw the camera feed with border and indicators."""

        # Panel background
        draw_panel(canvas, CAMERA_X - 2, CAMERA_Y - 2,
                   CAMERA_W + 4, CAMERA_H + 4, "")

        # Resize camera frame to fit
        resized = cv2.resize(camera_frame, (CAMERA_W, CAMERA_H))
        canvas[CAMERA_Y:CAMERA_Y + CAMERA_H,
               CAMERA_X:CAMERA_X + CAMERA_W] = resized

        # Movement indicator
        if self.predictor.movement_enabled:
            if self.predictor.is_signing:
                indicator_color = COLOR_ACCENT_GREEN
                indicator_text = "SIGNING"
            else:
                indicator_color = COLOR_TEXT_DIM
                indicator_text = "IDLE"

            cv2.circle(canvas, (CAMERA_X + 15, CAMERA_Y + 15), 6, indicator_color, -1)
            cv2.putText(canvas, indicator_text,
                        (CAMERA_X + 28, CAMERA_Y + 20),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, indicator_color, 1)

        # Buffer progress bar at bottom of camera
        buffer_pct = len(self.frame_buffer) / SEQUENCE_LENGTH
        bar_y = CAMERA_Y + CAMERA_H - 6
        draw_confidence_bar(canvas, CAMERA_X, bar_y, CAMERA_W, 6,
                            buffer_pct, COLOR_ACCENT_CYAN)

        # Hands detected indicator
        if len(self.frame_buffer) > 0:
            last_landmarks = list(self.frame_buffer)[-1]
            has_hands = np.any(last_landmarks[99:] != 0)
            hand_color = COLOR_ACCENT_GREEN if has_hands else COLOR_ACCENT_RED
            hand_text = "Hands OK" if has_hands else "No Hands"
            cv2.putText(canvas, hand_text,
                        (CAMERA_X + CAMERA_W - 100, CAMERA_Y + 20),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, hand_color, 1)

    def _draw_prediction_panel(self, canvas):
        """Draw the main prediction result panel."""

        px = CAMERA_X + CAMERA_W + 15
        py = CAMERA_Y
        pw = WINDOW_WIDTH - px - 20
        ph = 160

        draw_panel(canvas, px, py, pw, ph, "CURRENT PREDICTION")

        word = self.predictor.confirmed_word
        arabic = self.predictor.confirmed_arabic
        confidence = self.predictor.confirmed_confidence

        if word:
            # Confidence determines color
            if confidence >= 0.7:
                word_color = COLOR_ACCENT_GREEN
            elif confidence >= 0.5:
                word_color = COLOR_ACCENT_YELLOW
            else:
                word_color = COLOR_ACCENT_ORANGE

            # English word (large)
            cv2.putText(canvas, word.upper(),
                        (px + 15, py + 65),
                        cv2.FONT_HERSHEY_SIMPLEX, 1.2, word_color, 3)

            # Arabic word
            if arabic:
                canvas = put_arabic_text(
                    canvas, arabic,
                    position=(px + 15, py + 80),
                    font_size=36,
                    color=word_color
                )

            # Confidence bar
            cv2.putText(canvas, f"Confidence: {confidence:.0%}",
                        (px + 15, py + 130),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, COLOR_TEXT_GRAY, 1)
            draw_confidence_bar(canvas, px + 15, py + 138, pw - 30, 12,
                                confidence, word_color)

        else:
            cv2.putText(canvas, "Show a sign...",
                        (px + 15, py + 75),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.8, COLOR_TEXT_DIM, 2)

            # Raw detection info
            raw = self.predictor.raw_word
            raw_conf = self.predictor.raw_confidence
            if raw:
                cv2.putText(canvas, f"Raw: {raw} ({raw_conf:.0%})",
                            (px + 15, py + 110),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.45, COLOR_TEXT_DIM, 1)

        return canvas

    def _draw_top_predictions(self, canvas, top_preds):
        """Draw top-K prediction panel with bars."""

        px = CAMERA_X + CAMERA_W + 15
        py = CAMERA_Y + 170
        pw = WINDOW_WIDTH - px - 20
        ph = 170

        draw_panel(canvas, px, py, pw, ph, "TOP PREDICTIONS")

        if not top_preds:
            cv2.putText(canvas, "Waiting for data...",
                        (px + 15, py + 55),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, COLOR_TEXT_DIM, 1)
            return

        for k, (w, ar, prob) in enumerate(top_preds[:5]):
            row_y = py + 38 + k * 27

            # Rank color
            if k == 0:
                color = COLOR_ACCENT_GREEN
            elif k == 1:
                color = COLOR_ACCENT_YELLOW
            else:
                color = COLOR_TEXT_GRAY

            # Word name
            label = f"{k+1}. {w}"
            if ar:
                label += f" ({ar})"
            cv2.putText(canvas, label,
                        (px + 15, row_y),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.4, color, 1)

            # Probability bar
            bar_x = px + pw - 110
            draw_confidence_bar(canvas, bar_x, row_y - 10, 80, 12, prob, color)

            # Percentage text
            cv2.putText(canvas, f"{prob:.0%}",
                        (bar_x + 85, row_y),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.35, color, 1)

    def _draw_word_scores(self, canvas):
        """Draw accumulated word scores (smart predictor state)."""

        px = CAMERA_X + CAMERA_W + 15
        py = CAMERA_Y + 350
        pw = WINDOW_WIDTH - px - 20
        ph = 145

        draw_panel(canvas, px, py, pw, ph, "WORD CONFIDENCE (Smoothed)")

        scores = self.predictor.get_word_scores()

        if not scores:
            cv2.putText(canvas, "No data yet...",
                        (px + 15, py + 55),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, COLOR_TEXT_DIM, 1)
            return

        for k, (word, score) in enumerate(scores[:4]):
            row_y = py + 48 + k * 26

            color = COLOR_ACCENT_GREEN if k == 0 else COLOR_ACCENT_CYAN

            cv2.putText(canvas, word,
                        (px + 15, row_y),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, color, 1)

            bar_x = px + 100
            bar_w = pw - 130
            draw_confidence_bar(canvas, bar_x, row_y - 10, bar_w, 12, score, color)

    def _draw_sign_history(self, canvas):
        """Draw recent sign history below camera."""

        hx = CAMERA_X
        hy = CAMERA_Y + CAMERA_H + 15
        hw = CAMERA_W
        hh = 60

        draw_panel(canvas, hx, hy, hw, hh, "RECENT SIGNS")

        if not self.sign_history:
            cv2.putText(canvas, "No signs detected yet...",
                        (hx + 15, hy + 45),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, COLOR_TEXT_DIM, 1)
            return

        x_offset = hx + 15
        for i, sign in enumerate(list(self.sign_history)[:8]):
            word = sign["word"]
            arabic = sign.get("arabic", "")

            # Time ago
            ago = time.time() - sign["time"]
            if ago < 5:
                color = COLOR_ACCENT_GREEN
            elif ago < 15:
                color = COLOR_ACCENT_YELLOW
            else:
                color = COLOR_TEXT_DIM

            label = word
            if arabic:
                label += f"({arabic})"

            text_size = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.4, 1)[0]

            # Draw pill background
            cv2.rectangle(canvas,
                          (x_offset - 3, hy + 32),
                          (x_offset + text_size[0] + 6, hy + 52),
                          COLOR_BG_HEADER, -1)
            cv2.rectangle(canvas,
                          (x_offset - 3, hy + 32),
                          (x_offset + text_size[0] + 6, hy + 52),
                          color, 1)

            cv2.putText(canvas, label,
                        (x_offset, hy + 47),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.4, color, 1)

            x_offset += text_size[0] + 15
            if x_offset > hx + hw - 80:
                break

    def _draw_sentence_bar(self, canvas):
        """Draw the sentence building area at bottom."""

        sy = WINDOW_HEIGHT - 110
        sh = 70

        # Background
        cv2.rectangle(canvas, (0, sy), (WINDOW_WIDTH, sy + sh), COLOR_BG_PANEL, -1)
        cv2.line(canvas, (0, sy), (WINDOW_WIDTH, sy), COLOR_BORDER, 1)

        # Title
        cv2.putText(canvas, "SENTENCE:",
                    (20, sy + 20),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, COLOR_ACCENT_CYAN, 1)

        # English sentence
        sentence_en = self.get_sentence_english()
        if sentence_en:
            # Truncate if too long
            max_chars = 70
            display_en = sentence_en if len(sentence_en) <= max_chars else "..." + sentence_en[-max_chars:]
            cv2.putText(canvas, f"EN: {display_en}",
                        (120, sy + 20),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.55, COLOR_TEXT_WHITE, 1)

        # Arabic sentence (rendered with PIL)
        sentence_ar = self.get_sentence_arabic()
        if sentence_ar:
            canvas = put_arabic_text(
                canvas, sentence_ar,
                position=(120, sy + 28),
                font_size=28,
                color=COLOR_ACCENT_YELLOW
            )

        # Word count
        count = len(self.sentence_words)
        if count > 0:
            cv2.putText(canvas, f"[{count} words]",
                        (WINDOW_WIDTH - 120, sy + 20),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.4, COLOR_TEXT_DIM, 1)

        return canvas

    def _draw_status_bar(self, canvas, fps):
        """Draw the bottom status bar with controls and info."""

        sy = WINDOW_HEIGHT - 38
        cv2.rectangle(canvas, (0, sy), (WINDOW_WIDTH, WINDOW_HEIGHT), COLOR_BG_HEADER, -1)

        # Controls
        controls = "SPACE=Add | A=Auto | B=Back | C=Clear | P=Preserve | S=Speak | M=Movement | G=Grammar | +/-=Threshold | Q=Quit"
        cv2.putText(canvas, controls,
                    (15, sy + 18),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.38, COLOR_TEXT_DIM, 1)

        # FPS
        cv2.putText(canvas, f"FPS: {fps:.0f}",
                    (WINDOW_WIDTH - 180, sy + 18),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.4, COLOR_TEXT_GRAY, 1)

        # Threshold
        thresh = self.predictor.confidence_threshold
        cv2.putText(canvas, f"Thr: {thresh:.0%}",
                    (WINDOW_WIDTH - 100, sy + 18),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.4, COLOR_ACCENT_YELLOW, 1)

        # Status message (fades after 3 seconds)
        if self.status_message and (time.time() - self.status_time) < 3.0:
            alpha = max(0, 1.0 - (time.time() - self.status_time) / 3.0)
            color = tuple(int(c * alpha) for c in self.status_color)
            cv2.putText(canvas, self.status_message,
                        (WINDOW_WIDTH // 2 - 100, sy + 18),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, color, 1)

    def _draw_flash(self, canvas):
        """Draw flash notification overlay."""

        if self.flash_timer and (time.time() - self.flash_timer) < 1.0:
            elapsed = time.time() - self.flash_timer
            alpha = max(0, 1.0 - elapsed)

            # Semi-transparent overlay at top
            overlay = canvas.copy()
            cv2.rectangle(overlay, (200, 5), (WINDOW_WIDTH - 200, 45), self.flash_color, -1)
            cv2.addWeighted(overlay, alpha * 0.6, canvas, 1 - alpha * 0.6, 0, canvas)

            if alpha > 0.3:
                cv2.putText(canvas, self.flash_text,
                            (220, 32),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.7, COLOR_TEXT_WHITE, 2)

        return canvas

    # ============================================================
    # MAIN LOOP
    # ============================================================

    def run(self):
        """Main recognition loop."""

        print()
        print("=" * 60)
        print("  🤟 Real-Time Sign Language → Arabic Translator")
        print("=" * 60)
        print()
        print("  Controls:")
        print("    SPACE  = Add current word to sentence")
        print("    A      = Toggle auto-add (hands-free word adding)")
        print("    B      = Backspace (remove last word)")
        print("    C      = Clear sentence")
        print("    P      = Preserve sentence to memory and clear current sentence")
        print("    S      = Speak sentence (Arabic TTS)")
        print("    M      = Toggle movement detection")
        print("    G      = Toggle grammar / NLP layer")
        print("    +/-    = Adjust confidence threshold")
        print("    L      = Toggle landmarks display")
        print("    F      = Toggle fullscreen")
        print("    Q      = Quit")
        print()

        if not self.load_model():
            print("  ❌ Failed to load model!")
            print("  Make sure you've trained: python train.py")
            return

        self.start()

        cap = cv2.VideoCapture(CAMERA_INDEX)
        if not cap.isOpened():
            logger.error("Cannot open webcam!")
            self.stop()
            return

        # Request high resolution from camera
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)

        # Create window
        window_name = "Sign Language Translator"
        cv2.namedWindow(window_name, cv2.WINDOW_NORMAL)
        cv2.resizeWindow(window_name, WINDOW_WIDTH, WINDOW_HEIGHT)

        fps_counter = deque(maxlen=30)
        prev_time = time.time()

        logger.info("Camera started! Show signs to the camera.")
        self.set_status("Ready! Show a sign to start.", COLOR_ACCENT_GREEN)

        while True:
            ret, frame = cap.read()
            if not ret:
                break

            frame = cv2.flip(frame, 1)

            # Process frame (extract landmarks)
            annotated, landmarks = self.process_frame(frame)

            # Run prediction
            word, arabic, confidence, top_preds = self.predict()

            # Calculate FPS
            current_time = time.time()
            dt = current_time - prev_time + 0.001
            fps_counter.append(1.0 / dt)
            prev_time = current_time
            fps = np.mean(fps_counter)

            # Draw complete UI
            ui_frame = self.draw_ui(annotated, fps, top_preds)

            # Show
            cv2.imshow(window_name, ui_frame)

            # Handle keyboard input. Normalize letters so controls still work
            # with Caps Lock / Shift (C, A, G, etc.). OpenCV receives keys only
            # when the camera window has focus.
            key = cv2.waitKey(1) & 0xFF
            key_char = chr(key).lower() if key not in (255, 0xFF) else ""

            if key_char == "q":
                break

            elif key == ord(" "):
                self.add_to_sentence()

            elif key_char == "b":
                self.remove_last_word()

            elif key_char == "c":
                self.clear_sentence()

            elif key_char == "p":
                self.preserve_sentence()

            elif key_char == "s":
                self.speak_sentence()

            elif key_char == "m":
                self.predictor.movement_enabled = not self.predictor.movement_enabled
                state = "ON" if self.predictor.movement_enabled else "OFF"
                self.set_status(f"Movement detection: {state}", COLOR_ACCENT_CYAN)

            elif key_char == "g":
                self.grammar_enabled = not self.grammar_enabled
                state = "ON" if self.grammar_enabled else "OFF"
                self.set_status(f"Grammar/NLP: {state}", COLOR_ACCENT_CYAN)

            elif key_char == "a":
                self.auto_add_enabled = not self.auto_add_enabled
                state = "ON" if self.auto_add_enabled else "OFF"
                # Reset auto-add state when toggling to avoid carrying stale
                # confirmations from before the toggle.
                self._auto_add_armed = False
                self._auto_add_release_count = 0
                self._auto_add_suppress_until = time.time() + 0.8
                self.set_status(f"Auto-add: {state}", COLOR_ACCENT_CYAN)

            elif key_char == "l":
                self.show_landmarks = not self.show_landmarks
                state = "ON" if self.show_landmarks else "OFF"
                self.set_status(f"Landmarks: {state}", COLOR_ACCENT_CYAN)

            elif key == ord("+") or key == ord("="):
                self.predictor.confidence_threshold = min(
                    0.95, self.predictor.confidence_threshold + 0.05
                )
                self.set_status(
                    f"Threshold: {self.predictor.confidence_threshold:.0%}",
                    COLOR_ACCENT_YELLOW
                )

            elif key == ord("-"):
                self.predictor.confidence_threshold = max(
                    0.1, self.predictor.confidence_threshold - 0.05
                )
                self.set_status(
                    f"Threshold: {self.predictor.confidence_threshold:.0%}",
                    COLOR_ACCENT_YELLOW
                )

            elif key_char == "f":
                self.fullscreen = not self.fullscreen
                if self.fullscreen:
                    cv2.setWindowProperty(window_name, cv2.WND_PROP_FULLSCREEN,
                                          cv2.WINDOW_FULLSCREEN)
                else:
                    cv2.setWindowProperty(window_name, cv2.WND_PROP_FULLSCREEN,
                                          cv2.WINDOW_NORMAL)

        # ---- Cleanup ----
        cap.release()
        cv2.destroyAllWindows()
        self.stop()

        # ---- Print final sentence ----
        print()
        print("=" * 60)
        print("  📝 Final Sentence")
        print("=" * 60)

        en = self.get_sentence_english()
        ar = self.get_sentence_arabic()

        if en:
            print(f"  English : {en}")
            print(f"  Arabic  : {ar}")
        else:
            print("  (No sentence built)")

        # Show preserved sentence memory
        if self.saved_sentences:
            print()
            print("  💾 Preserved Sentences:")
            for en_saved, ar_saved in zip(self.saved_sentences, self.saved_sentences_arabic):
                print(f"    • {en_saved} / {ar_saved}")

        # Show sign history
        if self.sign_history:
            print()
            print("  📜 Sign History:")
            for sign in self.sign_history:
                print(f"    • {sign['word']} ({sign['arabic']}) — {sign['confidence']:.0%}")

        print("=" * 60)


# ============================================================
# MAIN
# ============================================================
if __name__ == "__main__":
    recognizer = RealtimeRecognizer(confidence_threshold=0.20)
    recognizer.run()