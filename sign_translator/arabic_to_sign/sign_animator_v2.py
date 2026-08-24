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

# Map common words/slang to vocabulary words.
#
# Direction matters: the target must be the word that has a clip, not the more
# "proper" English. Several entries here used to point the wrong way — "bye" →
# "goodbye" and "mom" → "mother" both aimed at words with no clip, while the key
# itself was renderable. Exact-match runs before this map so those were harmless,
# but they helped nothing; the useful direction is the one written below.
SYNONYM_MAP = {
    # Greetings
    "hi": "hello", "hey": "hello", "yo": "hello", "sup": "hello",
    "goodbye": "bye", "cya": "bye", "later": "bye", "farewell": "bye",
    "thank": "thank you", "thanks": "thank you",
    # Common verbs
    "look": "see", "watch": "see", "stare": "see",
    "talk": "say", "speak": "say", "tell": "say",
    "grab": "take", "hold": "take", "catch": "take",
    "begin": "start",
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
    "shut": "close",
    "fix": "repair",
    "argue": "fight", "battle": "fight",
    # Common nouns
    "mother": "mom", "mommy": "mom", "mama": "mom", "mum": "mom", "mummy": "mom",
    "dad": "father", "daddy": "father", "papa": "father",
    "kid": "child", "kids": "child", "children": "child",
    "guy": "man", "dude": "man", "boy": "man",
    "woman": "girl", "lady": "girl",
    "house": "home",
    "job": "work",
    "drive": "car",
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
    "correct": "right", "wrong": "bad",
    # Informal
    "ok": "yes", "okay": "yes", "sure": "yes", "yep": "yes", "yeah": "yes", "yea": "yes",
    "nah": "no", "nope": "no",
    "gonna": "go",  # after contraction expansion
    "wanna": "want",
    "gotta": "need",
    "pls": "please", "plz": "please",
    # Time
    "now": "today",
    "evening": "night",
    "morning": "day",
}

# Shorthand that expands to SEVERAL signs.
# These cannot live in SYNONYM_MAP: resolve_word returns a single word, so a
# multi-word value there silently collapses to its first renderable part
# ("hru" -> "how", dropping "you"). Expansion happens before resolution.
MULTIWORD_EXPANSIONS = {
    "hru": ["how", "you"],
    "howru": ["how", "you"],
    "idk": ["no"],                 # "I don't know" — no clip for "know"
    "thx": ["thank you"],          # "thank you" is a single vocabulary entry
    "asap": ["fast"],
    "brb": ["come", "back"],
    "gm": ["good", "day"],
    "gn": ["good", "sleep"],       # no clip for "night"
}

