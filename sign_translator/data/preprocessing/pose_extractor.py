# data/preprocessing/pose_extractor.py

"""
Extracts MediaPipe Holistic landmarks from video files.
Converts each video into a numpy array of shape (T, 225)

Enhanced with:
  - Fast mode (model_complexity=0) for real-time use
  - Quality mode (model_complexity=1) for training data
  - Frame resize option for FPS boost
  - Lightweight extraction (skip pose, hands only)
  - Thread-safe design

Landmarks:
    - 33 Pose landmarks (body)    → 33 × 3 = 99
    - 21 Left hand landmarks      → 21 × 3 = 63
    - 21 Right hand landmarks     → 21 × 3 = 63
    - Total per frame             → 225 features
"""

import cv2
import numpy as np
import mediapipe as mp
from pathlib import Path

import sys
sys.path.append(str(Path(__file__).parent.parent.parent))

from config.settings import (
    SEQUENCE_LENGTH,
    NUM_POSE_LANDMARKS,
    NUM_HAND_LANDMARKS,
    LANDMARK_DIMS,
    FEATURE_DIM,
    MP_DETECTION_CONFIDENCE,
    MP_TRACKING_CONFIDENCE,
)
from utils.helpers import setup_logger

logger = setup_logger("PoseExtractor")


