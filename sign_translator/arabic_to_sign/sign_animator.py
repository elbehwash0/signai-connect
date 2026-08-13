# arabic_to_sign/sign_animator.py

"""
Professional Animated Avatar for Sign Language
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Features:
  • Clean faceless mannequin avatar (stable, no face bugs)
  • Cubic Bézier smooth interpolation between frames
  • Anti-aliased rendering with proportional scaling
  • Professional UI overlay with progress indicators

Usage:
    python arabic_to_sign/sign_animator.py
"""

import cv2
import numpy as np
import json
import time
import math
from pathlib import Path

import sys
sys.path.append(str(Path(__file__).parent.parent))

from config.settings import (
    RAW_VIDEO_DIR,
    PROCESSED_DIR,
    SEQUENCE_LENGTH,
    FEATURE_DIM,
)
from data.preprocessing.pose_extractor import PoseExtractor
from utils.helpers import setup_logger

logger = setup_logger("SignAnimator")

VIDEO_EXTENSIONS = {".mp4", ".mkv", ".webm", ".avi", ".mov"}


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# SKELETON TOPOLOGY
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

POSE_CONNECTIONS = [
    (11, 12),
    (11, 13), (13, 15),
    (12, 14), (14, 16),
    (11, 23), (12, 24),
    (23, 24),
    (23, 25), (25, 27),
    (24, 26), (26, 28),
]

POSE_TORSO_FILL = [11, 12, 24, 23]

UPPER_JOINTS = {11, 12, 13, 14, 15, 16}
LOWER_JOINTS = {23, 24, 25, 26, 27, 28}
MAJOR_JOINTS = {11, 12, 23, 24}

HAND_CONNECTIONS = [
    (0, 1), (1, 2), (2, 3), (3, 4),
    (0, 5), (5, 6), (6, 7), (7, 8),
    (0, 9), (9, 10), (10, 11), (11, 12),
    (0, 13), (13, 14), (14, 15), (15, 16),
    (0, 17), (17, 18), (18, 19), (19, 20),
    (5, 9), (9, 13), (13, 17),
]

HAND_FINGER_TIPS = [4, 8, 12, 16, 20]
HAND_PALM_INDICES = [0, 1, 5, 9, 13, 17]

HAND_FINGER_GROUPS = {
    "thumb":  [0, 1, 2, 3, 4],
    "index":  [0, 5, 6, 7, 8],
    "middle": [0, 9, 10, 11, 12],
    "ring":   [0, 13, 14, 15, 16],
    "pinky":  [0, 17, 18, 19, 20],
}


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# BEZIER INTERPOLATION
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def cubic_bezier(t, p0, p1, p2, p3):
    u = 1.0 - t
    return (u**3)*p0 + 3*(u**2)*t*p1 + 3*u*(t**2)*p2 + (t**3)*p3


def ease_in_out(t):
    return t * t * (3.0 - 2.0 * t)


def bezier_interpolate_landmarks(seq_a, seq_b, num_steps=15):
    if len(seq_a) >= 2:
        p0 = seq_a[-2].astype(np.float64)
        p1 = seq_a[-1].astype(np.float64)
    else:
        p0 = seq_a[-1].astype(np.float64)
        p1 = seq_a[-1].astype(np.float64)

    if len(seq_b) >= 2:
        p2 = seq_b[0].astype(np.float64)
        p3 = seq_b[1].astype(np.float64)
    else:
        p2 = seq_b[0].astype(np.float64)
        p3 = seq_b[0].astype(np.float64)

    # Make sure source ends with hands off (use the pose but zero hands)
    # This prevents Bézier from interpolating hand coords through weird paths
    p0_clean = p0.copy()
    p1_clean = p1.copy()

    src_left  = np.mean(np.abs(p1[99:162]))  > 0.001
    src_right = np.mean(np.abs(p1[162:225])) > 0.001
    dst_left  = np.mean(np.abs(p2[99:162]))  > 0.001
    dst_right = np.mean(np.abs(p2[162:225])) > 0.001

    # For Bézier body calculation: zero out hands that shouldn't interpolate
    # so the cubic curve only affects pose (arms), not hand landmarks
    for start, end, has_src, has_dst in [
        (99, 162, src_left, dst_left),
        (162, 225, src_right, dst_right),
    ]:
        if not has_src:
            p0_clean[start:end] = 0
            p1_clean[start:end] = 0

    frames = []
    for i in range(num_steps):
        t = ease_in_out(i / max(num_steps - 1, 1))

        # Body (pose): smooth Bézier using clean control points
        blended = np.clip(cubic_bezier(t, p0_clean, p1_clean, p2, p3), 0.0, 1.0)

        # Hands: controlled appearance/disappearance
        for start, end, has_src, has_dst in [
            (99,  162, src_left,  dst_left),
            (162, 225, src_right, dst_right),
        ]:
            if not has_src and not has_dst:
                # Neither has hands
                blended[start:end] = 0

            elif has_src and not has_dst:
                # Source has hands → quick fade out in first 25%
                if t < 0.15:
                    blended[start:end] = p1[start:end]
                elif t < 0.20:
                    blended[start:end] = p1[start:end] * 0.5
                else:
                    blended[start:end] = 0

            elif not has_src and has_dst:
                # Dest has hands → quick pop in during last 25%
                if t < 0.75:
                    blended[start:end] = 0
                elif t < 0.82:
                    # Jump to 70% — well above normalization threshold
                    blended[start:end] = p2[start:end] * 0.7
                elif t < 0.90:
                    blended[start:end] = p2[start:end] * 0.85
                else:
                    blended[start:end] = p2[start:end]

            else:
                # Both have hands → smooth Bézier (already computed)
                # But use the ACTUAL hand data, not the cleaned version
                hand_blend = p1[start:end] * (1.0 - t) + p2[start:end] * t
                blended[start:end] = hand_blend

        blended = np.clip(blended, 0.0, 1.0)
        frames.append(blended.astype(np.float32))

    return frames

# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# COLOR HELPERS
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def hue_shift(base_bgr, degrees):
    pixel = np.uint8([[base_bgr]])
    hsv = cv2.cvtColor(pixel, cv2.COLOR_BGR2HSV)
    hsv[0, 0, 0] = (int(hsv[0, 0, 0]) + int(degrees / 2)) % 180
    return tuple(int(c) for c in cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)[0, 0])


def pulse_color(base_bgr, t, speed=1.0, amount=15):
    shift = math.sin(t * speed) * amount
    return hue_shift(base_bgr, shift)


def brighten(color, amount=40):
    return tuple(min(c + amount, 255) for c in color)


def darken(color, amount=40):
    return tuple(max(c - amount, 0) for c in color)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# DRAWING PRIMITIVES
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def aa_line(img, p1, p2, color, thickness=2):
    cv2.line(img, p1, p2, color, thickness, cv2.LINE_AA)


def aa_circle(img, center, radius, color, thickness=-1):
    cv2.circle(img, center, radius, color, thickness, cv2.LINE_AA)