# Suffixes to strip for lemmatization (order matters - longest first).
# Each entry is (suffix, replacement). A stem is only accepted if it exists in
# the vocabulary, so an over-eager rule costs nothing but a failed lookup.
#
# Deliberately absent:
#   ("king",""), ("ring",""), ("sing","") — no-ops that only re-tested the input
#   ("ting","te")                        — unreachable, ("ting","t") matches first
#   ("ment",""), ("ness",""), ("tion","") — noted as "too aggressive" and unused
LEMMA_SUFFIXES = [
    ("ying", "y"),     # trying → try
    ("ting", "t"),     # getting → get
    ("ning", "n"),     # running → run
    ("ming", "m"),     # swimming → swim
    ("ping", "p"),     # shopping → shop
    ("bing", "b"),     # grabbing → grab
    ("ding", "d"),     # adding → add
    ("ging", "g"),     # hugging → hug
    ("ving", "ve"),    # giving → give, having → have
    ("ling", "le"),    # handling → handle
    ("zing", "ze"),    # freezing → freeze
    ("cing", "ce"),    # dancing → dance
    ("ied", "y"),      # tried → try, cried → cry
    ("ing", ""),       # eating → eat, going → go
    ("able", ""),      # comfortable → comfort
    ("ies", "y"),      # babies → baby, tries → try
    ("ves", "fe"),     # wives → wife, knives → knife
    ("ses", "s"),      # buses → bus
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
    Map a natural English word onto the closest word in the ASL vocabulary.

    Returns (resolved_word_or_None, status, via) where:
      status ∈ {"exact", "synonym", "lemma", "fuzzy", "stop", "unknown"}
      via    is a short human-readable trace ("hi → hello") or None.

    The caller needs the status separately from the trace so the UI can colour
    each word by how confident the match was; the old single free-form string
    ("fuzzy:hi→hello") forced the frontend to parse it back apart.
    """
    word = (word or "").lower().strip()
    if not word:
        return None, "unknown", None

    # 1. Exact match
    if word in vocabulary_set:
        return word, "exact", None

    # 2. Words ASL drops (articles, auxiliaries, most prepositions)
    if word in ASL_STOP_WORDS:
        return None, "stop", None

    # 3. Synonym map
    if word in SYNONYM_MAP:
        target = SYNONYM_MAP[word]
        if target in vocabulary_set:
            return target, "synonym", f"{word} → {target}"
        # Target itself isn't renderable; fall through to the remaining
        # strategies rather than returning a word that cannot animate.

    # 4. Lemmatisation — strip inflectional suffixes
    for suffix, replacement in LEMMA_SUFFIXES:
        if word.endswith(suffix) and len(word) > len(suffix) + 1:
            stem = word[:-len(suffix)] + replacement
            if stem in vocabulary_set:
                return stem, "lemma", f"{word} → {stem}"

    # 5. Fuzzy match. Sort the candidates so ties resolve identically on every
    #    run — passing a set here made the winner depend on hash ordering.
    from difflib import get_close_matches
    matches = get_close_matches(word, sorted(vocabulary_set), n=1, cutoff=0.75)
    if matches:
        return matches[0], "fuzzy", f"{word} → {matches[0]}"

    return None, "unknown", None


def segment_token(token, vocabulary_set, max_pieces=4):
    """
    Split a run-together token into vocabulary words: "hihowru" → ["hi","how","ru"].

    Greedy-longest-first over a dynamic-programming split, and deliberately
    all-or-nothing: a split is only returned when EVERY piece resolves. Without
    that guard an ordinary unknown word gets shredded into syllables that happen
    to be words ("banana" → "ban"+"ana"), which is worse than reporting it
    unknown. Returns None when no clean split exists.
    """
    token = (token or "").lower().strip()
    if not token.isalpha() or len(token) < 4:
        return None

    def resolvable(piece):
        if len(piece) < 2:
            # One letter is normally a fragment, not a word. "i" is the exception
            # that matters — without it "iwantwater" cannot split at all — and it
            # is capped at one occurrence below so a token cannot be shredded
            # into a string of single letters (the alphabet is in the vocabulary).
            return piece == "i" and piece in vocabulary_set
        if piece in MULTIWORD_EXPANSIONS:
            return True
        resolved, status, _ = resolve_word(piece, vocabulary_set)
        # Fuzzy matches are too loose to trust inside a segmentation — a 2-letter
        # fragment would "resolve" to almost anything.
        return resolved is not None and status in ("exact", "synonym", "lemma")

    n = len(token)
    # best[i] = shortest list of pieces covering token[i:], or None
    best = [None] * (n + 1)
    best[n] = []
    for i in range(n - 1, -1, -1):
        for j in range(n, i, -1):          # longest piece first
            piece = token[i:j]
            if best[j] is None or not resolvable(piece):
                continue
            candidate = [piece] + best[j]
            if len(candidate) > max_pieces:
                continue
            if sum(1 for p in candidate if len(p) < 2) > 1:
                continue
            if best[i] is None or len(candidate) < len(best[i]):
                best[i] = candidate

    pieces = best[0]
    if not pieces or len(pieces) < 2:
        return None
    return pieces


def expand_tokens(tokens, vocabulary_set):
    """
    Pre-resolution token pass. Produces (english_token, source_token, via) triples.

    Handles the two cases a 1:1 word map cannot:
      • shorthand standing for several signs   ("hru"     → how, you)
      • run-together input                     ("hihowru" → hi, how, ru)

    Everything else passes straight through untouched.
    """
    out = []
    for tok in tokens:
        low = (tok or "").lower().strip()
        if not low:
            continue

        if low in MULTIWORD_EXPANSIONS:
            parts = MULTIWORD_EXPANSIONS[low]
            for p in parts:
                out.append((p, tok, f"{low} → {' '.join(parts)}"))
            continue

        if low in vocabulary_set or low in ASL_STOP_WORDS or low in SYNONYM_MAP:
            out.append((low, tok, None))
            continue

        pieces = segment_token(low, vocabulary_set)
        if pieces:
            for p in pieces:
                if p in MULTIWORD_EXPANSIONS:
                    for q in MULTIWORD_EXPANSIONS[p]:
                        out.append((q, tok, f"{low} → {' '.join(pieces)}"))
                else:
                    out.append((p, tok, f"{low} → {' '.join(pieces)}"))
            continue

        out.append((low, tok, None))
    return out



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
# FRAME QUALITY HELPERS
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

# Number of Bézier steps inserted between two consecutive words.
# Used by both render paths so word_boundaries always match reality.
TRANSITION_STEPS = 6

# Landmark block offsets: pose 33*3, left hand 21*3, right hand 21*3
POSE_SLICE = slice(0, 99)
LEFT_HAND_SLICE = slice(99, 162)
RIGHT_HAND_SLICE = slice(162, 225)

# Pose indices
SHOULDER_IDX = [11, 12]
ARM_IDX = [13, 14, 15, 16]   # elbows + wrists


def frame_has_shoulders(frame, eps=0.01):
    """Both shoulders detected (x,y non-zero)."""
    pose = frame[POSE_SLICE].reshape(33, 3)
    return float(np.abs(pose[SHOULDER_IDX, :2]).sum()) > eps


def frame_has_arms(frame, eps=0.01):
    """Any elbow/wrist detected — proves an upper body, not just a torso blob."""
    pose = frame[POSE_SLICE].reshape(33, 3)
    return float(np.abs(pose[ARM_IDX, :2]).sum()) > eps


def hand_present(frame, side, eps=0.001):
    """True when the given hand block carries real coordinates."""
    sl = LEFT_HAND_SLICE if side == "left" else RIGHT_HAND_SLICE
    return float(np.mean(np.abs(frame[sl]))) > eps


def is_valid_frame(frame):
    """
    A frame is renderable when the shoulders anchor it AND there is at least
    one arm or one hand to draw.

    The old check tested shoulders only, which let torso-only padding frames
    through (and the landmarks render path had no check at all). Those frames
    are the ones that read as a blank/ghost pose at the end of a word.
    """
    if frame is None:
        return False
    if not frame_has_shoulders(frame):
        return False
    return (
        frame_has_arms(frame)
        or hand_present(frame, "left")
        or hand_present(frame, "right")
    )


def trim_and_repair_frames(frames):
    """
    Clean a single word's clip:
      1. drop invalid frames at the head and tail (real padding),
      2. rebuild invalid frames in the interior by linear interpolation
         between the nearest valid neighbours.

    Interior frames are repaired rather than dropped so the sign keeps its
    timing — dropping mid-clip frames makes the motion jump.
    Returns a list of float32 frames (possibly empty).
    """
    if frames is None or len(frames) == 0:
        return []

    arr = [np.asarray(f, dtype=np.float32) for f in frames]
    flags = [is_valid_frame(f) for f in arr]

    if not any(flags):
        return []

    first = flags.index(True)
    last = len(flags) - 1 - flags[::-1].index(True)
    arr = arr[first:last + 1]
    flags = flags[first:last + 1]

    # Repair interior holes (head/tail are valid by construction now)
    i = 0
    while i < len(flags):
        if flags[i]:
            i += 1
            continue
        gap_start = i
        while i < len(flags) and not flags[i]:
            i += 1
        gap_end = i  # first valid index after the hole
        before = arr[gap_start - 1]
        after = arr[gap_end]
        span = gap_end - gap_start + 1
        for k in range(gap_start, gap_end):
            t = (k - gap_start + 1) / span
            arr[k] = (before * (1.0 - t) + after * t).astype(np.float32)
            flags[k] = True

    return arr


def interpolate_hand_gaps(frames, max_gap=6):
    """
    Repair short MediaPipe hand-tracking dropouts (Problem 9).

    A hand that vanishes mid-sign is a tracking failure, not choreography — it
    reads as a flicker. Linearly interpolate those blocks from the surrounding
    frames.

    max_gap is 6 (200ms at 30fps) on measured evidence: across the 216 cached
    words' selected clips there are 240 interior dropouts of 1-2 frames, 44 of
    3-6, and 14 longer. Six covers all but those 14 while only ever guessing a
    fifth of a second of a trajectory whose endpoints are both known. The long
    ones are left alone deliberately — a hand missing for a third of the sign
    has no trajectory to guess, and the renderer skips it rather than drawing it
    collapsed at the origin.

    Leading and trailing runs are held from the nearest tracked frame instead of
    interpolated, and only when that hand is tracked in at least half the clip.
    That test is what separates a dropout from choreography: a genuinely
    one-handed sign has the second hand absent for the *whole* clip (56 of the
    432 hand-sides on disk), while 90 words lose their second hand only for the
    first or last few frames. Those edge runs are why a hand used to blink out at
    every word boundary — the transition builder sees the clip's last frame, and
    if the hand is missing there it fades the hand out across the join.
    """
    if frames is None or len(frames) < 3:
        return frames

    arr = np.asarray(frames, dtype=np.float32).copy()
    n = len(arr)

    for side, sl in (("left", LEFT_HAND_SLICE), ("right", RIGHT_HAND_SLICE)):
        present = [hand_present(arr[i], side) for i in range(n)]
        tracked = sum(present)
        if tracked == 0:
            continue
        # Below half, treat the hand as not part of the sign and leave it alone.
        edges_repairable = (tracked / n) >= 0.5

        i = 0
        while i < n:
            if present[i]:
                i += 1
                continue
            gap_start = i
            while i < n and not present[i]:
                i += 1
            gap_end = i  # first present index after the gap

            if (gap_end - gap_start) > max_gap:
                continue

            leading = gap_start == 0
            trailing = gap_end >= n
            if leading or trailing:
                if not edges_repairable:
                    continue
                # Only one neighbour exists, so hold its pose rather than
                # interpolating toward a frame that isn't there.
                hold = arr[gap_end][sl] if leading else arr[gap_start - 1][sl]
                for k in range(gap_start, min(gap_end, n)):
                    arr[k][sl] = hold
                    present[k] = True
                continue

            before = arr[gap_start - 1][sl]
            after = arr[gap_end][sl]
            span = gap_end - gap_start + 1
            for k in range(gap_start, gap_end):
                t = (k - gap_start + 1) / span
                arr[k][sl] = before * (1.0 - t) + after * t
                present[k] = True

    return arr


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
        """
        Pick the best pre-extracted WLASL clip for `word`.

        This used to be `np.load(npy[0])` — whatever the filesystem listed
        first. Most words have several instances of wildly different quality:
        'want' has four, and the one that came out first has hands tracked in
        30% of its frames with a 15-frame hole in the middle, while another has
        full tracking throughout. That hole is the flicker (Problem 9);
        interpolate_hand_gaps only bridges runs of one or two frames, and
        nothing can invent fifteen.

        Scored the same way `_check_my_data_landmarks` already scores user
        recordings, plus a term for the longest dropout run, because one long
        hole reads far worse than the same number of frames scattered about.
        """
        d = PROCESSED_DIR / "landmarks" / word
        if not d.exists():
            return None

        cache = getattr(self, "_cached_clip_choice", None)
        if cache is None:
            cache = self._cached_clip_choice = {}
        if word in cache:
            # Only the *choice* is remembered, not the array: callers are handed
            # a fresh load so an in-place edit downstream cannot poison the next
            # request for the same word.
            chosen = cache[word]
            return np.load(chosen) if chosen is not None else None

        clips = sorted(d.glob("*.npy"))  # sorted: a tie must not depend on the FS
        if not clips:
            return None

        best, best_score, best_path, best_cov = None, -1.0, None, 0.0
        for clip_path in clips:
            try:
                data = np.load(clip_path)
            except Exception as e:
                logger.warning(f"Failed to load cached clip {clip_path.name}: {e}")
                continue
            if data.ndim != 2 or data.shape[1] != FEATURE_DIM or len(data) < 2:
                continue

            hands = data[:, 99:]
            present = np.any(hands != 0, axis=1)
            coverage = float(np.mean(present))

            longest_gap = 0
            run = 0
            for ok in present:
                run = 0 if ok else run + 1
                longest_gap = max(longest_gap, run)

            movement = float(np.mean(np.abs(np.diff(hands, axis=0)))) if coverage else 0.0

            score = (
                coverage * 0.55
                + min(movement * 100, 1.0) * 0.25
                + (1.0 - longest_gap / len(data)) * 0.20
            )
            if score > best_score:
                best, best_score, best_path, best_cov = data, score, clip_path, coverage

        if best is not None and len(clips) > 1:
            logger.info(
                f"Cached clip for '{word}': {best_path.name} "
                f"(score {best_score:.2f}, hands in {best_cov:.0%} of frames, "
                f"{len(clips)} clips available)"
            )
        cache[word] = best_path
        return best
    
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

        # Presence test: a hand that is simply absent for nearly the whole clip
        # is idle no matter what the movement figures say. This is the case the
        # movement ratio alone cannot see — when neither hand moves, total
        # movement is ~0 and the old early-return left the arm floating.
        n = len(landmarks)
        left_absent = sum(1 for f in landmarks if not hand_present(f, "left")) / n
        right_absent = sum(1 for f in landmarks if not hand_present(f, "right")) / n
        ABSENT_THRESHOLD = 0.95

        idle_side = None

        if left_absent >= ABSENT_THRESHOLD and right_absent >= ABSENT_THRESHOLD:
            # Neither hand was ever tracked — nothing to park against.
            return landmarks
        if left_absent >= ABSENT_THRESHOLD:
            idle_side = "left"
        elif right_absent >= ABSENT_THRESHOLD:
            idle_side = "right"
        elif total_movement >= 0.01:
            left_ratio = left_movement / total_movement
            right_ratio = right_movement / total_movement
            logger.debug(f"  Hand movement: left={left_ratio:.0%}, right={right_ratio:.0%}")

            # Only stabilize a hand contributing < 3% of total movement.
            #   0% = truly not signing (hello: right hand)
            #   6% = holding position as part of the sign (in: right hand) — KEEP IT
            IDLE_THRESHOLD = 0.03
            if left_ratio < IDLE_THRESHOLD:
                idle_side = "left"
            elif right_ratio < IDLE_THRESHOLD:
                idle_side = "right"

        if idle_side is None:
            logger.debug("  Both hands active — no stabilization needed")
            return landmarks

        logger.debug(f"  Stabilizing idle {idle_side} arm")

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


    def _postprocess_clip(self, word, landmarks, source):
        """
        Uniform clean-up applied to EVERY clip, whatever its source.

        Previously each branch of get_landmarks_for_word did its own thing:
        sfix got idle-arm stabilisation and a hand fade-out, permanently-fixed
        my_data got both, and plain WLASL words — 216 of them, the bulk of the
        vocabulary — got nothing. That is why a third of the vocabulary signs
        with a stiff floating arm and why short tracking dropouts flicker.
        """
        if landmarks is None or len(landmarks) == 0:
            return None

        arr = np.asarray(landmarks, dtype=np.float32)

        # 1. Repair short hand-tracking dropouts (Problem 9).
        arr = interpolate_hand_gaps(arr)

        # 2. Park a genuinely idle arm instead of letting it float (Problem 10).
        arr = self._stabilize_idle_arm(arr)

        # 3. Hand fade-out only for the curated recordings, which are authored to
        #    end on a held pose. WLASL clips already end mid-motion and the
        #    Bézier transition handles their hand hand-off.
        if source in ("sfix", "fixed"):
            arr = self._add_hand_fadeout(arr)

        return arr

    def _load_raw_landmarks(self, word, force_my_data=False):
        """
        Locate the best available raw clip for a word.
        Returns (landmarks, source) where source ∈
        {"sfix","fixed","forced","cached","wlasl","my_data"}; (None, None) if
        nothing exists.
        """
        permanently_sfixed = self.is_sfixed(word)
        permanently_fixed = self.is_fixed(word)
        use_my_data = force_my_data or permanently_fixed

        # 1. SFIXED — highest priority (independent hand-authored avatar data)
        if permanently_sfixed:
            sfix_data = self._check_sfix_landmarks(word)
            if sfix_data is not None:
                logger.info(f"Using SPECIAL SFIX recording for '{word}'")
                return sfix_data, "sfix"
            logger.warning(f"'{word}' is SFIXED but sfix_data missing! Falling back...")

        # 2. FIXED or FORCED — user recordings
        if use_my_data:
            my_data = self._check_my_data_landmarks(word)
            if my_data is not None:
                source = "fixed" if permanently_fixed else "forced"
                logger.info(f"Using MY recording for '{word}' ({source})")
                return my_data, source
            if permanently_fixed:
                logger.warning(f"'{word}' is fixed but my_data missing! Falling through to WLASL...")

        # 3. Pre-extracted landmark .npy files
        cached = self._check_cached_landmarks(word)
        if cached is not None:
            return cached, "cached"

        # 4. Extract from a WLASL video (downloading it first if necessary)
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
                    landmarks = self.extractor.process_video(
                        video_path, frame_start=frame_start, frame_end=frame_end
                    )
                    self.extractor.stop()
                    if landmarks is not None:
                        save_dir = PROCESSED_DIR / "landmarks" / word
                        save_dir.mkdir(parents=True, exist_ok=True)
                        np.save(save_dir / f"{video_path.stem}.npy", landmarks)
                        return landmarks, "wlasl"
                except Exception as e:
                    logger.error(f"Failed to process video: {e}")

        # 5. Fall back to user recordings if we haven't already tried them
        if not use_my_data:
            my_data = self._check_my_data_landmarks(word)
            if my_data is not None:
                logger.info(f"Using MY recording for '{word}' (WLASL not available)")
                return my_data, "my_data"

        logger.warning(f"No data at all for word: {word}")
        return None, None

    def get_landmarks_for_word(self, word, force_my_data=False):
        word = word.lower().strip()

        # In-memory cache (skip if forcing a reload)
        if word in self.landmark_cache and not force_my_data:
            return self.landmark_cache[word]

        raw, source = self._load_raw_landmarks(word, force_my_data=force_my_data)
        if raw is None:
            return None

        clip = self._postprocess_clip(word, raw, source)
        if clip is None:
            return None

        self.landmark_cache[word] = clip
        return clip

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

    def build_renderable_vocab(self):
        """
        Classify every word the system could possibly sign into availability tiers.

        Returns {word: {"tier": "ready"|"fetch", "source": str}}.

          ready — landmarks are on disk right now (pre-extracted .npy, a user
                  recording in my_data, a curated sfix_data clip, or a local
                  WLASL video). Plays instantly, cannot fail.
          fetch — only reachable by downloading a remote clip first. Works, but
                  the first play is slow and can fail without a network.

        The old inline version of this scan (duplicated in animate_sentence and
        in the daemon) merged both tiers into one flat set, which is why the UI
        advertised ~255 words as working when only ~220 truly were. It also
        omitted the my_data and sfix_data directories entirely.
        """
        tiers = {}

        def mark(word, tier, source):
            word = (word or "").strip().lower()
            if not word:
                return
            # "ready" always wins over "fetch"
            if word in tiers and tiers[word]["tier"] == "ready":
                return
            tiers[word] = {"tier": tier, "source": source}

        # Curated / user-recorded data
        for word in self._load_fixed_words():
            mark(word, "ready", "fixed")
        for word in self._load_sfixed_words():
            mark(word, "ready", "sfix")

        for sub, source in (("landmarks", "landmarks"),
                            ("my_data", "my_data"),
                            ("sfix_data", "sfix_data")):
            d = PROCESSED_DIR / sub
            if not d.exists():
                continue
            for child in d.iterdir():
                if child.is_dir() and any(child.glob("*.npy")):
                    mark(child.name, "ready", source)

        # WLASL index. Every instance is examined, not just the first: a word
        # whose instance 0 points at a blocked YouTube URL can still have an
        # aslbricks instance further down the list. Only checking instance 0 hid
        # ~130 fetchable words, including common ones like "go" and "sleep".
        for word, vids in self.word_to_videos.items():
            local_hit = False
            fetch_hit = False
            for v in vids:
                p = v.get("path")
                if p and p.exists():
                    local_hit = True
                    break
                if "aslbricks" in (v.get("url") or ""):
                    fetch_hit = True
            if local_hit:
                mark(word, "ready", "local_video")
            elif fetch_hit:
                mark(word, "fetch", "aslbricks")

        return tiers

    def build_timeline(self, resolved_words, arabic_labels=None, force_my_data=False):
        """
        Assemble the exact frame sequence that will be played, and report where
        each word sits inside it.

        Returns (frames, boundaries, skipped):
          frames     — flat list of 225-float landmark frames, in playback order.
                       This is the whole animation; nothing else gets added later.
          boundaries — one entry per rendered word:
                       {word, arabic, start, holdStart, end}
                       `start` is where the lead-in transition begins, `holdStart`
                       where the sign proper begins, `end` is exclusive.
          skipped    — [{word, reason}] for words that resolved but had no
                       renderable frames.

        Both render paths (sprite and landmarks) go through here. Previously they
        each assembled frames their own way: the sprite path counted transition
        frames into totalFrames while writing them to a separate place, so the
        manifest promised more frames than the sprite contained — that overrun is
        the blank/ghost tail. The landmarks path had no filtering at all.
        Sharing one assembler makes the two modes agree by construction.
        """
        frames = []
        boundaries = []
        skipped = []
        prev_clip = None

        for i, word in enumerate(resolved_words):
            raw = self.get_landmarks_for_word(word, force_my_data=force_my_data)
            clip = trim_and_repair_frames(raw)

            if not clip:
                reason = "no_data" if raw is None else "no_valid_frames"
                logger.warning(f"Word '{word}' produced no renderable frames ({reason})")
                skipped.append({"word": word, "reason": reason})
                continue

            span_start = len(frames)
            if prev_clip is not None:
                frames.extend(
                    bezier_interpolate_landmarks(prev_clip, clip, num_steps=TRANSITION_STEPS)
                )
            hold_start = len(frames)
            frames.extend(clip)

            if arabic_labels and i < len(arabic_labels) and arabic_labels[i]:
                label = arabic_labels[i]
            else:
                label = word

            boundaries.append({
                "word": word,
                "arabic": label,
                "start": span_start,
                "holdStart": hold_start,
                "end": len(frames),
            })
            prev_clip = clip

        return frames, boundaries, skipped

    def frames_to_structured(self, frames):
        """
        Convert flat 225-float frames into the {pose,left_hand,right_hand} shape
        the browser canvas renderer consumes, normalising each frame on the way.
        """
        out = []
        for f in frames:
            nf = self._normalize_landmarks(np.asarray(f, dtype=np.float32))
            out.append({
                "pose": [
                    {"x": float(nf[j]), "y": float(nf[j + 1]), "z": float(nf[j + 2])}
                    for j in range(0, 99, 3)
                ],
                "left_hand": [
                    {"x": float(nf[j]), "y": float(nf[j + 1]), "z": float(nf[j + 2])}
                    for j in range(99, 162, 3)
                ],
                "right_hand": [
                    {"x": float(nf[j]), "y": float(nf[j + 1]), "z": float(nf[j + 2])}
                    for j in range(162, 225, 3)
                ],
            })
        return out

    def animate_sentence(self, english_words, arabic_words=None, window_name="Sign Avatar",
                         force_my_data=False, output_path=None, output_frames_dir=None,
                         pre_resolved=False):
        """
        Render a sentence and return its manifest.

        pre_resolved=True means the caller has already mapped every word onto a
        renderable vocabulary entry, so resolution is skipped here. The daemon
        does exactly that; resolving twice used to build a second set of mappings
        that was thrown away, so the word_mappings sent to the browser could
        disagree with the words actually animated.
        """
        self._word_mappings = []

        if pre_resolved:
            resolved_words = [w.lower().strip() for w in english_words]
            resolved_arabic = list(arabic_words) if arabic_words else list(resolved_words)
        else:
            vocab_set = set(self.build_renderable_vocab().keys())
            resolved_words = []
            resolved_arabic = []
            for i, word in enumerate(english_words):
                src_arabic = arabic_words[i] if arabic_words and i < len(arabic_words) else word
                resolved, status, via = resolve_word(word, vocab_set)
                self._word_mappings.append({
                    "input": word,
                    "english": resolved,
                    "arabic": src_arabic,
                    "status": status,
                    "via": via,
                })
                if resolved is None:
                    if status == "stop":
                        logger.info(f"ASL skip: '{word}' (function word)")
                    else:
                        logger.info(f"No match: '{word}'")
                    continue
                if status != "exact":
                    logger.info(f"Resolved: '{word}' → '{resolved}' ({status})")
                resolved_words.append(resolved)
                resolved_arabic.append(src_arabic)

        if not resolved_words:
            return None

        frames, boundaries, skipped = self.build_timeline(
            resolved_words, resolved_arabic, force_my_data=force_my_data
        )
        if not frames:
            return None

        valid_words = [b["word"] for b in boundaries]
        valid_arabic_words = [b["arabic"] for b in boundaries]

        # A word can resolve and still render nothing. Downgrade its mapping so
        # the UI never claims a word played when no frames exist for it.
        for s in skipped:
            for m in self._word_mappings:
                if m.get("english") == s["word"] and m.get("status") != "no_animation":
                    m["status"] = "no_animation"
                    break

        print(f"> Animating: {' -> '.join(valid_words)}")

        manifest = {
            "fps": self.fps,
            "totalFrames": len(frames),
            "words": valid_words,
            "arabic_words": valid_arabic_words,
            "word_boundaries": boundaries,
            "skipped": skipped,
        }

        def _label_for(frame_index, bidx):
            """Advance the boundary cursor and describe the current frame."""
            while bidx < len(boundaries) - 1 and frame_index >= boundaries[bidx]["end"]:
                bidx += 1
            b = boundaries[bidx]
            if frame_index < b["holdStart"]:
                return bidx, "...", 0.0, False
            span = max(b["end"] - b["holdStart"], 1)
            return bidx, b["word"], (frame_index - b["holdStart"] + 1) / span, frame_index == b["holdStart"]

        # ── Interactive window / video-file playback ──
        if not output_frames_dir:
            writer = None
            if output_path:
                fourcc = cv2.VideoWriter_fourcc(*'mp4v')
                writer = cv2.VideoWriter(output_path, fourcc, self.fps, (self.width, self.height))

            delay = max(1, int(1000 / self.fps))
            prev_time = time.time()
            actual_fps = float(self.fps)
            bidx = 0

            for fi, f in enumerate(frames):
                bidx, label, progress, is_word_start = _label_for(fi, bidx)
                if is_word_start:
                    self._clear_trails()

                now = time.time()
                dt = now - prev_time
                if dt > 0:
                    actual_fps = 0.9 * actual_fps + 0.1 / dt
                prev_time = now

                frame = self.render_frame(
                    f, word=label, word_idx=bidx, total_words=len(boundaries),
                    frame_progress=progress, sentence_words=valid_words,
                    actual_fps=actual_fps,
                )
                if writer:
                    writer.write(frame)
                else:
                    cv2.imshow(window_name, frame)
                    if cv2.waitKey(delay) & 0xFF == ord('q'):
                        break

            if writer:
                writer.release()
                return manifest
            cv2.waitKey(800)
            return manifest

        # ── Sprite-sheet output ──
        # Every frame in `frames` becomes exactly one sprite cell, so
        # totalFrames and the cell count cannot drift apart. The old code wrote
        # transition frames to disk as loose JPEGs while only word frames reached
        # the sprite, yet counted both — the browser then played past the end of
        # the grid, which is the blank tail. Those loose JPEGs are gone: only the
        # sparse transition indices were ever written, so nothing could replay
        # from them anyway.
        import os
        os.makedirs(output_frames_dir, exist_ok=True)

        rendered = []
        bidx = 0
        for fi, f in enumerate(frames):
            bidx, label, progress, is_word_start = _label_for(fi, bidx)
            if is_word_start:
                self._clear_trails()
            rendered.append(self.render_frame(
                f, word=label, word_idx=bidx, total_words=len(boundaries),
                frame_progress=progress, sentence_words=valid_words,
                actual_fps=float(self.fps),
            ))

        sprite_cols = 6
        fh, fw = rendered[0].shape[:2]
        n = len(rendered)
        sprite_rows = (n + sprite_cols - 1) // sprite_cols
        sprite = np.zeros((fh * sprite_rows, fw * sprite_cols, 3), dtype=np.uint8)
        for si, sf in enumerate(rendered):
            r, c = divmod(si, sprite_cols)
            sprite[r * fh:(r + 1) * fh, c * fw:(c + 1) * fw] = sf
        cv2.imwrite(f"{output_frames_dir}/sprite.jpg", sprite, [cv2.IMWRITE_JPEG_QUALITY, 80])

        manifest.update({
            "frameWidth": fw,
            "frameHeight": fh,
            "spriteCols": sprite_cols,
            "spriteRows": sprite_rows,
        })
        with open(f"{output_frames_dir}/manifest.json", "w", encoding="utf-8") as mf:
            json.dump(manifest, mf, ensure_ascii=False)
        print(f"  Saved {n} frames + sprite to {output_frames_dir}")
        return manifest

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
        
        # Construct everything BEFORE announcing readiness. The old order printed
        # "ready" first, so Node could queue a request while MediaPipe and the
        # Arabic dictionary were still loading — those requests died on a
        # half-initialised animator.
        animator = SignAnimator()
        processor = ArabicProcessor()

        # Renderable vocabulary, built once. `tier` is "ready" when landmarks are
        # already on disk and "fetch" when the word needs a network download.
        vocab_tiers = animator.build_renderable_vocab()
        renderable_vocab = set(vocab_tiers.keys())
        _ready_count = sum(1 for v in vocab_tiers.values() if v["tier"] == "ready")
        logger.info(
            f"Renderable vocabulary: {len(renderable_vocab)} words "
            f"({_ready_count} ready, {len(renderable_vocab) - _ready_count} need fetch)"
        )

        print(json.dumps({
            "status": "ready",
            "message": "SignAnimator daemon started",
            "vocabCount": len(renderable_vocab),
            "readyCount": _ready_count,
        }))
        sys.stdout.flush()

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

                # ── Control commands ──
                command = req.get("command")
                if command == "vocab":
                    print(json.dumps({
                        "status": "ok",
                        "command": "vocab",
                        "count": len(vocab_tiers),
                        "words": [
                            {"word": w, "tier": v["tier"], "source": v["source"]}
                            for w, v in sorted(vocab_tiers.items())
                        ],
                    }))
                    sys.stdout.flush()
                    continue
                if command == "ping":
                    print(json.dumps({"status": "ok", "command": "ping"}))
                    sys.stdout.flush()
                    continue

                sentence = req.get("sentence", "")
                words = req.get("words", [])
                output_frames_dir = req.get("output_frames_dir")

                english_words = []
                arabic_words = []
                unrecognized = []

                if sentence:
                    result = processor.process(sentence)
                    # Arabic words the processor could not map to any gloss. They
                    # never reach resolve_word, so they would otherwise vanish
                    # from word_mappings and the UI could only say "failed".
                    unrecognized = list(result.get("unknown_words") or [])
                    # sign_pairs keeps each English token attached to the Arabic
                    # word it came from. Without it, one Arabic word expanding to
                    # two English words silently shifted every later caption by
                    # one — the misalignment behind the wrong-word-highlighted bug.
                    pairs = result.get("sign_pairs")
                    if pairs:
                        english_words = [p["english"] for p in pairs]
                        arabic_words = [p["arabic"] for p in pairs]
                    else:
                        english_words = result["sign_words"]
                        arabic_words = list(english_words)
                elif words:
                    english_words = words
                    arabic_words = list(words)

                if english_words:
                    # ── Split run-together tokens ("hihowru" → hi / how / ru) ──
                    triples = expand_tokens(english_words, renderable_vocab)
                    expanded_english = []
                    expanded_arabic = []
                    src_index = {}
                    for tok, src, _via in triples:
                        expanded_english.append(tok)
                        # Every piece of a split token inherits the Arabic label
                        # of the token it came from.
                        i = src_index.get(src)
                        if i is None:
                            i = next(
                                (k for k, w in enumerate(english_words)
                                 if w.lower().strip() == src and k not in src_index.values()),
                                None,
                            )
                            if i is not None:
                                src_index[src] = i
                        expanded_arabic.append(
                            arabic_words[i] if i is not None and i < len(arabic_words) else src
                        )

                    # ── Resolve onto the renderable vocabulary ──
                    resolved_words = []
                    resolved_arabic = []
                    word_mappings = []

                    for idx, word in enumerate(expanded_english):
                        resolved, status, via = resolve_word(word, renderable_vocab)
                        src_arabic = expanded_arabic[idx] if idx < len(expanded_arabic) else word
                        word_mappings.append({
                            "input": word,
                            "english": resolved,
                            "arabic": src_arabic,
                            "status": status,
                            "via": via,
                        })
                        if resolved is None:
                            continue
                        resolved_words.append(resolved)
                        resolved_arabic.append(src_arabic)

                    if not resolved_words:
                        print(json.dumps({
                            "status": "error",
                            "message": "No signable words found",
                            "word_mappings": word_mappings,
                        }))
                        sys.stdout.flush()
                        continue

                    if req.get("mode") == "landmarks":
                        # Same timeline builder the sprite path uses, so the two
                        # modes can never disagree about frame counts or where a
                        # word starts.
                        frames, boundaries, skipped = animator.build_timeline(
                            resolved_words, resolved_arabic
                        )
                        for s in skipped:
                            for m in word_mappings:
                                if m.get("english") == s["word"] and m.get("status") != "no_animation":
                                    m["status"] = "no_animation"
                                    break

                        if not frames:
                            print(json.dumps({
                                "status": "error",
                                "message": "No renderable frames",
                                "word_mappings": word_mappings,
                            }))
                            sys.stdout.flush()
                            continue

                        print(json.dumps({
                            "status": "ok",
                            "mode": "landmarks",
                            "fps": animator.fps,
                            "totalFrames": len(frames),
                            "words": [b["word"] for b in boundaries],
                            "arabic_words": [b["arabic"] for b in boundaries],
                            "word_boundaries": boundaries,
                            "skipped": skipped,
                            "frames": animator.frames_to_structured(frames),
                            "word_mappings": word_mappings,
                        }))
                        sys.stdout.flush()
                    else:
                        manifest = animator.animate_sentence(
                            resolved_words,
                            arabic_words=resolved_arabic,
                            output_frames_dir=output_frames_dir,
                            pre_resolved=True,
                        )
                        if not manifest:
                            print(json.dumps({
                                "status": "error",
                                "message": "No renderable frames",
                                "word_mappings": word_mappings,
                            }))
                            sys.stdout.flush()
                            continue

                        for s in manifest.get("skipped", []):
                            for m in word_mappings:
                                if m.get("english") == s["word"] and m.get("status") != "no_animation":
                                    m["status"] = "no_animation"
                                    break

                        print(json.dumps({
                            "status": "ok",
                            "mode": "sprite",
                            "totalFrames": manifest["totalFrames"],
                            "fps": manifest["fps"],
                            "words": manifest["words"],
                            "arabic_words": manifest["arabic_words"],
                            "word_boundaries": manifest["word_boundaries"],
                            "skipped": manifest["skipped"],
                            "word_mappings": word_mappings,
                        }))
                        sys.stdout.flush()
                else:
                    # Nothing mapped at all. Name the words rather than reporting
                    # a bare failure, so the browser can list what it did not
                    # understand instead of blaming the whole sentence.
                    print(json.dumps({
                        "status": "error",
                        "message": (
                            "No signable words found" if unrecognized
                            else "No words provided"
                        ),
                        "word_mappings": [
                            {
                                "input": w,
                                "english": None,
                                "arabic": w,
                                "status": "unknown",
                                "via": None,
                            }
                            for w in unrecognized
                        ],
                    }))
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