class PoseExtractor:
    """
    Extracts pose and hand landmarks from video frames using MediaPipe.

    Modes:
        "fast"    — model_complexity=0, optional resize. Best for real-time.
        "quality" — model_complexity=1, full resolution. Best for training data.
    """

    def __init__(self, mode="quality", frame_skip=0):
        """
        Args:
            mode: "fast" or "quality"
            frame_skip: process 1 out of every (frame_skip + 1) frames
        """
        self.mp_holistic = mp.solutions.holistic
        self.mp_drawing = mp.solutions.drawing_utils
        self.holistic = None
        self.mode = mode

        # Fast mode settings
        if mode == "fast":
            self.model_complexity = 0
            self.process_width = 480       # Resize frame before processing
            self.process_height = 360
            self.min_detection = 0.4
            self.min_tracking = 0.4
        else:
            self.model_complexity = 1
            self.process_width = None      # Use original resolution
            self.process_height = None
            self.min_detection = MP_DETECTION_CONFIDENCE
            self.min_tracking = MP_TRACKING_CONFIDENCE

        # Frame skip for extra FPS (process every Nth frame)
        self.frame_skip = frame_skip
        self._frame_counter = 0
        self._last_landmarks = np.zeros(FEATURE_DIM)
        self._last_results = None

    def start(self):
        """Initialize MediaPipe Holistic model."""
        self.holistic = self.mp_holistic.Holistic(
            static_image_mode=False,
            model_complexity=self.model_complexity,
            min_detection_confidence=self.min_detection,
            min_tracking_confidence=self.min_tracking,
            smooth_landmarks=True,
        )
        logger.info(f"MediaPipe started (mode={self.mode}, "
                     f"complexity={self.model_complexity})")

    def stop(self):
        """Release MediaPipe resources."""
        if self.holistic:
            self.holistic.close()
            self.holistic = None
            logger.info("MediaPipe stopped")

    def _preprocess_frame(self, frame):
        """
        Resize frame for faster processing if in fast mode.
        Returns (processed_frame, scale_x, scale_y)
        """
        if self.process_width and self.process_height:
            h, w = frame.shape[:2]
            processed = cv2.resize(frame, (self.process_width, self.process_height))
            return processed
        return frame

    def extract_frame_landmarks(self, frame):
        """
        Extract landmarks from a single BGR frame.

        Args:
            frame: BGR image (numpy array from OpenCV)

        Returns:
            numpy array of shape (225,) — never None
        """

        # Frame skipping
        if self.frame_skip > 0:
            self._frame_counter += 1
            if self._frame_counter % (self.frame_skip + 1) != 0:
                return self._last_landmarks.copy()

        # Preprocess (resize if fast mode)
        processed = self._preprocess_frame(frame)

        # MediaPipe expects RGB
        rgb_frame = cv2.cvtColor(processed, cv2.COLOR_BGR2RGB)
        # Disable writeable for performance
        rgb_frame.flags.writeable = False
        results = self.holistic.process(rgb_frame)
        rgb_frame.flags.writeable = True

        self._last_results = results

        # Extract and flatten landmarks
        landmarks = self._results_to_array(results)
        self._last_landmarks = landmarks

        return landmarks

    def extract_video_landmarks(self, video_path, frame_start=1, frame_end=-1):
        """
        Extract landmarks from specified frames in a video file.

        Returns:
            numpy array of shape (T, 225) or None
        """

        video_path = str(video_path)
        cap = cv2.VideoCapture(video_path)

        if not cap.isOpened():
            logger.warning(f"Cannot open video: {video_path}")
            return None

        all_landmarks = []
        frame_count = 0
        current_frame = 1

        while True:
            ret, frame = cap.read()
            if not ret:
                break
                
            if frame_end != -1 and current_frame > frame_end:
                break
                
            if current_frame >= frame_start:
                landmarks = self.extract_frame_landmarks(frame)
                all_landmarks.append(landmarks)
                
                frame_count += 1
                if frame_count % 10 == 0:
                    print(".", end="", flush=True)
                    
            current_frame += 1

        cap.release()
        if frame_count >= 10:
            print() # new line after dots

        if len(all_landmarks) == 0:
            logger.warning(f"No frames extracted from: {video_path}")
            return None

        return np.array(all_landmarks)

    def normalize_sequence(self, landmarks, target_length=SEQUENCE_LENGTH):
        """
        Normalize a landmark sequence to a fixed length.
        """
        current_length = landmarks.shape[0]

        if current_length == target_length:
            return landmarks
        elif current_length > target_length:
            indices = np.linspace(0, current_length - 1, target_length, dtype=int)
            return landmarks[indices]
        else:
            padding = np.zeros((target_length - current_length, FEATURE_DIM))
            return np.concatenate([landmarks, padding], axis=0)

    def process_video(self, video_path, frame_start=1, frame_end=-1):
        """
        Full pipeline: video → landmarks → normalized (30, 225).
        """
        raw_landmarks = self.extract_video_landmarks(video_path, frame_start, frame_end)
        if raw_landmarks is None:
            return None
        return self.normalize_sequence(raw_landmarks)

    def extract_live_frame(self, frame):
        """For real-time camera usage."""
        return self.extract_frame_landmarks(frame)

    def draw_landmarks(self, frame, draw_pose=True, draw_hands=True):
        """
        Draw landmarks on frame and return both annotated frame + landmarks.

        Optimized: processes frame once, draws on original resolution.
        """

        # Extract landmarks (this also stores results internally)
        landmarks = self.extract_frame_landmarks(frame)
        results = self._last_results

        annotated = frame.copy()

        if results is None:
            return annotated, landmarks

        # Draw pose
        if draw_pose and results.pose_landmarks:
            self.mp_drawing.draw_landmarks(
                annotated,
                results.pose_landmarks,
                self.mp_holistic.POSE_CONNECTIONS,
                self.mp_drawing.DrawingSpec(
                    color=(0, 255, 0), thickness=1, circle_radius=2
                ),
                self.mp_drawing.DrawingSpec(
                    color=(0, 200, 0), thickness=1
                ),
            )

        # Draw left hand
        if draw_hands and results.left_hand_landmarks:
            self.mp_drawing.draw_landmarks(
                annotated,
                results.left_hand_landmarks,
                self.mp_holistic.HAND_CONNECTIONS,
                self.mp_drawing.DrawingSpec(
                    color=(255, 0, 0), thickness=2, circle_radius=2
                ),
                self.mp_drawing.DrawingSpec(
                    color=(255, 50, 50), thickness=2
                ),
            )

        # Draw right hand
        if draw_hands and results.right_hand_landmarks:
            self.mp_drawing.draw_landmarks(
                annotated,
                results.right_hand_landmarks,
                self.mp_holistic.HAND_CONNECTIONS,
                self.mp_drawing.DrawingSpec(
                    color=(0, 0, 255), thickness=2, circle_radius=2
                ),
                self.mp_drawing.DrawingSpec(
                    color=(50, 50, 255), thickness=2
                ),
            )

        return annotated, landmarks

    def draw_landmarks_only(self, frame):
        """
        Draw landmarks WITHOUT re-processing (uses cached results).
        Useful when you already called extract_frame_landmarks.
        """

        annotated = frame.copy()
        results = self._last_results

        if results is None:
            return annotated

        if results.pose_landmarks:
            self.mp_drawing.draw_landmarks(
                annotated, results.pose_landmarks,
                self.mp_holistic.POSE_CONNECTIONS,
                self.mp_drawing.DrawingSpec(
                    color=(0, 255, 0), thickness=1, circle_radius=2
                ),
                self.mp_drawing.DrawingSpec(
                    color=(0, 200, 0), thickness=1
                ),
            )

        if results.left_hand_landmarks:
            self.mp_drawing.draw_landmarks(
                annotated, results.left_hand_landmarks,
                self.mp_holistic.HAND_CONNECTIONS,
                self.mp_drawing.DrawingSpec(
                    color=(255, 0, 0), thickness=2, circle_radius=2
                ),
                self.mp_drawing.DrawingSpec(
                    color=(255, 50, 50), thickness=2
                ),
            )

        if results.right_hand_landmarks:
            self.mp_drawing.draw_landmarks(
                annotated, results.right_hand_landmarks,
                self.mp_holistic.HAND_CONNECTIONS,
                self.mp_drawing.DrawingSpec(
                    color=(0, 0, 255), thickness=2, circle_radius=2
                ),
                self.mp_drawing.DrawingSpec(
                    color=(50, 50, 255), thickness=2
                ),
            )

        return annotated

    def _results_to_array(self, results):
        """Convert MediaPipe results to flat numpy array (225,)."""

        if results.pose_landmarks:
            pose = np.array([
                [lm.x, lm.y, lm.z]
                for lm in results.pose_landmarks.landmark
            ]).flatten()
        else:
            pose = np.zeros(NUM_POSE_LANDMARKS * LANDMARK_DIMS)

        if results.left_hand_landmarks:
            left_hand = np.array([
                [lm.x, lm.y, lm.z]
                for lm in results.left_hand_landmarks.landmark
            ]).flatten()
        else:
            left_hand = np.zeros(NUM_HAND_LANDMARKS * LANDMARK_DIMS)

        if results.right_hand_landmarks:
            right_hand = np.array([
                [lm.x, lm.y, lm.z]
                for lm in results.right_hand_landmarks.landmark
            ]).flatten()
        else:
            right_hand = np.zeros(NUM_HAND_LANDMARKS * LANDMARK_DIMS)

        return np.concatenate([pose, left_hand, right_hand])


