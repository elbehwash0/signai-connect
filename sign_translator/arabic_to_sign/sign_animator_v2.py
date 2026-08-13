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
# SMART WORD RESOLUTION (for mapping natural English to ASL vocabulary)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

# Words that ASL drops (function words, articles, linking verbs)
ASL_STOP_WORDS = {
    # Articles
    "a", "an", "the",
    # Linking verbs / auxiliaries
    "am", "is", "are", "was", "were", "be", "been", "being",
    "do", "does", "did", "has", "have", "had",
    "will", "would", "shall", "should", "could", "might", "may",
    # Prepositions (ASL often drops these)
    "of", "in", "at", "on", "by", "for", "with", "from",
    "into", "onto", "upon", "about", "through",
    # Pronouns that aren't signed separately
    "it", "its", "itself",
    "this", "that", "these", "those",
    # Conjunctions
    "and", "but", "or", "so", "yet", "nor",
    # Others
    "just", "very", "really", "too", "also", "then", "than",
    "not",  # ASL uses head shake, not a separate sign usually
}

# Map common words/slang to vocabulary words
SYNONYM_MAP = {
    # Greetings
    "hi": "hello", "hey": "hello", "yo": "hello", "sup": "hello",
    "bye": "goodbye", "cya": "goodbye", "later": "goodbye",
    # Common verbs
    "look": "see", "watch": "see", "stare": "see",
    "talk": "say", "speak": "say", "tell": "say",
    "grab": "take", "hold": "take", "catch": "take",
    "begin": "start", "start": "begin",
    "purchase": "buy", "bought": "buy",
    "enjoy": "like", "prefer": "like",
    "adore": "love",
    "dislike": "hate",
    "create": "make", "build": "make",
    "move": "go", "leave": "go", "depart": "go",
    "arrive": "come", "return": "come",
    "study": "learn", "educate": "teach",
    "respond": "answer", "reply": "answer",
    "pick": "choose", "select": "choose",
    "shut": "close", "open": "open",
    "fix": "repair",
    "argue": "fight", "battle": "fight",
    # Common nouns
    "mom": "mother", "mommy": "mother", "mama": "mother",
    "dad": "father", "daddy": "father", "papa": "father",
    "kid": "child", "kids": "children",
    "guy": "man", "dude": "man", "boy": "man",
    "girl": "woman", "lady": "woman",
    "house": "home",
    "job": "work",
    "car": "drive",
    "phone": "telephone",
    "pic": "picture", "photo": "picture", "image": "picture",
    "movie": "film",
    "cash": "money",
    "ill": "sick", "unwell": "sick",
    "mad": "angry", "furious": "angry", "upset": "angry",
    "glad": "happy", "joyful": "happy", "excited": "happy",
    "scared": "afraid", "frightened": "afraid",
    "fast": "quick", "rapid": "quick",
    "huge": "big", "large": "big", "giant": "big",
    "tiny": "small", "little": "small",
    "pretty": "beautiful", "gorgeous": "beautiful",
    "ugly": "bad",
    "smart": "clever",
    "dumb": "stupid",
    "correct": "right", "wrong": "right",
    # Informal
    "ok": "yes", "okay": "yes", "sure": "yes", "yep": "yes", "yeah": "yes", "yea": "yes",
    "nah": "no", "nope": "no",
    "gonna": "go",  # after contraction expansion
    "wanna": "want",
    "gotta": "need",
    "hru": "how you",
    "idk": "i know",
    "thx": "thank",
    "pls": "please", "plz": "please",
    # Time
    "today": "now",
    "evening": "night",
    "morning": "day",
}

# Suffixes to strip for lemmatization (order matters - longest first)
LEMMA_SUFFIXES = [
    ("ying", "y"),    # playing → play... wait, playing → play
    ("ting", "t"),     # getting → get (only if double consonant)
    ("ning", "n"),     # running → run
    ("ming", "m"),     # swimming → swim
    ("ping", "p"),     # shopping → shop
    ("bing", "b"),     # grabbing → grab
    ("ding", "d"),     # adding → add
    ("ging", "g"),     # hugging → hug
    ("king", ""),      # special: king is a word, don't strip
    ("ving", "ve"),    # giving → give, having → have
    ("ling", "le"),    # handling → handle
    ("ring", ""),      # special: ring is a word
    ("sing", ""),      # special: sing is a word
    ("zing", "ze"),    # freezing → freeze
    ("ting", "te"),    # skating → skate
    ("cing", "ce"),    # dancing → dance
    ("ied", "y"),      # tried → try, cried → cry
    ("ing", ""),       # eating → eat, going → go
    ("ment", ""),      # development → develop... skip, too aggressive
    ("ness", ""),      # happiness → happi... skip
    ("able", ""),      # comfortable → comfort
    ("tion", ""),      # action → act... skip
    ("ies", "y"),      # babies → baby, tries → try
    ("ves", "fe"),     # wives → wife, knives → knife
    ("ses", "s"),      # buses → bus
    ("zes", "z"),      # freezes → freez... skip
    ("ches", "ch"),    # watches → watch
    ("shes", "sh"),    # dishes → dish
    ("xes", "x"),      # boxes → box
    ("ed", ""),        # played → play, walked → walk
    ("er", ""),        # bigger → big, player → play
    ("ly", ""),        # quickly → quick
    ("es", ""),        # goes → go
    ("s", ""),         # dogs → dog, plays → play
]

