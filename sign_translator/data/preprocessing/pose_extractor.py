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
  - Seeks to the requested frame window instead of decoding the prefix
  - A hard cap on how many frames one clip may push through MediaPipe
  - A reusable Holistic graph, so the caller can hold one open for its lifetime

Two bounds were added because a single word could otherwise cost tens of seconds
inside a translation request:

  * **Seek, do not decode, to reach frame_start.** WLASL serves many glosses out
    of one long compilation, so `skinny` lives at frames 4985-5031 of an 11498
    frame file. Reading forward from frame 1 to reach it decoded 4984 frames that
    were then discarded.
  * **Cap the samples.** 18958 of 21083 WLASL instances carry `frame_end == -1`,
    meaning "to the end of the file". For a normal two second clip that is
    correct and cheap; for a word that points at an hour long lesson video it
    means running MediaPipe over the entire hour to keep the 30 rows
    `normalize_sequence` would have kept anyway. Above MAX_EXTRACT_SAMPLES the
    window is sampled evenly instead, which lands on very nearly the same rows
    for a small fraction of the work.

Neither bound changes what comes out for a clip that is already short: a window
at or under the cap is still decoded frame by frame, in order, exactly as before.

The Holistic graph also now outlives the clip. Building it costs a third of a
second to a second and a half and the animator was doing it once per candidate
clip, up to six times for one word, inside a request. start() is idempotent and
per-clip isolation moved to reset_stream(), which flushes the tracker by feeding
the new clip's own first frame a few times over — see _prime_with.

Landmarks:
    - 33 Pose landmarks (body)    → 33 × 3 = 99
    - 21 Left hand landmarks      → 21 × 3 = 63
    - 21 Right hand landmarks     → 21 × 3 = 63
    - Total per frame             → 225 features