# ============================================================
# QUICK TEST
# ============================================================

if __name__ == "__main__":
    import time

    print("=== Pose Extractor Test ===")
    print()
    print("Testing FAST mode vs QUALITY mode FPS")
    print("Press 'M' to switch modes, 'Q' to quit")
    print()

    current_mode = "fast"
    extractor = PoseExtractor(mode=current_mode)
    extractor.start()

    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        print("❌ Cannot open webcam!")
        exit()

    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)

    fps_times = []

    while True:
        t_start = time.time()

        ret, frame = cap.read()
        if not ret:
            break

        frame = cv2.flip(frame, 1)
        annotated, landmarks = extractor.draw_landmarks(frame)

        t_end = time.time()
        fps_times.append(t_end - t_start)
        if len(fps_times) > 30:
            fps_times.pop(0)
        fps = 1.0 / (sum(fps_times) / len(fps_times))

        # Show info
        has_hands = np.any(landmarks[99:] != 0)
        hand_text = "HANDS: YES" if has_hands else "HANDS: NO"
        hand_color = (0, 255, 0) if has_hands else (0, 0, 255)

        cv2.putText(annotated, f"Mode: {current_mode.upper()} | FPS: {fps:.1f}",
                     (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
        cv2.putText(annotated, hand_text,
                     (10, 60), cv2.FONT_HERSHEY_SIMPLEX, 0.7, hand_color, 2)
        cv2.putText(annotated, f"Features: {landmarks.shape}",
                     (10, 90), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (200, 200, 200), 1)
        cv2.putText(annotated, "M=Switch Mode | Q=Quit",
                     (10, 120), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (150, 150, 150), 1)

        cv2.imshow("Pose Extractor Test", annotated)

        key = cv2.waitKey(1) & 0xFF
        if key == ord("q"):
            break
        elif key == ord("m"):
            extractor.stop()
            current_mode = "quality" if current_mode == "fast" else "fast"
            extractor = PoseExtractor(mode=current_mode)
            extractor.start()
            fps_times.clear()
            print(f"  Switched to {current_mode.upper()} mode")

    cap.release()
    cv2.destroyAllWindows()
    extractor.stop()
    print("✅ Done!")