def resolve_word(word, vocabulary_set):
    """
    Try to map a natural English word to the closest word in the ASL vocabulary.
    Returns (resolved_word, mapping_type) or (None, 'stop') or (None, 'unknown').
    """
    word = word.lower().strip()
    
    # 1. Exact match
    if word in vocabulary_set:
        return word, "exact"
    
    # 2. Skip ASL stop words
    if word in ASL_STOP_WORDS:
        return None, "stop"
    
    # 3. Synonym map
    if word in SYNONYM_MAP:
        mapped = SYNONYM_MAP[word]
        # Handle multi-word mappings
        parts = mapped.split()
        for part in parts:
            if part in vocabulary_set:
                return part, f"synonym:{word}→{part}"
        # If synonym itself isn't in vocab, try its first word
        if parts[0] in vocabulary_set:
            return parts[0], f"synonym:{word}→{parts[0]}"
    
    # 4. Lemmatization - strip suffixes
    for suffix, replacement in LEMMA_SUFFIXES:
        if word.endswith(suffix) and len(word) > len(suffix) + 1:
            stem = word[:-len(suffix)] + replacement
            if stem in vocabulary_set:
                return stem, f"lemma:{word}→{stem}"
    
    # 5. Fuzzy match - find closest word using difflib
    from difflib import get_close_matches
    matches = get_close_matches(word, vocabulary_set, n=1, cutoff=0.75)
    if matches:
        return matches[0], f"fuzzy:{word}→{matches[0]}"
    
    # 6. Nothing found
    return None, "unknown"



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

        # ━━ PREMIUM COLOR PALETTE ━━
        self.C = {
            # Background (pure #0c0e15 to blend completely seamlessly into React canvas)
            "bg_top":       (21, 14, 12),       # #0c0e15 BGR
            "bg_bottom":    (21, 14, 12),       # #0c0e15 BGR
            "grid":         (21, 14, 12),

            # Body (soft silver/steel tones)
            "torso":        (80, 70, 55),
            "torso_edge":   (100, 90, 75),
            "limb":         (180, 170, 155),
            "limb_lower":   (155, 145, 130),
            "joint":        (200, 195, 185),

            # Head (light mannequin)
            "head_fill":    (185, 180, 170),
            "head_outline": (140, 135, 125),
            "head_guide":   (160, 155, 145),

            # Hands — vivid accent colors for visibility
            "hand_left":    (255, 166, 77),      # #4DA6FF bright blue (BGR)
            "hand_right":   (102, 179, 255),      # #FFB366 warm orange (BGR)

            # Glow colors (softer versions of hand colors)
            "glow_left":    (255, 166, 77),       # blue glow
            "glow_right":   (102, 179, 255),       # orange glow

            # UI (clean, high-contrast)
            "ui_accent":    (255, 166, 77),       # accent blue
            "ui_bg":        (30, 22, 15),
            "ui_text":      (246, 244, 243),      # #F3F4F6 BGR
            "ui_dim":       (175, 163, 156),      # #9CA3AF BGR
            "ui_progress":  (255, 166, 77),       # accent blue
            "ui_bar_bg":    (55, 42, 30),
            "ui_border":    (70, 55, 40),
            "ui_success":   (94, 197, 34),         # #22C55E BGR
        }

        self.start_time = time.time()
        self.word_to_videos = {}
        # Setup video extractor (fast mode and skip 2 frames for 3x speedup)
        self.extractor = PoseExtractor(mode="fast", frame_skip=2)
        self.landmark_cache = {}

        # ━━ MOTION TRAIL STATE ━━
        from collections import deque
        self._trail_left_wrist = deque(maxlen=6)
        self._trail_right_wrist = deque(maxlen=6)
        self._trail_left_tips = {tip: deque(maxlen=5) for tip in HAND_FINGER_TIPS}
        self._trail_right_tips = {tip: deque(maxlen=5) for tip in HAND_FINGER_TIPS}

        # ━━ AMBIENT PARTICLES ━━
        self.particles = []
        import random
        for _ in range(40):
            x = random.randint(0, self.width)
            y = random.randint(0, self.height)
            vx = random.uniform(-0.5, 0.5)
            vy = random.uniform(-1.0, 0.5)
            size = random.uniform(1, 3)
            alpha = random.uniform(0.1, 0.4)
            self.particles.append([x, y, vx, vy, size, alpha])

        self._build_video_mapping()
        self._create_bg()

    # ── Background ──

    def _create_bg(self):
        self.bg = np.zeros((self.height, self.width, 3), dtype=np.uint8)
        self.bg[:] = self.C["bg_top"]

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
                self.word_to_videos[gloss].append({
                    "path": matched,
                    "url": url,
                    "video_id": video_id,
                    "start": inst.get("frame_start", 1),
                    "end": inst.get("frame_end", -1)
                })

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

        # Only evaluate the most recently recorded batch (last 15 clips)
        # Because data_collector appends clips (e.g. having 30+ clips),
        # an old erratic clip might mathematically score higher than the new smooth ones.
        clips = clips[-15:]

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

        return best_clip

    def _check_sfix_landmarks(self, word):
        """
        Check for perfectly recorded independent clips in sfix_data directory.
        Used exclusively for animating the avatar, bypassing all ML data.
        """
        sfix_dir = PROCESSED_DIR / "sfix_data" / word
        if not sfix_dir.exists():
            return None

        clips = sorted(sfix_dir.glob("clip_*.npy"))
        if not clips:
            return None

        try:
            # SFIX recorder only ever records 1 perfect clip at a time.
            data = np.load(clips[0])
            if data.shape == (SEQUENCE_LENGTH, FEATURE_DIM):
                logger.info(f"Loaded SFIX clip for '{word}'")
                return data
        except Exception as e:
            logger.warning(f"Failed to load SFIX clip for {word}: {e}")
            
        return None
        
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
            logger.info(f"* Fixed permanently: {added}")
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

    # ─── SFIX Management ───
    SFIXED_WORDS_FILE = PROCESSED_DIR / "sfixed_words.json"

    def _load_sfixed_words(self):
        """Load the set of permanently SFIXED words."""
        if self.SFIXED_WORDS_FILE.exists():
            try:
                with open(self.SFIXED_WORDS_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                return set(data.get("sfixed", []))
            except Exception:
                return set()
        return set()

    def _save_sfixed_words(self, sfixed_set):
        with open(self.SFIXED_WORDS_FILE, "w", encoding="utf-8") as f:
            json.dump({"sfixed": sorted(sfixed_set)}, f, indent=2)

    def sfix_words(self, words):
        """Permanently mark words to always use sfix_data."""
        sfixed = self._load_sfixed_words()
        added = []
        failed = []

        for word in words:
            word = word.lower().strip()
            # Verify sfix_data actually exists for this word
            sfix_data = self._check_sfix_landmarks(word)
            if sfix_data is not None:
                sfixed.add(word)
                added.append(word)
                if word in self.landmark_cache:
                    del self.landmark_cache[word]
            else:
                failed.append(word)

        self._save_sfixed_words(sfixed)

        if added:
            logger.info(f"* SFIXED permanently: {added}")
        if failed:
            logger.warning(f"✘ No sfix_data found for: {failed} (record them using sfix_recorder.py)")

        return added, failed

    def unsfix_words(self, words):
        """Remove permanent sfix."""
        sfixed = self._load_sfixed_words()
        removed = []

        for word in words:
            word = word.lower().strip()
            if word in sfixed:
                sfixed.discard(word)
                removed.append(word)
                if word in self.landmark_cache:
                    del self.landmark_cache[word]

        self._save_sfixed_words(sfixed)

        if removed:
            logger.info(f"Un-SFIXED: {removed}")

        return removed

    def is_fixed(self, word):
        """Check if a word is permanently fixed to my_data."""
        return word.lower().strip() in self._load_fixed_words()
        
    def is_sfixed(self, word):
        """Check if a word is permanently SFIXED to sfix_data."""
        return word.lower().strip() in self._load_sfixed_words()


    def get_landmarks_for_word(self, word, force_my_data=False):
        word = word.lower().strip()

        permanently_sfixed = self.is_sfixed(word)
        permanently_fixed = self.is_fixed(word)
        use_my_data = force_my_data or permanently_fixed

        # 1. In-memory cache (skip if forcing reload)
        if word in self.landmark_cache and not force_my_data:
            return self.landmark_cache[word]

        # 1.5 ★ SFIXED — Highest priority (Independent Avatar Data)
        if permanently_sfixed:
            sfix_data = self._check_sfix_landmarks(word)
            if sfix_data is not None:
                sfix_data = self._stabilize_idle_arm(sfix_data)
                sfix_data = self._add_hand_fadeout(sfix_data)
                self.landmark_cache[word] = sfix_data
                logger.info(f"Using SPECIAL SFIX recording for '{word}'")
                return sfix_data
            else:
                logger.warning(f"'{word}' is SFIXED but sfix_data missing! Falling back...")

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
            vid_info = videos[0]
            video_path = vid_info.get("path")
            frame_start = vid_info.get("start", 1)
            frame_end = vid_info.get("end", -1)
            
            if video_path is None or not video_path.exists():
                url = vid_info.get("url")
                video_id = vid_info.get("video_id", "unknown")
                if url:
                    try:
                        import yt_dlp
                        logger.info(f"Downloading video for '{word}' from {url}...")
                        out_path = RAW_VIDEO_DIR / f"{video_id}.mp4"
                        ydl_opts = {
                            'format': 'worstvideo[ext=mp4]/worstvideo/worst',
                            'outtmpl': str(out_path),
                            'quiet': True,
                            'no_warnings': True,
                            'noplaylist': True,
                            'nocheckcertificate': True,
                        }
                        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                            ydl.download([url])
                        video_path = out_path
                    except ImportError:
                        logger.warning(f"yt_dlp not installed — cannot download video for '{word}'")
                    except Exception as e:
                        logger.error(f"Failed to download video: {e}")

            if video_path and video_path.exists():
                try:
                    logger.info(f"Extracting WLASL video for '{word}'... (this may take a few seconds)")
                    self.extractor.start()
                    landmarks = self.extractor.process_video(video_path, frame_start=frame_start, frame_end=frame_end)
                    self.extractor.stop()
                    if landmarks is not None:
                        self.landmark_cache[word] = landmarks
                        save_dir = PROCESSED_DIR / "landmarks" / word
                        save_dir.mkdir(parents=True, exist_ok=True)
                        np.save(save_dir / f"{video_path.stem}.npy", landmarks)
                        return landmarks
                except Exception as e:
                    logger.error(f"Failed to process video: {e}")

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

        self._draw_ground_shadow(frame, pts, scale)
        self._draw_torso(frame, pts, scale, t)
        self._draw_limbs(frame, pts, scale, t)
        self._draw_joints(frame, pts, scale, t)
        self._draw_head(frame, pts, scale, t)

        return frame, pts

    # ────────────────────────────────────────
    # DRAW: GROUND SHADOW
    # ────────────────────────────────────────

    def _draw_ground_shadow(self, frame, pts, scale):
        """Soft ellipse shadow beneath avatar feet."""
        if len(pts) < 29:
            return
        ankle_l, ankle_r = pts[27], pts[28]
        if not (self._valid(ankle_l) and self._valid(ankle_r)):
            return

        # Shadow center: midpoint of ankles, pushed slightly below
        cx = (ankle_l[0] + ankle_r[0]) // 2
        cy = max(ankle_l[1], ankle_r[1]) + int(14 * scale)
        cy = min(cy, self.height - 10)

        # Shadow size — wider and slightly taller for visibility
        rx = max(int(abs(ankle_r[0] - ankle_l[0]) * 1.3), 55)
        ry = max(int(10 * scale), 6)

        # Fast shadow: 3 layered ellipses instead of an expensive 51x51 GaussianBlur
        shadow = np.zeros_like(frame)
        cv2.ellipse(shadow, (cx, cy), (rx, ry), 0, 0, 360, (50, 45, 35), -1, cv2.LINE_AA)
        cv2.ellipse(shadow, (cx, cy), (int(rx*0.8), int(ry*0.8)), 0, 0, 360, (65, 55, 45), -1, cv2.LINE_AA)
        cv2.ellipse(shadow, (cx, cy), (int(rx*0.5), int(ry*0.5)), 0, 0, 360, (80, 70, 55), -1, cv2.LINE_AA)
        cv2.addWeighted(frame, 1.0, shadow, 0.6, 0, frame)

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
    # DRAW: GLOW (single-pass, GPU-friendly)
    # ────────────────────────────────────────

    def _draw_hand_glow(self, frame, glow_points, color, radius=25, intensity=0.35):
        """
        Draw soft glow behind multiple points using ONE blur pass.
        Instead of per-layer frame.copy(), we:
          1. Paint bright circles on a black canvas
          2. GaussianBlur the canvas (soft spread)
          3. Blend it onto the frame ONCE
        """
        if not glow_points:
            return
        # Fast glow: Layered circles instead of expensive full-screen GaussianBlur
        canvas = np.zeros_like(frame)
        for pt, r in glow_points:
            if self._valid(pt):
                cv2.circle(canvas, pt, r, color, -1, cv2.LINE_AA)
                cv2.circle(canvas, pt, int(r*0.7), color, -1, cv2.LINE_AA)
                cv2.circle(canvas, pt, int(r*0.4), color, -1, cv2.LINE_AA)
                
        # Single blend onto frame
        cv2.addWeighted(frame, 1.0, canvas, intensity, 0, frame)

    # ────────────────────────────────────────
    # DRAW: MOTION TRAILS (lightweight)
    # ────────────────────────────────────────

    def _draw_motion_trails(self, frame, trail_deque, color):
        """Draw fading trail using color interpolation — no frame.copy()."""
        trail = list(trail_deque)
        n = len(trail)
        if n < 2:
            return
        bg = self.C["bg_top"]
        for i in range(1, n):
            frac = i / n  # 0 = oldest, 1 = newest
            # Fade color toward background
            fc = tuple(int(bg[c] * (1 - frac) + color[c] * frac) for c in range(3))
            thickness = max(1, int(2 * frac))
            cv2.line(frame, trail[i - 1], trail[i], fc, thickness, cv2.LINE_AA)

    def _update_trails(self, pts, is_left):
        """Store current wrist + fingertip positions for motion trails."""
        wrist_pt = pts[0]
        trail_wrist = self._trail_left_wrist if is_left else self._trail_right_wrist
        trail_tips = self._trail_left_tips if is_left else self._trail_right_tips

        if self._valid(wrist_pt):
            trail_wrist.append(wrist_pt)

        for tip_idx in HAND_FINGER_TIPS:
            if tip_idx < len(pts) and self._valid(pts[tip_idx]):
                trail_tips[tip_idx].append(pts[tip_idx])

    def _clear_trails(self):
        """Clear all motion trails (call between words/transitions)."""
        self._trail_left_wrist.clear()
        self._trail_right_wrist.clear()
        for d in self._trail_left_tips.values():
            d.clear()
        for d in self._trail_right_tips.values():
            d.clear()

    # ────────────────────────────────────────
    # DRAW: HAND (enhanced with glow + trails)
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

        glow_color = self.C["glow_left"] if is_left else self.C["glow_right"]

        # ── Glow: collect points, one single blur pass ──
        glow_pts = []
        if self._valid(pts[0]):
            glow_pts.append((pts[0], 18))  # wrist — larger glow
        for tip in HAND_FINGER_TIPS:
            if tip < len(pts) and self._valid(pts[tip]):
                glow_pts.append((pts[tip], 10))  # fingertips — smaller glow
        self._draw_hand_glow(frame, glow_pts, glow_color, radius=15, intensity=0.25)

        # ── Motion trails (lightweight) ──
        self._update_trails(pts, is_left)
        trail_color = tuple(max(0, min(255, int(c * 0.5))) for c in glow_color)
        trail_wrist = self._trail_left_wrist if is_left else self._trail_right_wrist
        self._draw_motion_trails(frame, trail_wrist, trail_color)
        # Only draw wrist trails — fingertip trails were too noisy

        # ── Palm fill ──
        palm = [pts[i] for i in HAND_PALM_INDICES
                if i < len(pts) and self._valid(pts[i])]
        if len(palm) >= 3:
            filled_poly_alpha(frame, palm, darken(hc, 60), alpha=0.40)

        # ── Finger connections ──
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

        # ── Joints (enhanced) ──
        for i, pt in enumerate(pts):
            if not self._valid(pt):
                continue
            if i == 0:
                aa_circle(frame, pt, 5, bc, -1)
                aa_circle(frame, pt, 5, dc, 1)
            elif i in HAND_FINGER_TIPS:
                aa_circle(frame, pt, 5, brighten(bc, 20), -1)
                aa_circle(frame, pt, 6, darken(bc, 10), 1)
            else:
                aa_circle(frame, pt, 2, hc, -1)

        return frame
        # ────────────────────────────────────────
    # UI: HEADER BAR
    # ────────────────────────────────────────

    def _draw_ui_header(self, frame, word, word_idx=0, total_words=1):
        font = cv2.FONT_HERSHEY_SIMPLEX

        # ── 1. Left: Icon and Title ──
        # Icon Box (Glassmorphism)
        icon_x, icon_y = 24, 20
        icon_w, icon_h = 36, 36
        rounded_rect(frame, (icon_x, icon_y), (icon_x + icon_w, icon_y + icon_h), self.C["ui_accent"], radius=8, thickness=-1, alpha=0.15)
        rounded_rect(frame, (icon_x, icon_y), (icon_x + icon_w, icon_y + icon_h), self.C["ui_accent"], radius=8, thickness=1, alpha=0.6)
        
        # Tiny Skeleton Icon inside the box
        cx, cy = icon_x + 18, icon_y + 18
        # Head
        cv2.circle(frame, (cx, cy - 6), 3, self.C["ui_accent"], 1, cv2.LINE_AA)
        # Spine
        cv2.line(frame, (cx, cy - 3), (cx, cy + 5), self.C["ui_accent"], 1, cv2.LINE_AA)
        # Arms (raised slightly)
        cv2.line(frame, (cx, cy - 1), (cx - 6, cy + 2), self.C["ui_accent"], 1, cv2.LINE_AA)
        cv2.line(frame, (cx, cy - 1), (cx + 6, cy + 2), self.C["ui_accent"], 1, cv2.LINE_AA)
        # Legs
        cv2.line(frame, (cx, cy + 5), (cx - 4, cy + 12), self.C["ui_accent"], 1, cv2.LINE_AA)
        cv2.line(frame, (cx, cy + 5), (cx + 4, cy + 12), self.C["ui_accent"], 1, cv2.LINE_AA)

        # Title and Subtitle matching the site
        title = "Arabic SignAI"
        subtitle = "Real-time 3D Avatar Rendering"
        
        text_x = icon_x + icon_w + 14
        cv2.putText(frame, title, (text_x, 34), font, 0.6, self.C["ui_text"], 2, cv2.LINE_AA)
        cv2.putText(frame, subtitle, (text_x, 52), font, 0.35, self.C["ui_dim"], 1, cv2.LINE_AA)

        # Bottom Right: Current Word
        word_display = word.upper() if word else "..."
        (tw_word, th_word), _ = cv2.getTextSize(word_display, font, 1.0, 2)
        
        pad_x_w, pad_y_w = 20, 12
        bx_w_w = tw_word + (pad_x_w * 2)
        bx_h_w = th_word + (pad_y_w * 2)
        
        # Position at bottom right, above the progress bar
        bx1_w = self.width - bx_w_w - 24
        by2_w = self.height - 45
        by1_w = by2_w - bx_h_w
        bx2_w = bx1_w + bx_w_w
        
        # Glass card background
        rounded_rect(frame, (bx1_w, by1_w), (bx2_w, by2_w), self.C["ui_bg"], radius=8, thickness=-1, alpha=0.5)
        rounded_rect(frame, (bx1_w, by1_w), (bx2_w, by2_w), self.C["ui_border"], radius=8, thickness=1)
        
        text_cx_w = bx1_w + pad_x_w
        text_cy_w = by1_w + pad_y_w + th_word
        cv2.putText(frame, word_display, (text_cx_w, text_cy_w), font, 1.0, self.C["ui_text"], 2, cv2.LINE_AA)

        # ── 3. Right: Progress Counter Glass Card ──
        counter = f"{word_idx + 1} / {total_words}"
        (tw_c, th_c), _ = cv2.getTextSize(counter, font, 0.5, 1)
        
        pad_x, pad_y = 16, 10
        bx_w = tw_c + (pad_x * 2)
        bx_h = th_c + (pad_y * 2)
        bx1 = self.width - bx_w - 24
        by1 = 20
        bx2, by2 = bx1 + bx_w, by1 + bx_h
        
        # Glass card background
        rounded_rect(frame, (bx1, by1), (bx2, by2), self.C["ui_bg"], radius=8, thickness=-1, alpha=0.5)
        rounded_rect(frame, (bx1, by1), (bx2, by2), self.C["ui_border"], radius=8, thickness=1)
        
        text_cx = bx1 + pad_x
        text_cy = by1 + pad_y + th_c
        cv2.putText(frame, counter, (text_cx, text_cy), font, 0.5, self.C["ui_accent"], 1, cv2.LINE_AA)

    # ────────────────────────────────────────
    # UI: PROGRESS BAR
    # ────────────────────────────────────────

    def _draw_ui_progress(self, frame, progress, label=""):
        bar_y = self.height - 40
        bar_h = 3  # Very thin premium line
        margin = 32

        # 1. Background line
        rounded_rect(frame,
                     (margin, bar_y),
                     (self.width - margin, bar_y + bar_h),
                     self.C["ui_bar_bg"], radius=1, thickness=-1)

        fill_w = int((self.width - 2 * margin) * np.clip(progress, 0, 1))
        if fill_w > 0:
            pc = self.C["ui_progress"]
            
            # 2. Glowing fill line
            # We draw a thicker, lower-alpha line behind the main fill to create a glow
            rounded_rect(frame, (margin, bar_y - 1), (margin + fill_w, bar_y + bar_h + 1), pc, radius=2, thickness=-1, alpha=0.3)
            rounded_rect(frame, (margin, bar_y), (margin + fill_w, bar_y + bar_h), pc, radius=1, thickness=-1)
            
            # 3. Animated Indicator Node
            tip_x = margin + fill_w
            tip_y = bar_y + bar_h // 2
            
            import time
            pulse = (math.sin(time.time() * 8) + 1) / 2 # Fast subtle pulse for indicator
            glow_radius = int(6 + 3 * pulse)
            
            glow_color = darken(pc, 60)
            aa_circle(frame, (tip_x, tip_y), glow_radius, glow_color, -1) # Glow aura
            aa_circle(frame, (tip_x, tip_y), 4, pc, -1) # Core dot
            aa_circle(frame, (tip_x, tip_y), 4, brighten(pc, 50), 1) # Crisp edge
            
            # 4. Floating Percentage Text
            perc_text = f"{int(progress * 100)}%"
            font = cv2.FONT_HERSHEY_SIMPLEX
            (tw_p, th_p), _ = cv2.getTextSize(perc_text, font, 0.4, 1)
            
            text_x = tip_x - (tw_p // 2)
            # Ensure text doesn't go off-screen on the left/right
            text_x = max(margin, min(text_x, self.width - margin - tw_p))
            text_y = bar_y - 12
            
            cv2.putText(frame, perc_text, (text_x, text_y), font, 0.4, self.C["ui_text"], 1, cv2.LINE_AA)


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

    def _draw_ambient_particles(self, frame):
        for p in self.particles:
            x, y, vx, vy, size, alpha = p
            
            # Update position
            p[0] += vx
            p[1] += vy
            
            # Wrap around screen
            if p[0] < 0: p[0] = self.width
            elif p[0] > self.width: p[0] = 0
            if p[1] < 0: p[1] = self.height
            elif p[1] > self.height: p[1] = 0
            
            # Draw particle (simulate alpha using a dark color)
            intensity = int(255 * alpha)
            color = (intensity, intensity + 5, intensity + 15)
            aa_circle(frame, (int(p[0]), int(p[1])), int(size), color, -1)

    def render_frame(self, landmarks_flat, word="", word_idx=0, total_words=1,
                     frame_progress=0.0, sentence_words=None, actual_fps=30):
        t = self._t()

        # Normalize (handles its own clamping)
        landmarks_flat = self._normalize_landmarks(landmarks_flat)

        frame = self.bg.copy()
        # self._draw_ambient_particles(frame) # Disabled for clean blending

        pose       = landmarks_flat[:99].reshape(33, 3)
        left_hand  = landmarks_flat[99:162].reshape(21, 3)
        right_hand = landmarks_flat[162:225].reshape(21, 3)

        frame, body_pts = self._draw_body(frame, pose, t)
        frame = self._draw_hand(frame, left_hand,  self.C["hand_left"],  True,  t)
        frame = self._draw_hand(frame, right_hand, self.C["hand_right"], False, t)

        # UI elements disabled for pure skeleton rendering
        # self._draw_ui_header(frame, word, word_idx, total_words)
        # if sentence_words and len(sentence_words) > 1:
        #     self._draw_ui_sentence(frame, sentence_words, word_idx)
        # self._draw_ui_progress(frame, frame_progress)
        # self._draw_ui_fps(frame, actual_fps)
        # self._draw_ui_legend(frame)

        return frame

    # ────────────────────────────────────────
    # ANIMATE: SINGLE WORD
    # ────────────────────────────────────────

    def animate_word(self, word, window_name="Sign Avatar", force_my_data=False):
        self._clear_trails()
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

    def animate_sentence(self, english_words, arabic_words=None, window_name="Sign Avatar", force_my_data=False, output_path=None, output_frames_dir=None):
        valid_words = []
        valid_arabic_words = []
        valid_landmarks = []
        self._word_mappings = []  # Track how each word was resolved
        
        # Build vocabulary set — only words that can actually render
        vocab_set = set(self._load_fixed_words())
        landmarks_dir = PROCESSED_DIR / "landmarks"
        if landmarks_dir.exists():
            for d in landmarks_dir.iterdir():
                if d.is_dir() and any(d.glob("*.npy")):
                    vocab_set.add(d.name)
        for w, vids in self.word_to_videos.items():
            for v in vids:
                p = v.get("path")
                if p and p.exists():
                    vocab_set.add(w)
                elif "aslbricks" in v.get("url", ""):
                    vocab_set.add(w)
                break
        
        for i, word in enumerate(english_words):
            # First try exact match
            landmarks = self.get_landmarks_for_word(word, force_my_data=force_my_data)
            if landmarks is not None:
                valid_words.append(word)
                if arabic_words and i < len(arabic_words):
                    valid_arabic_words.append(arabic_words[i])
                else:
                    valid_arabic_words.append(word)
                valid_landmarks.append(landmarks)
                self._word_mappings.append({"original": word, "resolved": word, "type": "exact"})
            else:
                # Smart resolution
                resolved, mapping_type = resolve_word(word, vocab_set)
                if resolved is None:
                    if mapping_type == "stop":
                        logger.info(f"ASL skip: '{word}' (function word)")
                        self._word_mappings.append({"original": word, "resolved": None, "type": "stop"})
                    else:
                        logger.info(f"No match: '{word}'")
                        self._word_mappings.append({"original": word, "resolved": None, "type": "unknown"})
                else:
                    # Try to get landmarks for the resolved word
                    resolved_landmarks = self.get_landmarks_for_word(resolved, force_my_data=force_my_data)
                    if resolved_landmarks is not None:
                        logger.info(f"Resolved: '{word}' → '{resolved}' ({mapping_type})")
                        valid_words.append(resolved)
                        if arabic_words and i < len(arabic_words):
                            valid_arabic_words.append(arabic_words[i])
                        else:
                            valid_arabic_words.append(resolved)
                        valid_landmarks.append(resolved_landmarks)
                        self._word_mappings.append({"original": word, "resolved": resolved, "type": mapping_type})
                    else:
                        logger.info(f"No data for resolved: '{word}' → '{resolved}'")
                        self._word_mappings.append({"original": word, "resolved": resolved, "type": "no_data"})

        if not valid_words:
            return

        print(f"> Animating: {' -> '.join(valid_words)}")

        prev_landmarks = None
        delay = max(1, int(1000 / self.fps))
        prev_time = time.time()
        actual_fps = float(self.fps)

        writer = None
        frame_idx = 0
        if output_frames_dir:
            import os
            os.makedirs(output_frames_dir, exist_ok=True)
        elif output_path:
            fourcc = cv2.VideoWriter_fourcc(*'mp4v')
            writer = cv2.VideoWriter(output_path, fourcc, self.fps, (self.width, self.height))

        # ── Collect rendered frames in memory for sprite sheet ──
        rendered_frames = []
        
        # ── Thread pool for async frame I/O ──
        from concurrent.futures import ThreadPoolExecutor
        io_pool = ThreadPoolExecutor(max_workers=4)
        io_futures = []
        
        def _encode_and_write(frame_data, path_str):
            """Encode frame as JPEG and write to disk (runs in thread)."""
            ok, buf = cv2.imencode('.jpg', frame_data, [cv2.IMWRITE_JPEG_QUALITY, 85])
            if ok:
                with open(path_str, 'wb') as f:
                    f.write(buf.tobytes())

        for word_idx, (word, landmarks) in enumerate(zip(valid_words, valid_landmarks)):

            # Clear trails between words
            self._clear_trails()

            # Bézier transition
            if prev_landmarks is not None and len(prev_landmarks) >= 1:
                trans = bezier_interpolate_landmarks(
                    prev_landmarks, landmarks, num_steps=6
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
                        total_words=len(valid_words),
                        frame_progress=0.0,
                        sentence_words=valid_words,
                        actual_fps=actual_fps,
                    )
                    if output_frames_dir:
                        io_futures.append(io_pool.submit(
                            _encode_and_write, frame.copy(),
                            f"{output_frames_dir}/{frame_idx:04d}.jpg"
                        ))
                        frame_idx += 1
                    elif writer:
                        writer.write(frame)
                    else:
                        cv2.imshow(window_name, frame)
                        if cv2.waitKey(delay) & 0xFF == ord('q'):
                            return

            # Filter out padding frames (all zeros)
            valid_frames = []
            for frame_data in landmarks:
                # Check if shoulders exist
                if np.abs(frame_data[:99].reshape(33, 3)[11:13, :2]).sum() > 0.01:
                    valid_frames.append(frame_data)
            
            if not valid_frames:
                logger.warning(f"Word '{word}' has no valid body landmarks. Skipping visualization.")
                continue

            # Play word
            for i in range(len(valid_frames)):
                now = time.time()
                dt = now - prev_time
                if dt > 0:
                    actual_fps = 0.9 * actual_fps + 0.1 / dt
                prev_time = now

                frame = self.render_frame(
                    valid_frames[i],
                    word=word,
                    word_idx=word_idx,
                    total_words=len(valid_words),
                    frame_progress=(i + 1) / len(valid_frames),
                    sentence_words=valid_words,
                    actual_fps=actual_fps,
                )
                if output_frames_dir:
                    rendered_frames.append(frame.copy())
                    frame_idx += 1
                elif writer:
                    writer.write(frame)
                else:
                    cv2.imshow(window_name, frame)
                    if cv2.waitKey(delay) & 0xFF == ord('q'):
                        return

            prev_landmarks = valid_frames
            if not output_frames_dir and not writer:
                time.sleep(0.05)

        if output_frames_dir:
            # Build sprite sheet directly from in-memory frames (no re-read from disk)
            sprite_cols = 6
            if rendered_frames:
                fh, fw = rendered_frames[0].shape[:2]
                n = len(rendered_frames)
                sprite_rows = (n + sprite_cols - 1) // sprite_cols
                sprite = np.zeros((fh * sprite_rows, fw * sprite_cols, 3), dtype=np.uint8)
                for si, sf in enumerate(rendered_frames):
                    r, c = divmod(si, sprite_cols)
                    sprite[r*fh:(r+1)*fh, c*fw:(c+1)*fw] = sf
                sprite_path = f"{output_frames_dir}/sprite.jpg"
                cv2.imwrite(sprite_path, sprite, [cv2.IMWRITE_JPEG_QUALITY, 80])
            else:
                fw, fh = self.width, self.height
            
            # Write manifest with sprite info
            manifest = {
                "fps": self.fps,
                "totalFrames": frame_idx,
                "words": valid_words,
                "arabic_words": valid_arabic_words,
                "frameWidth": fw if rendered_frames else self.width,
                "frameHeight": fh if rendered_frames else self.height,
                "spriteCols": sprite_cols,
            }
            with open(f"{output_frames_dir}/manifest.json", "w", encoding="utf-8") as mf:
                json.dump(manifest, mf, ensure_ascii=False)
            print(f"  Saved {frame_idx} frames + sprite to {output_frames_dir}")
        elif writer:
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
    parser.add_argument("--sfix", nargs="+", default=None,
                        help="Permanently use SPECIAL INDEPENDENT clips for these words. "
                             "e.g. --sfix hello water")
    parser.add_argument("--unsfix", nargs="+", default=None,
                        help="Remove special independent fix for these words.")
    parser.add_argument("--list-fixed", action="store_true",
                        help="Show all permanently fixed words")
    parser.add_argument("--status", nargs="*", default=None,
                        help="Check state of words (WLASL, FIXED, SFIXED). Use '--status all' to list everything.")
    parser.add_argument("--output", default=None,
                        help="Path to save MP4 video instead of displaying")
    parser.add_argument("--output-frames", default=None,
                        help="Directory to save individual JPEG frames")
    parser.add_argument("--daemon", action="store_true",
                        help="Run as a persistent JSON-RPC daemon over stdin/stdout")
    args = parser.parse_args()

    # ── Fix/Unfix commands (run and exit) ──

    if args.fix:
        animator = SignAnimator()
        added, failed = animator.fix_words(args.fix)
        print()
        if added:
            print(f"  * Permanently fixed: {', '.join(added)}")
            print(f"    These will ALWAYS use your recorded data now.")
        if failed:
            print(f"  ✘ No my_data for: {', '.join(failed)}")
            print(f"    Record them first: python sign_to_arabic/data_collector.py")
        print()

        # If --words also provided, continue to animate
        if not args.words:
            exit()

    if args.sfix:
        if 'animator' not in dir():
            animator = SignAnimator()
        added, failed = animator.sfix_words(args.sfix)
        print()
        if added:
            print(f"  * SPECIAL FIXED permanently: {', '.join(added)}")
            print(f"    These will ALWAYS use your independent sfix_data now.")
        if failed:
            print(f"  ✘ No sfix_data for: {', '.join(failed)}")
            print(f"    Record them first using: python sign_to_arabic/sfix_recorder.py")
        print()

        if not args.words and not args.unfix and not args.unsfix:
            exit()

    if args.unsfix:
        if 'animator' not in dir():
            animator = SignAnimator()
        removed = animator.unsfix_words(args.unsfix)
        print()
        if removed:
            print(f"  ↩ Removed special fix for: {', '.join(removed)}")
        else:
            print(f"  (none of those were special fixed)")
        print()

        if not args.words and not args.unfix:
            exit()

    if args.unfix:
        if 'animator' not in dir():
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

    if args.status is not None:
        animator = SignAnimator()
        sfixed = animator._load_sfixed_words()
        fixed = animator._load_fixed_words()
        all_words = list(set(animator.word_to_videos.keys()).union(fixed).union(sfixed))
        
        words_to_check = args.status
        if not words_to_check:
            # Print Summary
            print()
            print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
            print("  📊 Animator Word Status Summary")
            print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
            print(f"  [SFIXED] Independent Avatar Data : {len(sfixed)} words")
            print(f"  [FIXED]  ML My Data Priority   : {len(fixed)} words")
            print(f"  [WLASL]  Base Dataset Fallback : {len(all_words) - len(fixed) - len(sfixed)} words")
            print(f"  Total Known Words              : {len(all_words)} words")
            print("\n  Use '--status all' to list every word, or '--status hello' to check specific words.")
            print()
            exit()
            
        if "all" in [w.lower() for w in words_to_check]:
            words_to_check = all_words
            
        print()
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        print("  📊 Word Status Report")
        print("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
        for w in sorted(words_to_check):
            w = w.lower().strip()
            if w in sfixed:
                state = "[SFIXED] (Independent Avatar)"
            elif w in fixed:
                state = "[FIXED]  (ML My Data Priority)"
            elif w in all_words:
                state = "[WLASL]  (Base Dataset)"
            else:
                state = "[UNKNOWN] Not in vocabulary"
            print(f"  • {w:<15} : {state}")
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

        if len(args.words) == 1 and not args.output and not args.output_frames:
            w = args.words[0]
            print(f"▶ Animating: {w}")
            ok = animator.animate_word(w)
            print(f"  {'✔ Done' if ok else '✘ No data for: ' + w}")
        else:
            animator.animate_sentence(args.words, output_path=args.output, output_frames_dir=args.output_frames)

        if not args.output and not args.output_frames:
            cv2.destroyAllWindows()
        elif args.output:
            print(f"  ✔ Video saved to: {args.output}")
        print("\n✅ Complete!")

    # ── Daemon Mode ──
    elif args.daemon:
        import sys
        import json
        from arabic_to_sign.arabic_processor import ArabicProcessor
        
        print(json.dumps({"status": "ready", "message": "SignAnimator daemon started"}))
        sys.stdout.flush()
        
        animator = SignAnimator()
        processor = ArabicProcessor()
        
        # ── Build renderable vocab set ONCE at startup ──
        renderable_vocab = set(animator._load_fixed_words())
        _landmarks_dir = PROCESSED_DIR / "landmarks"
        if _landmarks_dir.exists():
            for _d in _landmarks_dir.iterdir():
                if _d.is_dir() and any(_d.glob("*.npy")):
                    renderable_vocab.add(_d.name)
        for _w, _vids in animator.word_to_videos.items():
            for _v in _vids:
                _p = _v.get("path")
                if _p and _p.exists():
                    renderable_vocab.add(_w)
                elif "aslbricks" in _v.get("url", ""):
                    renderable_vocab.add(_w)
                break
        logger.info(f"Renderable vocabulary: {len(renderable_vocab)} words")
        
        while True:
            try:
                raw_line = sys.stdin.buffer.readline()
                if not raw_line:
                    break
                line = raw_line.decode('utf-8')
            except Exception:
                continue

            line = line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
                sentence = req.get("sentence", "")
                words = req.get("words", [])
                output_frames_dir = req.get("output_frames_dir")
                
                english_words = []
                arabic_words = []
                
                if sentence:
                    # Process Arabic sentence
                    result = processor.process(sentence)
                    english_words = result["sign_words"]
                    # Get the original Arabic words for the ones we matched
                    for mapped in result["words"]:
                        if mapped["found"]:
                            arabic_words.append(mapped["arabic"])
                elif words:
                    english_words = words
                    arabic_words = words
                
                if english_words:
                    # ── Smart word resolution (using pre-built vocab) ──
                    vocab_set = renderable_vocab
                    
                    resolved_words = []
                    resolved_arabic = []
                    word_mappings = []
                    
                    for idx, word in enumerate(english_words):
                        resolved, mapping_type = resolve_word(word, vocab_set)
                        if resolved is not None:
                            resolved_words.append(resolved)
                            if arabic_words and idx < len(arabic_words):
                                resolved_arabic.append(arabic_words[idx])
                            else:
                                resolved_arabic.append(resolved)
                            word_mappings.append({"original": word, "resolved": resolved, "type": mapping_type})
                        else:
                            word_mappings.append({"original": word, "resolved": None, "type": mapping_type})
                    
                    if not resolved_words:
                        print(json.dumps({"status": "error", "message": "No signable words found", "word_mappings": word_mappings}))
                        sys.stdout.flush()
                        continue
                    
                    english_words = resolved_words
                    arabic_words = resolved_arabic
                    
                    if req.get("mode") == "landmarks":
                        all_structured_frames = []
                        prev_raw_frames = None
                        
                        for i, word in enumerate(english_words):
                            frames_raw = animator.get_landmarks_for_word(word)
                            if frames_raw is None or len(frames_raw) == 0:
                                continue
                            
                            if i > 0 and prev_raw_frames is not None:
                                interpolated = bezier_interpolate_landmarks(prev_raw_frames, frames_raw, num_steps=6)
                                for f in interpolated:
                                    norm_f = animator._normalize_landmarks(f)
                                    struct_f = {
                                        "pose": [{"x": float(norm_f[j]), "y": float(norm_f[j+1]), "z": float(norm_f[j+2])} for j in range(0, 33*3, 3)],
                                        "left_hand": [{"x": float(norm_f[j]), "y": float(norm_f[j+1]), "z": float(norm_f[j+2])} for j in range(33*3, 33*3 + 21*3, 3)],
                                        "right_hand": [{"x": float(norm_f[j]), "y": float(norm_f[j+1]), "z": float(norm_f[j+2])} for j in range(33*3 + 21*3, 33*3 + 21*3 + 21*3, 3)],
                                    }
                                    all_structured_frames.append(struct_f)
                            
                            prev_raw_frames = frames_raw
                            
                            for f in frames_raw:
                                norm_f = animator._normalize_landmarks(f)
                                struct_f = {
                                    "pose": [{"x": float(norm_f[j]), "y": float(norm_f[j+1]), "z": float(norm_f[j+2])} for j in range(0, 33*3, 3)],
                                    "left_hand": [{"x": float(norm_f[j]), "y": float(norm_f[j+1]), "z": float(norm_f[j+2])} for j in range(33*3, 33*3 + 21*3, 3)],
                                    "right_hand": [{"x": float(norm_f[j]), "y": float(norm_f[j+1]), "z": float(norm_f[j+2])} for j in range(33*3 + 21*3, 33*3 + 21*3 + 21*3, 3)],
                                }
                                all_structured_frames.append(struct_f)
                                
                        print(json.dumps({
                            "status": "ok",
                            "mode": "landmarks",
                            "fps": animator.fps,
                            "words": english_words,
                            "arabic_words": arabic_words,
                            "frames": all_structured_frames,
                            "word_mappings": word_mappings
                        }))
                        sys.stdout.flush()
                    else:
                        animator.animate_sentence(english_words, arabic_words=arabic_words, output_frames_dir=output_frames_dir)
                        # Check manifest
                        frames_saved = 0
                        manifest_fps = 30
                        if output_frames_dir and (Path(output_frames_dir) / "manifest.json").exists():
                            with open(Path(output_frames_dir) / "manifest.json", "r", encoding="utf-8") as f:
                                man = json.load(f)
                                frames_saved = man.get("totalFrames", 0)
                                manifest_fps = man.get("fps", 30)
                        
                        print(json.dumps({"status": "ok", "totalFrames": frames_saved, "fps": manifest_fps, "word_mappings": word_mappings}))
                        sys.stdout.flush()
                else:
                    print(json.dumps({"status": "error", "message": "No words provided"}))
            except Exception as e:
                import traceback
                print(json.dumps({"status": "error", "message": str(e), "traceback": traceback.format_exc()}))
            sys.stdout.flush()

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