def aa_ellipse(img, center, axes, angle, sa, ea, color, thickness=1):
    cv2.ellipse(img, center, axes, angle, sa, ea, color, thickness, cv2.LINE_AA)


def filled_poly_alpha(img, pts, color, alpha=0.5):
    if len(pts) < 3:
        return
    overlay = img.copy()
    cv2.fillPoly(overlay, [np.array(pts, dtype=np.int32)], color)
    cv2.addWeighted(overlay, alpha, img, 1.0 - alpha, 0, img)


def rounded_rect(img, pt1, pt2, color, radius=10, thickness=-1, alpha=1.0):
    if alpha < 1.0:
        overlay = img.copy()
        _rr_solid(overlay, pt1, pt2, color, radius, thickness)
        cv2.addWeighted(overlay, alpha, img, 1.0 - alpha, 0, img)
    else:
        _rr_solid(img, pt1, pt2, color, radius, thickness)


def _rr_solid(img, pt1, pt2, color, radius, thickness):
    x1, y1 = pt1
    x2, y2 = pt2
    r = max(1, min(radius, (x2 - x1) // 2, (y2 - y1) // 2))
    if thickness == -1:
        cv2.rectangle(img, (x1 + r, y1), (x2 - r, y2), color, -1)
        cv2.rectangle(img, (x1, y1 + r), (x2, y2 - r), color, -1)
        cv2.ellipse(img, (x1 + r, y1 + r), (r, r), 180, 0, 90, color, -1)
        cv2.ellipse(img, (x2 - r, y1 + r), (r, r), 270, 0, 90, color, -1)
        cv2.ellipse(img, (x1 + r, y2 - r), (r, r), 90, 0, 90, color, -1)
        cv2.ellipse(img, (x2 - r, y2 - r), (r, r), 0, 0, 90, color, -1)
    else:
        cv2.rectangle(img, pt1, pt2, color, thickness, cv2.LINE_AA)


def thick_limb(img, p1, p2, color, thickness=4):
    aa_line(img, p1, p2, color, thickness)
    r = max(thickness // 2, 1)
    aa_circle(img, p1, r, color, -1)
    aa_circle(img, p2, r, color, -1)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# ANIMATOR CLASS
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

class SignAnimator:

    def __init__(self, width=800, height=600, fps=30):
        self.width = width
        self.height = height
        self.fps = fps

        self.C = {
            # Background (darker, more neutral)
            "bg_top":       (42, 42, 42),
            "bg_bottom":    (18, 18, 18),
            "grid":         (50, 50, 50),

            # Body (all grey tones)
            "torso":        (65, 65, 65),
            "torso_edge":   (85, 85, 85),
            "limb":         (160, 160, 160),
            "limb_lower":   (135, 135, 135),
            "joint":        (190, 190, 190),

            # Head (mannequin grey)
            "head_fill":    (170, 170, 170),
            "head_outline": (130, 130, 130),
            "head_guide":   (150, 150, 150),

            # Hands (slightly tinted so you can tell them apart)
            "hand_left":    (140, 150, 180),    # Cool grey-blue
            "hand_right":   (180, 160, 140),    # Warm grey-tan

            # UI
            "ui_accent":    (180, 180, 180),
            "ui_bg":        (25, 25, 25),
            "ui_text":      (210, 210, 210),
            "ui_dim":       (95, 95, 95),
            "ui_progress":  (150, 150, 150),
            "ui_bar_bg":    (45, 45, 45),
            "ui_border":    (60, 60, 60),
        }

        self.start_time = time.time()
        self.word_to_videos = {}
        self.extractor = PoseExtractor()
        self.landmark_cache = {}

        self._build_video_mapping()
        self._create_bg()

    # ── Background ──

    def _create_bg(self):
        bg = np.zeros((self.height, self.width, 3), dtype=np.uint8)
        top = np.array(self.C["bg_top"], dtype=np.float32)
        bot = np.array(self.C["bg_bottom"], dtype=np.float32)

        for y in range(self.height):
            t = y / self.height
            bg[y, :] = (top * (1 - t) + bot * t).astype(np.uint8)

        # Dot grid
        gc = self.C["grid"]
        for y in range(30, self.height, 30):
            for x in range(30, self.width, 30):
                bg[y, x] = gc

        # Vignette
        cy, cx = self.height / 2, self.width / 2
        md = math.hypot(cx, cy)
        vig = np.zeros((self.height, self.width), dtype=np.float32)
        ys = np.arange(self.height)
        xs = np.arange(self.width)
        xg, yg = np.meshgrid(xs, ys)
        d = np.sqrt((xg - cx)**2 + (yg - cy)**2) / md
        vig = np.clip((d - 0.4) * 0.5, 0, 1).astype(np.float32)

        for c in range(3):
            bg[:, :, c] = np.clip(
                bg[:, :, c].astype(np.float32) * (1.0 - vig), 0, 255
            ).astype(np.uint8)

        self.bg = bg

    # ── Data loading ──

    def _extract_youtube_id(self, url):
        yt_id = ""
        if "youtube" in url or "youtu.be" in url:
            if "v=" in url:
                yt_id = url.split("v=")[-1].split("&")[0]
            elif "youtu.be/" in url:
                yt_id = url.split("youtu.be/")[-1].split("?")[0]
        return yt_id

    def _build_video_mapping(self):
        wlasl_json = RAW_VIDEO_DIR / "WLASL_v0.3.json"
        if not wlasl_json.exists():
            logger.warning("WLASL JSON not found")
            return

        file_lookup = {}
        for f in RAW_VIDEO_DIR.iterdir():
            if f.suffix.lower() in VIDEO_EXTENSIONS:
                file_lookup[f.stem] = f

        with open(wlasl_json, "r", encoding="utf-8") as f:
            data = json.load(f)

        for entry in data:
            gloss = entry.get("gloss", "").strip().lower()
            instances = entry.get("instances", [])
            if gloss not in self.word_to_videos:
                self.word_to_videos[gloss] = []
            for inst in instances:
                video_id = str(inst.get("video_id", ""))
                url = inst.get("url", "")
                matched = file_lookup.get(video_id)
                if matched is None:
                    yt_id = self._extract_youtube_id(url)
                    if yt_id:
                        matched = file_lookup.get(yt_id)
                if matched:
                    self.word_to_videos[gloss].append(matched)

        available = sum(1 for v in self.word_to_videos.values() if v)
        logger.info(f"Video mapping: {available} words available")

    def _check_cached_landmarks(self, word):
        d = PROCESSED_DIR / "landmarks" / word
        if d.exists():
            npy = list(d.glob("*.npy"))
            if npy:
                return np.load(npy[0])
        return None
    
    def _check_my_data_landmarks(self, word):
        """
        Check for user-recorded clips in my_data directory.
        Picks the clip with the best hand detection.
        Returns RAW data — no modifications.
        """
        my_dir = PROCESSED_DIR / "my_data" / word
        if not my_dir.exists():
            return None

        clips = sorted(my_dir.glob("clip_*.npy"))
        if not clips:
            return None

        best_clip = None
        best_score = -1

        for clip_path in clips:
            try:
                data = np.load(clip_path)
                if data.shape != (SEQUENCE_LENGTH, FEATURE_DIM):
                    continue

                hand_data = data[:, 99:]
                presence = np.mean(np.any(hand_data != 0, axis=1))
                movement = np.mean(np.abs(np.diff(hand_data, axis=0))) if presence > 0 else 0
                score = presence * 0.6 + min(movement * 100, 1.0) * 0.4

                if score > best_score:
                    best_score = score
                    best_clip = data

            except Exception as e:
                logger.warning(f"Failed to load clip {clip_path.name}: {e}")
                continue

        if best_clip is not None:
            logger.info(f"Loaded my_data clip for '{word}' (score: {best_score:.2f}, "
                        f"{len(clips)} clips available)")
            # ★ REMOVED: _stabilize_idle_arm and _add_hand_fadeout
            #   Now applied ONLY for fixed words in get_landmarks_for_word

        return best_clip
        
    def _add_hand_fadeout(self, landmarks, num_fade_frames=8):
        """
        Hands quickly collapse to wrists then snap off.
        Arms stay in last position (Bézier will move them next).
        """
        if landmarks is None or len(landmarks) == 0:
            return landmarks

        last = landmarks[-1].copy()
        pose = last[:99].reshape(33, 3)
        left_wrist = pose[15].copy()
        right_wrist = pose[16].copy()

        left_hand = last[99:162].reshape(21, 3).copy()
        right_hand = last[162:225].reshape(21, 3).copy()

        left_active = np.mean(np.abs(left_hand)) > 0.001
        right_active = np.mean(np.abs(right_hand)) > 0.001

        fade_frames = []

        # Phase 1: hands shrink toward wrists (5 frames)
        shrink_frames = min(5, num_fade_frames)
        for i in range(shrink_frames):
            t = (i + 1) / shrink_frames
            ease = t * t

            f = last.copy()

            if left_active:
                # Interpolate each finger toward wrist — stays big enough for normalization
                blend = max(1.0 - ease * 0.8, 0.2)  # never below 20% until snap
                for j in range(21):
                    f[99 + j*3]     = left_hand[j][0] * blend + left_wrist[0] * (1 - blend)
                    f[99 + j*3 + 1] = left_hand[j][1] * blend + left_wrist[1] * (1 - blend)
                    f[99 + j*3 + 2] = 0

            if right_active:
                blend = max(1.0 - ease * 0.8, 0.2)
                for j in range(21):
                    f[162 + j*3]     = right_hand[j][0] * blend + right_wrist[0] * (1 - blend)
                    f[162 + j*3 + 1] = right_hand[j][1] * blend + right_wrist[1] * (1 - blend)
                    f[162 + j*3 + 2] = 0

            fade_frames.append(f)

        # Phase 2: snap hands to zero, hold body (remaining frames)
        for i in range(num_fade_frames - shrink_frames):
            f = last.copy()
            f[99:225] = 0
            fade_frames.append(f)

        return np.concatenate([landmarks, np.array(fade_frames)], axis=0)
    
    def _add_hand_fadein(self, landmarks, num_fade_frames=8):
        """
        Hands expand from wrists at the start of clip.
        Mirrors _add_hand_fadeout so entry looks natural.
        """
        if landmarks is None or len(landmarks) == 0:
            return landmarks

        first = landmarks[0].copy()

        pose = first[:99].reshape(33, 3)
        left_wrist = pose[15].copy()
        right_wrist = pose[16].copy()

        left_hand = first[99:162].reshape(21, 3).copy()
        right_hand = first[162:225].reshape(21, 3).copy()

        left_active = np.mean(np.abs(left_hand)) > 0.001
        right_active = np.mean(np.abs(right_hand)) > 0.001

        fade_frames = []
        for i in range(num_fade_frames):
            t = (i + 1) / num_fade_frames
            ease = t * t * t  # cubic — matches fadeout feel

            f = first.copy()

            # Left hand: expand from wrist to actual position
            if left_active:
                if ease < 0.15:
                    f[99:162] = 0  # invisible at very start
                else:
                    for j in range(21):
                        f[99 + j*3]     = left_wrist[0] * (1 - ease) + left_hand[j][0] * ease
                        f[99 + j*3 + 1] = left_wrist[1] * (1 - ease) + left_hand[j][1] * ease
                        f[99 + j*3 + 2] = 0
            else:
                f[99:162] = 0

            # Right hand: expand from wrist to actual position
            if right_active:
                if ease < 0.15:
                    f[162:225] = 0  # invisible at very start
                else:
                    for j in range(21):
                        f[162 + j*3]     = right_wrist[0] * (1 - ease) + right_hand[j][0] * ease
                        f[162 + j*3 + 1] = right_wrist[1] * (1 - ease) + right_hand[j][1] * ease
                        f[162 + j*3 + 2] = 0
            else:
                f[162:225] = 0

            fade_frames.append(f)

        return np.concatenate([np.array(fade_frames), landmarks], axis=0)
    
    # ── Fixed Words Registry ──
    def _stabilize_idle_arm(self, landmarks):
        """
        If only one hand is actively signing, put the other arm hanging naturally.
        Only stabilizes hands with near-ZERO movement (truly not part of the sign).
        """
        if landmarks is None or len(landmarks) < 2:
            return landmarks

        left_movement = 0.0
        right_movement = 0.0

        for i in range(1, len(landmarks)):
            left_movement += np.mean(np.abs(
                landmarks[i][99:162] - landmarks[i-1][99:162]
            ))
            right_movement += np.mean(np.abs(
                landmarks[i][162:225] - landmarks[i-1][162:225]
            ))

        total_movement = left_movement + right_movement

        if total_movement < 0.01:
            return landmarks

        left_ratio = left_movement / total_movement
        right_ratio = right_movement / total_movement

        logger.info(f"  Hand movement: left={left_ratio:.0%}, right={right_ratio:.0%}")

        # ★ Only stabilize if hand has < 3% of total movement
        # 0% = truly not signing (hello: right hand)
        # 6% = holding position as part of sign (in: right hand) — KEEP IT
        IDLE_THRESHOLD = 0.03

        if left_ratio < IDLE_THRESHOLD:
            idle_side = "left"
        elif right_ratio < IDLE_THRESHOLD:
            idle_side = "right"
        else:
            logger.info(f"  Both hands active — no stabilization needed")
            return landmarks

        logger.info(f"  Stabilizing idle {idle_side} arm")

        result = landmarks.copy()

        for i in range(len(result)):
            pose = result[i][:99].reshape(33, 3)

            sh_l = pose[11]
            sh_r = pose[12]
            sw = abs(sh_r[0] - sh_l[0])

            if sw < 0.01:
                continue

            if idle_side == "left":
                outward = 1.0 if sh_l[0] > sh_r[0] else -1.0
                pose[13] = [sh_l[0] + outward * sw * 0.12, sh_l[1] + sw * 1.1, 0]
                pose[15] = [sh_l[0] + outward * sw * 0.18, sh_l[1] + sw * 2.0, 0]
                result[i][99:162] = 0
            else:
                outward = 1.0 if sh_r[0] > sh_l[0] else -1.0
                pose[14] = [sh_r[0] + outward * sw * 0.12, sh_r[1] + sw * 1.1, 0]
                pose[16] = [sh_r[0] + outward * sw * 0.18, sh_r[1] + sw * 2.0, 0]
                result[i][162:225] = 0

            result[i][:99] = pose.flatten()

        return result

    FIXED_WORDS_FILE = PROCESSED_DIR / "fixed_words.json"

    def _load_fixed_words(self):
        """Load the set of permanently fixed words."""
        if self.FIXED_WORDS_FILE.exists():
            try:
                with open(self.FIXED_WORDS_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                return set(data.get("fixed", []))
            except Exception:
                return set()
        return set()

    def _save_fixed_words(self, fixed_set):
        """Save the fixed words set to disk."""
        with open(self.FIXED_WORDS_FILE, "w", encoding="utf-8") as f:
            json.dump({"fixed": sorted(fixed_set)}, f, indent=2)

    def fix_words(self, words):
        """Permanently mark words to always use my_data."""
        fixed = self._load_fixed_words()
        added = []
        failed = []

        for word in words:
            word = word.lower().strip()
            # Verify my_data actually exists for this word
            my_data = self._check_my_data_landmarks(word)
            if my_data is not None:
                fixed.add(word)
                added.append(word)
                # Clear cache so next lookup uses my_data
                if word in self.landmark_cache:
                    del self.landmark_cache[word]
            else:
                failed.append(word)

        self._save_fixed_words(fixed)

        if added:
            logger.info(f"★ Fixed permanently: {added}")
        if failed:
            logger.warning(f"✘ No my_data found for: {failed} (record them first)")

        return added, failed

    def unfix_words(self, words):
        """Remove permanent fix — go back to WLASL for these words."""
        fixed = self._load_fixed_words()
        removed = []

        for word in words:
            word = word.lower().strip()
            if word in fixed:
                fixed.discard(word)
                removed.append(word)
                # Clear cache so next lookup uses WLASL
                if word in self.landmark_cache:
                    del self.landmark_cache[word]

        self._save_fixed_words(fixed)

        if removed:
            logger.info(f"Unfixed: {removed} (back to WLASL)")

        return removed

    def is_fixed(self, word):
        """Check if a word is permanently fixed to my_data."""
        return word.lower().strip() in self._load_fixed_words()


    def get_landmarks_for_word(self, word, force_my_data=False):
        word = word.lower().strip()

        permanently_fixed = self.is_fixed(word)
        use_my_data = force_my_data or permanently_fixed

        # 1. In-memory cache (skip if forcing reload)
        if word in self.landmark_cache and not force_my_data:
            return self.landmark_cache[word]

        # 2. ★ FIXED or FORCED — use my_data first
        if use_my_data:
            my_data = self._check_my_data_landmarks(word)
            if my_data is not None:
                # ★ ONLY fixed words get idle arm stabilization
                if permanently_fixed:
                    my_data = self._stabilize_idle_arm(my_data)
                    my_data = self._add_hand_fadeout(my_data)
                self.landmark_cache[word] = my_data
                tag = "permanently fixed" if permanently_fixed else "forced"
                logger.info(f"Using MY recording for '{word}' ({tag})")
                return my_data
            else:
                if permanently_fixed:
                    logger.warning(f"'{word}' is fixed but my_data missing! "
                                f"Falling through to WLASL...")

        # 3. Previously cached landmark .npy files
        cached = self._check_cached_landmarks(word)
        if cached is not None:
            self.landmark_cache[word] = cached
            return cached

        # 4. Extract from WLASL videos (original dataset)
        videos = self.word_to_videos.get(word, [])
        if videos:
            video_path = videos[0]
            try:
                self.extractor.start()
                landmarks = self.extractor.process_video(video_path)
                self.extractor.stop()
                if landmarks is not None:
                    self.landmark_cache[word] = landmarks
                    save_dir = PROCESSED_DIR / "landmarks" / word
                    save_dir.mkdir(parents=True, exist_ok=True)
                    np.save(save_dir / f"{video_path.stem}.npy", landmarks)
                    return landmarks
            except Exception as e:
                logger.error(f"Failed to extract from WLASL for {word}: {e}")

        # 5. FALLBACK — my_data (only if not already tried above)
        if not use_my_data:
            my_data = self._check_my_data_landmarks(word)
            if my_data is not None:
                # ★ Fallback my_data does NOT get stabilization (not fixed)
                self.landmark_cache[word] = my_data
                logger.info(f"Using MY recording for '{word}' (WLASL not available)")
                return my_data

        logger.warning(f"No data at all for word: {word}")
        return None

    # ── Coordinate helpers ──

    def _to_px(self, x, y, mx=60, my=60):
        """
        Normalized coords to pixel. Reduced margins = more screen space.
        Coords can be slightly outside [0,1] — we clamp to screen bounds.
        """
        px = int(x * (self.width - 2 * mx) + mx)
        py = int(y * (self.height - 2 * my) + my)
        px = max(0, min(self.width - 1, px))
        py = max(0, min(self.height - 1, py))
        return (px, py)


    def _valid(self, pt):
        # Allow slightly off-screen points (they'll be clipped by _to_px)
        margin = 50
        return (-margin <= pt[0] < self.width + margin and
                -margin <= pt[1] < self.height + margin)

    def _dist(self, p1, p2):
        return math.hypot(p2[0] - p1[0], p2[1] - p1[1])

    def _midpoint(self, p1, p2):
        return ((p1[0] + p2[0]) // 2, (p1[1] + p2[1]) // 2)

    def _t(self):
        return time.time() - self.start_time

    # ── Build pose points ──

    def _build_pose_points(self, pose):
        pts = []
        for i in range(33):
            pts.append(self._to_px(pose[i][0], pose[i][1]))
        return pts

    # ────────────────────────────────────────
    # DRAW: BODY
    # ────────────────────────────────────────

    def _draw_body(self, frame, pose, t):
        pts = self._build_pose_points(pose)
        shoulder_w = self._dist(pts[11], pts[12])
        scale = max(shoulder_w / 120.0, 0.3)

        self._draw_torso(frame, pts, scale, t)
        self._draw_limbs(frame, pts, scale, t)
        self._draw_joints(frame, pts, scale, t)
        self._draw_head(frame, pts, scale, t)

        return frame, pts

    # ────────────────────────────────────────
    # DRAW: TORSO
    # ────────────────────────────────────────

    def _draw_torso(self, frame, pts, scale, t):
        torso = [pts[i] for i in POSE_TORSO_FILL
                 if i < len(pts) and self._valid(pts[i])]
        if len(torso) == 4:
            filled_poly_alpha(frame, torso, self.C["torso"], alpha=0.65)
            oc = self.C["torso_edge"]
            for i in range(4):
                aa_line(frame, torso[i], torso[(i + 1) % 4], oc, 2)
            mt = self._midpoint(pts[11], pts[12])
            mb = self._midpoint(pts[23], pts[24])
            if self._valid(mt) and self._valid(mb):
                aa_line(frame, mt, mb, darken(oc, 15), 1)

    # ────────────────────────────────────────
    # DRAW: LIMBS
    # ────────────────────────────────────────

    def _draw_limbs(self, frame, pts, scale, t):
        lc = pulse_color(self.C["limb"], t, speed=0.5, amount=8)
        llc = pulse_color(self.C["limb_lower"], t, speed=0.5, amount=6)

        for s, e in POSE_CONNECTIONS:
            if s >= len(pts) or e >= len(pts):
                continue
            p1, p2 = pts[s], pts[e]
            if not (self._valid(p1) and self._valid(p2)):
                continue
            if s in {11, 12, 23, 24} and e in {11, 12, 23, 24}:
                continue
            is_lower = s in LOWER_JOINTS or e in LOWER_JOINTS
            th = max(int((3 if is_lower else 4) * scale), 2)
            thick_limb(frame, p1, p2, llc if is_lower else lc, th)

    # ────────────────────────────────────────
    # DRAW: JOINTS
    # ────────────────────────────────────────

    def _draw_joints(self, frame, pts, scale, t):
        jc = self.C["joint"]
        oc = darken(jc, 50)
        for i in (UPPER_JOINTS | LOWER_JOINTS):
            if i >= len(pts) or not self._valid(pts[i]):
                continue
            if i in MAJOR_JOINTS:
                r = max(int(5 * scale), 3)
            elif i in {15, 16}:
                r = max(int(4 * scale), 3)
            else:
                r = max(int(3 * scale), 2)
            aa_circle(frame, pts[i], r, jc, -1)
            aa_circle(frame, pts[i], r, oc, 1)

    # ────────────────────────────────────────
    # DRAW: HEAD (faceless mannequin)
    # ────────────────────────────────────────

    def _draw_head(self, frame, pts, scale, t):
        if len(pts) < 17:
            return

        sh_l, sh_r = pts[11], pts[12]
        sh_mid = self._midpoint(sh_l, sh_r)
        sh_w = self._dist(sh_l, sh_r)
        if sh_w < 10:
            return

        # Smaller head — proportional to body
        hw = max(int(sh_w * 0.18), 11)   # was 0.20
        hh = max(int(sh_w * 0.24), 14)   # was 0.26

        hcx = pts[0][0]
        hcy = sh_mid[1] - int(hh * 2.0)
        hcx = max(hw + 5, min(self.width - hw - 5, hcx))
        hcy = max(hh + 5, min(self.height - hh - 5, hcy))

        if not self._valid((hcx, hcy)):
            return

        fill = self.C["head_fill"]
        outline = self.C["head_outline"]

        # Thinner neck
        nw = max(int(5 * scale), 3)       # was 6 — thinner neck
        nt = (hcx, hcy + hh - 2)
        nb = (sh_mid[0], sh_mid[1])
        neck_pts = [
            (nt[0] - nw // 2, nt[1]),
            (nt[0] + nw // 2, nt[1]),
            (nb[0] + nw // 2 + 2, nb[1]),
            (nb[0] - nw // 2 - 2, nb[1]),
        ]
        filled_poly_alpha(frame, neck_pts, fill, alpha=0.85)

        # Head oval
        aa_ellipse(frame, (hcx, hcy), (hw, hh), 0, 0, 360, fill, -1)
        aa_ellipse(frame, (hcx, hcy), (hw, hh), 0, 0, 360, outline, 2)

    # ────────────────────────────────────────
    # DRAW: HAND
    # ────────────────────────────────────────

    def _draw_hand(self, frame, hand_lm, color, is_left, t):
        pts = []
        for i in range(21):
            pts.append(self._to_px(hand_lm[i][0], hand_lm[i][1]))

        if np.mean(np.abs(hand_lm)) < 0.001:
            return frame

        hc = pulse_color(color, t, speed=1.0, amount=15)
        dc = darken(hc, 40)
        bc = brighten(hc, 40)

        # Palm fill
        palm = [pts[i] for i in HAND_PALM_INDICES
                if i < len(pts) and self._valid(pts[i])]
        if len(palm) >= 3:
            filled_poly_alpha(frame, palm, darken(hc, 60), alpha=0.35)

        # Finger connections
        for s, e in HAND_CONNECTIONS:
            if s >= len(pts) or e >= len(pts):
                continue
            p1, p2 = pts[s], pts[e]
            if not (self._valid(p1) and self._valid(p2)):
                continue
            is_base = (s == 0 or e == 0 or
                       s in {1, 5, 9, 13, 17} or
                       e in {1, 5, 9, 13, 17})
            is_palm = (s in HAND_PALM_INDICES and e in HAND_PALM_INDICES)
            thick_limb(frame, p1, p2,
                       dc if is_palm else hc,
                       3 if is_base else 2)

        # Joints
        for i, pt in enumerate(pts):
            if not self._valid(pt):
                continue
            if i == 0:
                aa_circle(frame, pt, 4, hc, -1)
                aa_circle(frame, pt, 4, dc, 1)
            elif i in HAND_FINGER_TIPS:
                aa_circle(frame, pt, 4, bc, -1)
                aa_circle(frame, pt, 4, darken(bc, 30), 1)
            else:
                aa_circle(frame, pt, 2, hc, -1)

        return frame
        # ────────────────────────────────────────
    # UI: HEADER BAR
    # ────────────────────────────────────────

    def _draw_ui_header(self, frame, word, word_idx=0, total_words=1):
        bar_h = 56

        overlay = frame.copy()
        cv2.rectangle(overlay, (0, 0), (self.width, bar_h), self.C["ui_bg"], -1)
        cv2.addWeighted(overlay, 0.80, frame, 0.20, 0, frame)

        aa_line(frame, (0, bar_h), (self.width, bar_h), self.C["ui_border"], 1)
        aa_line(frame, (0, 0), (self.width, 0), self.C["ui_accent"], 2)

        cv2.putText(frame, "SIGN LANGUAGE",
                    (16, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.4,
                    self.C["ui_dim"], 1, cv2.LINE_AA)

        word_display = word.upper() if word else "..."
        cv2.putText(frame, word_display,
                    (16, 46), cv2.FONT_HERSHEY_SIMPLEX, 0.75,
                    self.C["ui_text"], 2, cv2.LINE_AA)

        counter = f"{word_idx + 1}/{total_words}"
        font = cv2.FONT_HERSHEY_SIMPLEX
        (tw, th), _ = cv2.getTextSize(counter, font, 0.5, 1)

        bx = self.width - tw - 28
        by = 16
        bw = tw + 16
        bh = th + 12

        rounded_rect(frame, (bx, by), (bx + bw, by + bh),
                     self.C["ui_accent"], radius=6, thickness=-1, alpha=0.2)
        rounded_rect(frame, (bx, by), (bx + bw, by + bh),
                     self.C["ui_accent"], radius=6, thickness=1)
        cv2.putText(frame, counter, (bx + 8, by + th + 5),
                    font, 0.5, self.C["ui_accent"], 1, cv2.LINE_AA)

    # ────────────────────────────────────────
    # UI: PROGRESS BAR
    # ────────────────────────────────────────

    def _draw_ui_progress(self, frame, progress, label=""):
        bar_y = self.height - 36
        bar_h = 5
        margin = 24

        rounded_rect(frame,
                     (margin, bar_y),
                     (self.width - margin, bar_y + bar_h),
                     self.C["ui_bar_bg"], radius=2, thickness=-1)

        fill_w = int((self.width - 2 * margin) * np.clip(progress, 0, 1))
        if fill_w > 2:
            pc = self.C["ui_progress"]
            rounded_rect(frame,
                         (margin, bar_y),
                         (margin + fill_w, bar_y + bar_h),
                         pc, radius=2, thickness=-1)
            tip_x = margin + fill_w
            aa_circle(frame, (tip_x, bar_y + bar_h // 2), 4, pc, -1)
            aa_circle(frame, (tip_x, bar_y + bar_h // 2), 4,
                      brighten(pc, 30), 1)

        pct = f"{int(progress * 100)}%"
        cv2.putText(frame, pct,
                    (self.width - margin - 30, bar_y - 6),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.35,
                    self.C["ui_dim"], 1, cv2.LINE_AA)

        if label:
            cv2.putText(frame, label,
                        (margin, self.height - 8),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.32,
                        darken(self.C["ui_dim"], 20), 1, cv2.LINE_AA)

    # ────────────────────────────────────────
    # UI: SENTENCE DISPLAY
    # ────────────────────────────────────────

    def _draw_ui_sentence(self, frame, words, current_idx):
        y_base = self.height - 56
        x = 24
        font = cv2.FONT_HERSHEY_SIMPLEX
        sc = 0.42
        px = 8
        py = 5
        gap = 6

        for i, w in enumerate(words):
            is_cur = (i == current_idx)
            is_done = (i < current_idx)

            (tw, th), _ = cv2.getTextSize(w, font, sc, 1)
            cw = tw + px * 2
            ch = th + py * 2

            if x + cw > self.width - 24:
                break

            x1 = x
            y1 = y_base - ch // 2
            x2 = x + cw
            y2 = y_base + ch // 2

            if is_cur:
                rounded_rect(frame, (x1, y1), (x2, y2),
                             self.C["ui_accent"], radius=4,
                             thickness=-1, alpha=0.3)
                rounded_rect(frame, (x1, y1), (x2, y2),
                             self.C["ui_accent"], radius=4, thickness=1)
                tc = self.C["ui_text"]
            elif is_done:
                rounded_rect(frame, (x1, y1), (x2, y2),
                             self.C["ui_dim"], radius=4,
                             thickness=-1, alpha=0.15)
                tc = self.C["ui_dim"]
            else:
                rounded_rect(frame, (x1, y1), (x2, y2),
                             darken(self.C["ui_dim"], 30),
                             radius=4, thickness=1)
                tc = darken(self.C["ui_dim"], 20)

            cv2.putText(frame, w, (x1 + px, y2 - py),
                        font, sc, tc, 1, cv2.LINE_AA)
            x += cw + gap

    # ────────────────────────────────────────
    # UI: FPS + LEGEND
    # ────────────────────────────────────────

    def _draw_ui_fps(self, frame, fps):
        cv2.putText(frame, f"{fps:.0f} fps",
                    (self.width - 70, self.height - 8),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.32,
                    darken(self.C["ui_dim"], 30), 1, cv2.LINE_AA)

    def _draw_ui_legend(self, frame):
        y = self.height - 56
        rx = self.width - 24
        (tw, _), _ = cv2.getTextSize("R", cv2.FONT_HERSHEY_SIMPLEX, 0.32, 1)

        aa_circle(frame, (rx - tw - 12, y), 4, self.C["hand_right"], -1)
        cv2.putText(frame, "R", (rx - tw - 4, y + 4),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.32,
                    self.C["ui_dim"], 1, cv2.LINE_AA)

        ly = y + 16
        aa_circle(frame, (rx - tw - 12, ly), 4, self.C["hand_left"], -1)
        cv2.putText(frame, "L", (rx - tw - 4, ly + 4),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.32,
                    self.C["ui_dim"], 1, cv2.LINE_AA)
        
    # ────────────────────────────────────────
    # LANDMARK NORMALIZATION
    # ────────────────────────────────────────

    def _normalize_landmarks(self, landmarks_flat):
        lm = landmarks_flat.copy()

        pose = lm[:99].reshape(33, 3)
        left_hand = lm[99:162].reshape(21, 3)
        right_hand = lm[162:225].reshape(21, 3)

        ls = pose[11]
        rs = pose[12]

        if np.abs(ls[:2]).sum() < 0.01 or np.abs(rs[:2]).sum() < 0.01:
            return lm

        cur_cx = (ls[0] + rs[0]) / 2
        cur_cy = (ls[1] + rs[1]) / 2
        cur_sw = max(np.sqrt((rs[0]-ls[0])**2 + (rs[1]-ls[1])**2), 0.01)

        tgt_cx = 0.50
        tgt_cy = 0.26      # was 0.28 — bit more room above
        tgt_sw = 0.16       # was 0.18 — narrower shoulders

        scale = tgt_sw / cur_sw
        off_x = tgt_cx - cur_cx * scale
        off_y = tgt_cy - cur_cy * scale

        for i in range(33):
            pose[i][0] = pose[i][0] * scale + off_x
            pose[i][1] = pose[i][1] * scale + off_y

        left_detected = np.mean(np.abs(left_hand)) > 0.001
        right_detected = np.mean(np.abs(right_hand)) > 0.001

        if left_detected:
            for i in range(21):
                left_hand[i][0] = left_hand[i][0] * scale + off_x
                left_hand[i][1] = left_hand[i][1] * scale + off_y
        else:
            left_hand[:] = 0

        if right_detected:
            for i in range(21):
                right_hand[i][0] = right_hand[i][0] * scale + off_x
                right_hand[i][1] = right_hand[i][1] * scale + off_y
        else:
            right_hand[:] = 0

        s11_x = pose[11][0]
        s12_x = pose[12][0]

        sh_y = (pose[11][1] + pose[12][1]) / 2
        pose[11][1] = sh_y
        pose[12][1] = sh_y

        sw = abs(s12_x - s11_x)

        # ── HUMAN PROPORTIONS ──
        # Shoulder width = 1.0x
        # Torso height  = 1.8x  (taller rectangle, not square)
        # Hip width     = 0.7x  (noticeably narrower than shoulders)
        # Upper leg     = 1.2x
        # Lower leg     = 1.2x

        torso_h = sw * 2.0   # was 1.8 — taller torso

        # Hips: much narrower than shoulders
        inward = sw * 0.18   # was 0.15 — hips even narrower
        if s11_x < s12_x:
            h23_x = s11_x + inward
            h24_x = s12_x - inward
        else:
            h23_x = s11_x - inward
            h24_x = s12_x + inward

        pose[23] = [h23_x, sh_y + torso_h, 0]
        pose[24] = [h24_x, sh_y + torso_h, 0]

        # Knees: slightly inward from hips (natural stance)
        leg_upper = sw * 1.3  # was 1.2 — slightly longer
        knee_inward = sw * 0.02
        if h23_x < h24_x:
            k25_x = h23_x + knee_inward
            k26_x = h24_x - knee_inward
        else:
            k25_x = h23_x - knee_inward
            k26_x = h24_x + knee_inward

        pose[25] = [k25_x, sh_y + torso_h + leg_upper, 0]
        pose[26] = [k26_x, sh_y + torso_h + leg_upper, 0]

        # Ankles: straight below knees
        leg_lower = sw * 1.3  # was 1.2 — slightly longer
        pose[27] = [k25_x, sh_y + torso_h + leg_upper + leg_lower, 0]
        pose[28] = [k26_x, sh_y + torso_h + leg_upper + leg_lower, 0]

        lm[:99] = pose.flatten()
        lm[99:162] = left_hand.flatten()
        lm[162:225] = right_hand.flatten()

        return lm

    # ────────────────────────────────────────
    # RENDER SINGLE FRAME (updated)
    # ────────────────────────────────────────

    def render_frame(self, landmarks_flat, word="", word_idx=0, total_words=1,
                     frame_progress=0.0, sentence_words=None, actual_fps=30):
        t = self._t()

        # Normalize (handles its own clamping)
        landmarks_flat = self._normalize_landmarks(landmarks_flat)

        frame = self.bg.copy()

        pose       = landmarks_flat[:99].reshape(33, 3)
        left_hand  = landmarks_flat[99:162].reshape(21, 3)
        right_hand = landmarks_flat[162:225].reshape(21, 3)

        frame, body_pts = self._draw_body(frame, pose, t)
        frame = self._draw_hand(frame, left_hand,  self.C["hand_left"],  True,  t)
        frame = self._draw_hand(frame, right_hand, self.C["hand_right"], False, t)

        self._draw_ui_header(frame, word, word_idx, total_words)
        if sentence_words and len(sentence_words) > 1:
            self._draw_ui_sentence(frame, sentence_words, word_idx)
        self._draw_ui_progress(frame, frame_progress)
        self._draw_ui_fps(frame, actual_fps)
        self._draw_ui_legend(frame)

        return frame

    # ────────────────────────────────────────
    # ANIMATE: SINGLE WORD
    # ────────────────────────────────────────

    def animate_word(self, word, window_name="Sign Avatar", force_my_data=False):
        landmarks = self.get_landmarks_for_word(word, force_my_data=force_my_data)
        if landmarks is None:
            logger.warning(f"Cannot animate: {word}")
            return False

        delay = max(1, int(1000 / self.fps))
        prev_time = time.time()
        actual_fps = float(self.fps)

        for i in range(len(landmarks)):
            now = time.time()
            dt = now - prev_time
            if dt > 0:
                actual_fps = 0.9 * actual_fps + 0.1 / dt
            prev_time = now

            frame = self.render_frame(
                landmarks[i],
                word=word,
                word_idx=0,
                total_words=1,
                frame_progress=(i + 1) / len(landmarks),
                actual_fps=actual_fps,
            )
            cv2.imshow(window_name, frame)
            if cv2.waitKey(delay) & 0xFF == ord('q'):
                return False

        return True


    # ────────────────────────────────────────
    # ANIMATE: SENTENCE
    # ────────────────────────────────────────

    def animate_sentence(self, english_words, window_name="Sign Avatar", force_my_data=False, output_path=None):
        print(f"▶ Animating: {' → '.join(english_words)}")

        prev_landmarks = None
        delay = max(1, int(1000 / self.fps))
        prev_time = time.time()
        actual_fps = float(self.fps)

        writer = None
        if output_path:
            # Prepare VideoWriter
            fourcc = cv2.VideoWriter_fourcc(*'mp4v')
            writer = cv2.VideoWriter(output_path, fourcc, self.fps, (self.width, self.height))

        for word_idx, word in enumerate(english_words):
            landmarks = self.get_landmarks_for_word(word, force_my_data=force_my_data)
            if landmarks is None:
                logger.warning(f"Skipping: {word} (no data)")
                continue

            # Bézier transition
            if prev_landmarks is not None and len(prev_landmarks) >= 1:
                trans = bezier_interpolate_landmarks(
                    prev_landmarks, landmarks, num_steps=15
                )
                for tf in trans:
                    now = time.time()
                    dt = now - prev_time
                    if dt > 0:
                        actual_fps = 0.9 * actual_fps + 0.1 / dt
                    prev_time = now

                    frame = self.render_frame(
                        tf, word="...",
                        word_idx=word_idx,
                        total_words=len(english_words),
                        frame_progress=0.0,
                        sentence_words=english_words,
                        actual_fps=actual_fps,
                    )
                    if writer:
                        writer.write(frame)
                    else:
                        cv2.imshow(window_name, frame)
                        if cv2.waitKey(delay) & 0xFF == ord('q'):
                            return

            # Play word
            for i in range(len(landmarks)):
                now = time.time()
                dt = now - prev_time
                if dt > 0:
                    actual_fps = 0.9 * actual_fps + 0.1 / dt
                prev_time = now

                frame = self.render_frame(
                    landmarks[i],
                    word=word,
                    word_idx=word_idx,
                    total_words=len(english_words),
                    frame_progress=(i + 1) / len(landmarks),
                    sentence_words=english_words,
                    actual_fps=actual_fps,
                )
                if writer:
                    writer.write(frame)
                else:
                    cv2.imshow(window_name, frame)
                    if cv2.waitKey(delay) & 0xFF == ord('q'):
                        return

            prev_landmarks = landmarks
            time.sleep(0.2)

        if writer:
            writer.release()
        else:
            cv2.waitKey(800)

    # ────────────────────────────────────────
    # ARABIC PIPELINE
    # ────────────────────────────────────────

    def animate_arabic(self, arabic_text, processor):
        result = processor.process(arabic_text)
        sign_words = result["sign_words"]

        if not sign_words:
            logger.warning("No sign words found for the input")
            return

        print(f"━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        print(f"  Arabic : {arabic_text}")
        print(f"  Signs  : {sign_words}")
        print(f"━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")

        self.animate_sentence(sign_words)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# DEMO
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def demo_static_avatar():
    animator = SignAnimator(width=800, height=600, fps=30)

    print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
    print("  DEMO: Mannequin Avatar Preview")
    print("  Press Q to exit")
    print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")

    landmarks = np.zeros(225, dtype=np.float32)
    pose = np.zeros((33, 3), dtype=np.float32)

    pose[0]  = [0.50, 0.15, 0]
    pose[1]  = [0.49, 0.13, 0]
    pose[2]  = [0.48, 0.13, 0]
    pose[3]  = [0.47, 0.13, 0]
    pose[4]  = [0.51, 0.13, 0]
    pose[5]  = [0.52, 0.13, 0]
    pose[6]  = [0.53, 0.13, 0]
    pose[7]  = [0.46, 0.14, 0]
    pose[8]  = [0.54, 0.14, 0]

    pose[11] = [0.40, 0.30, 0]
    pose[12] = [0.60, 0.30, 0]
    pose[13] = [0.35, 0.45, 0]
    pose[14] = [0.65, 0.45, 0]
    pose[15] = [0.30, 0.55, 0]
    pose[16] = [0.70, 0.55, 0]

    pose[23] = [0.43, 0.60, 0]
    pose[24] = [0.57, 0.60, 0]
    pose[25] = [0.42, 0.75, 0]
    pose[26] = [0.58, 0.75, 0]
    pose[27] = [0.41, 0.90, 0]
    pose[28] = [0.59, 0.90, 0]

    landmarks[:99] = pose.flatten()

    def make_hand(wrist_pos, direction=1.0):
        hand = np.zeros((21, 3), dtype=np.float32)
        wx, wy = wrist_pos[0], wrist_pos[1]
        hand[0] = [wx, wy, 0]
        angles = {
            "thumb": -0.5 * direction, "index": -0.3 * direction,
            "middle": -0.1 * direction, "ring": 0.1 * direction,
            "pinky": 0.3 * direction,
        }
        for name, indices in HAND_FINGER_GROUPS.items():
            a = angles[name]
            for j, idx in enumerate(indices[1:], 1):
                hand[idx] = [
                    wx + direction * 0.01 * j * math.cos(a),
                    wy - 0.013 * j, 0,
                ]
        return hand

    landmarks[99:162] = make_hand(pose[15], -1.0).flatten()
    landmarks[162:225] = make_hand(pose[16], 1.0).flatten()

    fc = 0
    while True:
        t = fc / 30.0
        anim = landmarks.copy()

        # Breathing
        p = anim[:99].reshape(33, 3)
        breath = math.sin(t * 1.5) * 0.003
        for i in [11, 12, 13, 14]:
            p[i][1] += breath

        # Arm sway
        sway = math.sin(t * 1.2) * 0.008
        p[15][0] += sway
        p[16][0] -= sway
        p[13][0] += sway * 0.5
        p[14][0] -= sway * 0.5
        anim[:99] = p.flatten()

        # Hand sway + finger wiggle
        lh = anim[99:162].reshape(21, 3)
        rh = anim[162:225].reshape(21, 3)
        lh[:, 0] += sway
        rh[:, 0] -= sway
        for tip in HAND_FINGER_TIPS:
            w = math.sin(t * 3.0 + tip) * 0.003
            lh[tip][1] += w
            rh[tip][1] += w
        anim[99:162] = lh.flatten()
        anim[162:225] = rh.flatten()

        frame = animator.render_frame(
            anim, word="DEMO", word_idx=0, total_words=1,
            frame_progress=(math.sin(t * 0.5) + 1) / 2,
            actual_fps=30,
        )

        cv2.imshow("Sign Avatar - Demo", frame)
        if cv2.waitKey(33) & 0xFF == ord('q'):
            break
        fc += 1

    cv2.destroyAllWindows()


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# ENTRY POINT
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Sign Language Avatar Animator")
    parser.add_argument("--demo", action="store_true",
                        help="Run avatar demo (no data needed)")
    parser.add_argument("--words", nargs="+", default=None,
                        help="Words to animate, e.g. --words hello water good")
    parser.add_argument("--fix", nargs="+", default=None,
                        help="Permanently use YOUR clips for these words. "
                             "e.g. --fix hello water")
    parser.add_argument("--unfix", nargs="+", default=None,
                        help="Revert words back to WLASL. "
                             "e.g. --unfix hello water")
    parser.add_argument("--list-fixed", action="store_true",
                        help="Show all permanently fixed words")
    parser.add_argument("--output", default=None,
                        help="Path to save MP4 video instead of displaying")
    args = parser.parse_args()

    # ── Fix/Unfix commands (run and exit) ──

    if args.fix:
        animator = SignAnimator()
        added, failed = animator.fix_words(args.fix)
        print()
        if added:
            print(f"  ★ Permanently fixed: {', '.join(added)}")
            print(f"    These will ALWAYS use your recorded data now.")
        if failed:
            print(f"  ✘ No my_data for: {', '.join(failed)}")
            print(f"    Record them first: python sign_to_arabic/data_collector.py")
        print()

        # If --words also provided, continue to animate
        if not args.words:
            exit()

    if args.unfix:
        animator = SignAnimator()
        removed = animator.unfix_words(args.unfix)
        print()
        if removed:
            print(f"  ↩ Reverted to WLASL: {', '.join(removed)}")
        else:
            print(f"  (none of those were fixed)")
        print()

        if not args.words:
            exit()

    if args.list_fixed:
        animator = SignAnimator()
        fixed = animator._load_fixed_words()
        print()
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        print("  ★ Permanently Fixed Words")
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        if fixed:
            for w in sorted(fixed):
                has_data = (PROCESSED_DIR / "my_data" / w).exists()
                status = "✔ data exists" if has_data else "✘ data missing!"
                print(f"    • {w:<20} {status}")
        else:
            print("    (none)")
        print()
        exit()

    # ── Demo ──

    if args.demo:
        demo_static_avatar()

    # ── Animate words ──

    elif args.words:
        if 'animator' not in dir():
            animator = SignAnimator()

        # Check which words are fixed
        fixed = animator._load_fixed_words()
        fixed_in_list = [w for w in args.words if w.lower() in fixed]

        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        print("  Sign Language Avatar Animator")
        if fixed_in_list:
            print(f"  ★ Using YOUR data for: {', '.join(fixed_in_list)}")
        print("  Press Q to skip / quit")
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        print()

        if len(args.words) == 1:
            w = args.words[0]
            print(f"▶ Animating: {w}")
            ok = animator.animate_word(w)
            print(f"  {'✔ Done' if ok else '✘ No data for: ' + w}")
        else:
            animator.animate_sentence(args.words, output_path=args.output)

        if not args.output:
            cv2.destroyAllWindows()
        else:
            print(f"  ✔ Video saved to: {args.output}")
        print("\n✅ Complete!")

    # ── Default test suite ──

    else:
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        print("  Sign Language Avatar – Test Suite")
        print("  Press Q to skip / quit")
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        print()
        print("  Tip: run with --demo for a preview")
        print("       without needing video data")
        print()

        animator = SignAnimator()

        for word in ["hello", "water", "good", "eat", "help"]:
            print(f"▶ Animating: {word}")
            ok = animator.animate_word(word)
            print(f"  {'✔ Done' if ok else '✘ No data'}")
            time.sleep(0.3)

        print()
        print("▶ Sentence: hello want water please")
        animator.animate_sentence(["hello", "want", "water", "please"])

        cv2.destroyAllWindows()
        print()
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        print("  All tests complete! ✅")
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")