"""

import os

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


def _env_int(name, default, minimum=1):
    """Read a positive int from the environment, falling back on nonsense."""
    try:
        value = int(str(os.environ.get(name, "")).strip())
    except (TypeError, ValueError):
        return default
    return value if value >= minimum else default


# How many frames of one clip may reach MediaPipe on the request path. Only bites
# when the requested window is longer than this; see the module docstring. 90 is
# three times SEQUENCE_LENGTH, so the even sample still gives normalize_sequence
# real neighbours to choose between rather than handing it exactly the rows it
# keeps. Off by default: callers opt in, so the offline dataset and retiming tools
# keep extracting every frame they always did.
MAX_EXTRACT_SAMPLES = _env_int("SIGNAI_MAX_EXTRACT_SAMPLES", 90)

# Frames worth skipping by seeking rather than by decoding. A seek lands on the
# preceding keyframe and decodes forward from there, so for a short hop it is the
# slower of the two and, on containers with a sloppy index, the less accurate.
SEEK_GAP_FRAMES = _env_int("SIGNAI_SEEK_GAP_FRAMES", 60)

# A file whose container reports no frame count cannot be sampled evenly, because
# there is no end to spread the samples across. It gets a bounded prefix instead.
# 360 frames is twelve seconds at 30fps, which is also acquire_queue's ceiling on
# what may count as a single sign rather than a lesson.
UNKNOWN_LENGTH_FRAME_CAP = _env_int("SIGNAI_UNKNOWN_LENGTH_FRAMES",
                                    MAX_EXTRACT_SAMPLES * 4)

# Frames fed and discarded when a clip begins on a graph that has already seen
# another clip. tools/retime_clips.py uses twelve for the same purpose, because it
# runs offline and can afford them; three is enough for a first-order smoothing
# filter shown the same frame repeatedly, and costs a fraction of a graph rebuild.
PRIME_FRAMES = _env_int("SIGNAI_PRIME_FRAMES", 3)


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

        # Lifetime counters. `_frames_seen` is what tells reset_stream whether the
        # graph carries smoothing state from an earlier clip that has to be
        # flushed; a graph that has never processed a frame needs no priming.
        self._frames_seen = 0
        self._needs_priming = False

    def start(self):
        """
        Initialize MediaPipe Holistic, or keep the one already running.

        Idempotent on purpose. Building the graph costs somewhere between a third
        of a second and a second and a half, and the animator used to do it once
        per candidate clip — up to six times for one stubborn word — inside a
        translation request. A long-lived caller now calls start() once and stop()
        at shutdown; per-clip isolation is reset_stream()'s job instead.
        """
        if self.holistic is not None:
            return self.holistic

        self.holistic = self.mp_holistic.Holistic(
            static_image_mode=False,
            model_complexity=self.model_complexity,
            min_detection_confidence=self.min_detection,
            min_tracking_confidence=self.min_tracking,
            smooth_landmarks=True,
        )
        self._frames_seen = 0
        self._needs_priming = False
        logger.info(f"MediaPipe started (mode={self.mode}, "
                     f"complexity={self.model_complexity})")
        return self.holistic

    def stop(self):
        """Release MediaPipe resources."""
        if self.holistic:
            self.holistic.close()
            self.holistic = None
            self._frames_seen = 0
            self._needs_priming = False
            logger.info("MediaPipe stopped")

    def reset_stream(self):
        """
        Begin a new clip on an existing graph.

        Clears the Python-side carry-over that a freshly constructed extractor
        used to get for free: the frame-skip phase, the last landmark row that
        skipped frames duplicate, and the cached results the drawing helpers read.

        MediaPipe's own temporal smoothing cannot be cleared through any public
        API, so instead the next clip's first frame is fed PRIME_FRAMES times and
        those answers thrown away (see _prime_with). That re-seeds the smoothing
        filter and the tracker on the new clip's own opening pose rather than
        leaving them aimed at wherever the previous word's hands finished — a few
        frames of work against a whole graph rebuild.
        """
        self._frame_counter = 0
        self._last_landmarks = np.zeros(FEATURE_DIM)
        self._last_results = None
        self._needs_priming = self.holistic is not None and self._frames_seen > 0

    def _prime_with(self, frame):
        """Flush smoothing state by showing the graph this clip's first frame."""
        if self.holistic is None:
            return
        processed = self._preprocess_frame(frame)
        rgb_frame = cv2.cvtColor(processed, cv2.COLOR_BGR2RGB)
        rgb_frame.flags.writeable = False
        for _ in range(max(1, PRIME_FRAMES)):
            try:
                self.holistic.process(rgb_frame)
            except Exception as e:  # a bad first frame must not sink the clip
                logger.debug(f"priming frame rejected: {type(e).__name__}: {e}")
                break
            self._frames_seen += 1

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

        self._frames_seen += 1
        self._last_results = results

        # Extract and flatten landmarks
        landmarks = self._results_to_array(results)
        self._last_landmarks = landmarks

        return landmarks

    def _rewind(self, cap, video_path=None):
        """Put the capture back at frame 0, reopening the file if it takes that."""
        try:
            if cap.set(cv2.CAP_PROP_POS_FRAMES, 0.0):
                pos = cap.get(cv2.CAP_PROP_POS_FRAMES)
                if pos is not None and int(pos) == 0:
                    return True
        except (TypeError, ValueError, cv2.error):
            pass
        try:
            return bool(video_path) and cap.open(str(video_path))
        except cv2.error:
            return False

    def _seek(self, cap, need, video_path=None):
        """
        Jump so that `need` frames have been consumed. Returns where it landed, or
        None if the position became unknown and could not be recovered.

        The reported position is treated as the truth and any shortfall is left for
        the caller to close by grabbing — that is what makes a keyframe-aligned
        undershoot harmless. An overshoot cannot be walked back, so the file is
        rewound and read forward instead.
        """
        try:
            moved = cap.set(cv2.CAP_PROP_POS_FRAMES, float(need))
        except (TypeError, ValueError, cv2.error):
            moved = False
        if moved:
            pos = cap.get(cv2.CAP_PROP_POS_FRAMES)
            try:
                pos = int(pos)
            except (TypeError, ValueError):
                pos = -1
            if 0 <= pos <= need:
                return pos
        return 0 if self._rewind(cap, video_path) else None

    def _advance_to(self, cap, consumed, target, video_path=None):
        """
        Position the capture so the next read() returns 1-based frame `target`.

        Returns the new consumed count, or None when the frame is unreachable.
        Skips by seeking when the gap is large enough to be worth it and by
        grabbing — decode without the colour convert and the copy — when it is not.
        """
        need = target - 1
        if need == consumed:
            return consumed
        if need < consumed:
            return None                 # callers only ever move forwards

        if (need - consumed) >= SEEK_GAP_FRAMES:
            landed = self._seek(cap, need, video_path)
            if landed is None:
                return None
            consumed = landed

        while consumed < need:
            if not cap.grab():
                return None
            consumed += 1
        return consumed

    def extract_video_landmarks(self, video_path, frame_start=1, frame_end=-1,
                                max_samples=None):
        """
        Extract landmarks from specified frames in a video file.

        The window convention is the one the rest of the project is pinned to:
        1-based, both ends inclusive, and frame_end == -1 meaning "to the end of
        the file".

        Args:
            max_samples: ceiling on frames pushed through MediaPipe. None or 0
                means no ceiling, which is what the offline dataset and retiming
                tools want; the animator passes MAX_EXTRACT_SAMPLES because it is
                inside a request.

        Returns:
            numpy array of shape (T, 225) or None
        """

        video_path = str(video_path)
        cap = cv2.VideoCapture(video_path)

        if not cap.isOpened():
            logger.warning(f"Cannot open video: {video_path}")
            return None

        try:
            max_samples = max(0, int(max_samples or 0))
        except (TypeError, ValueError):
            max_samples = 0

        try:
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        except (TypeError, ValueError):
            total = 0
        total = max(0, total)

        start = max(1, int(frame_start or 1))
        end = -1 if frame_end in (None, -1) else int(frame_end)
        if end == -1 and max_samples and total > 0:
            # An open window is only unbounded on paper. Knowing where the file
            # stops is what makes the sample cap applicable at all, and 18958 of
            # WLASL's 21083 instances are open at this end. Only consulted when a
            # cap was asked for: a container that under-reports its frame count
            # would otherwise silently truncate an uncapped read.
            end = total
        if end != -1 and end < start:
            cap.release()
            logger.warning(f"Empty frame window [{start}:{end}] in {video_path}")
            return None

        # Above the cap, take an even sample of the window instead of all of it.
        # normalize_sequence keeps 30 rows by the same even rule, so the rows that
        # survive to the caller land within a frame or two of where they used to.
        wanted = None
        if end != -1 and max_samples and (end - start + 1) > max_samples:
            span = end - start + 1
            wanted = sorted({int(round(i)) for i in
                             np.linspace(start, end, max_samples)})
            logger.info(f"{Path(video_path).name} [{start}:{end}]: sampling "
                        f"{len(wanted)} of {span} frames")

        # Striding is itself a subsample, so the frame-skip duplication — which
        # exists to cheapen a dense read — would only blank two rows in three of a
        # sample that is already deliberately sparse.
        saved_skip = self.frame_skip
        if wanted is not None:
            self.frame_skip = 0

        self.reset_stream()

        all_landmarks = []
        frame_count = 0
        consumed = 0            # frames taken off the capture; next read is +1
        prefix_cap = UNKNOWN_LENGTH_FRAME_CAP if max_samples else 0

        try:
            targets = iter(wanted) if wanted is not None else None
            next_target = next(targets, None) if targets is not None else start

            while next_target is not None:
                if end != -1 and next_target > end:
                    break

                landed = self._advance_to(cap, consumed, next_target, video_path)
                if landed is None:
                    break
                consumed = landed

                ret, frame = cap.read()
                if not ret:
                    break
                consumed = next_target

                if self._needs_priming:
                    self._prime_with(frame)
                    self._needs_priming = False

                all_landmarks.append(self.extract_frame_landmarks(frame))
                frame_count += 1
                if frame_count % 10 == 0:
                    # stderr, because stdout is the daemon's NDJSON channel.
                    print(".", end="", flush=True, file=sys.stderr)

                if targets is not None:
                    next_target = next(targets, None)
                    continue

                next_target = consumed + 1
                if end == -1 and prefix_cap and frame_count >= prefix_cap:
                    # No frame count to sample against and the file turned out to
                    # be long. A bounded prefix beats an unbounded read inside a
                    # request; the clip is refetchable either way.
                    logger.info(f"{Path(video_path).name}: stopped at the "
                                f"{prefix_cap} frame cap, length unknown")
                    break
        finally:
            cap.release()
            self.frame_skip = saved_skip

        if frame_count >= 10:
            print(file=sys.stderr)      # new line after the dots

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

    def process_video(self, video_path, frame_start=1, frame_end=-1,
                      max_samples=None):
        """
        Full pipeline: video → landmarks → normalized (30, 225).
        """
        raw_landmarks = self.extract_video_landmarks(
            video_path, frame_start, frame_end, max_samples=max_samples)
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