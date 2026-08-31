"""
Checks for the pose extractor's frame-window logic, without mediapipe.

    python tools/test_extract_window.py

extract_video_landmarks decides two things that used to cost a translation
request tens of seconds: how it gets to the first frame of the window, and how
many frames of that window reach MediaPipe. Both were changed, and both are the
kind of change that stays invisible until an animation shows the wrong sign — so
what is pinned here is not "it is faster" but "these exact source frames were
kept".

Four things are pinned:

  * The frame convention survives. 1-based, both ends inclusive, -1 meaning "to
    the end of the file" — the same convention tools/test_retime.py pins for the
    retimer. The two have to agree or one directory holds clips cut two ways.
  * A window at or under the cap is read densely, in order, and produces exactly
    the rows it produced before — including the frame-skip duplication, which
    looks like a defect and is load-bearing: changing it would silently rewrite
    every clip the extractor has ever cached.
  * A window over the cap is sampled evenly and each sampled frame is real. That
    is the case that used to run MediaPipe over an hour of video to keep 30 rows.
  * Getting to frame_start is a seek when the gap is worth one and a grab when it
    is not, and a capture whose seek cannot be trusted is rewound rather than
    read from wherever it landed.

The graph lifetime is pinned too: start() is idempotent, so the animator can hold
one Holistic open instead of building one per candidate clip, and a clip that
begins on a graph which has already seen frames primes itself first.

Nothing here opens a real video or loads MediaPipe. cv2.VideoCapture is replaced
by a fake that reports which frames it was asked to decode and which it merely
skipped, which is the only way to tell a seek from a read after the fact.
"""

import os
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# The defaults are part of what is being pinned, so the ambient environment does
# not get to change them out from under the assertions below.
for _knob in ("SIGNAI_MAX_EXTRACT_SAMPLES", "SIGNAI_SEEK_GAP_FRAMES",
              "SIGNAI_UNKNOWN_LENGTH_FRAMES", "SIGNAI_PRIME_FRAMES"):
    os.environ.pop(_knob, None)

try:
    import torch  # noqa: F401
except ImportError:
    _torch = types.ModuleType("torch")
    _torch.float32 = "float32"
    sys.modules["torch"] = _torch

import numpy as np                                             # noqa: E402
import cv2                                                     # noqa: E402


# ── A MediaPipe that reports what it was shown ───────────────────────────────
#
# Every stub result carries the frame's own pixel value in all 33 pose landmarks,
# so a returned row says which source frame produced it and a duplicated row says
# which frame it was copied from.

class _Landmark:
    def __init__(self, value):
        self.x = self.y = self.z = value


class _Group:
    def __init__(self, value, count):
        self.landmark = [_Landmark(value) for _ in range(count)]


class _Results:
    def __init__(self, value):
        self.pose_landmarks = _Group(value, 33)
        self.left_hand_landmarks = None
        self.right_hand_landmarks = None


class StubHolistic:
    built = []

    def __init__(self, **kwargs):
        self.kwargs = kwargs
        self.seen = []          # pixel value of every frame handed to process()
        self.closed = False
        StubHolistic.built.append(self)

    def process(self, rgb):
        value = int(rgb[0, 0, 0])
        self.seen.append(value)
        return _Results(float(value))

    def close(self):
        self.closed = True


_mp = types.ModuleType("mediapipe")
_solutions = types.ModuleType("mediapipe.solutions")
_holistic = types.ModuleType("mediapipe.solutions.holistic")
_drawing = types.ModuleType("mediapipe.solutions.drawing_utils")
_holistic.Holistic = StubHolistic
_holistic.POSE_CONNECTIONS = ()
_holistic.HAND_CONNECTIONS = ()
_drawing.DrawingSpec = lambda **kw: None
_drawing.draw_landmarks = lambda *a, **kw: None
_solutions.holistic = _holistic
_solutions.drawing_utils = _drawing
_mp.solutions = _solutions
sys.modules["mediapipe"] = _mp
sys.modules["mediapipe.solutions"] = _solutions
sys.modules["mediapipe.solutions.holistic"] = _holistic
sys.modules["mediapipe.solutions.drawing_utils"] = _drawing

from data.preprocessing.pose_extractor import PoseExtractor    # noqa: E402
import data.preprocessing.pose_extractor as pe                 # noqa: E402

passed = 0
failures = []


def check(name, cond, detail=""):
    global passed
    if cond:
        passed += 1
        print(f"  PASS  {name}")
    else:
        failures.append(name)
        print(f"  FAIL  {name}" + (f" — {detail}" if detail else ""))


def group(name):
    print(f"\n{name}")


# ── A capture that keeps a receipt ───────────────────────────────────────────

def _frame(n):
    """A 4x4 BGR frame whose every pixel is the frame's own 1-based index."""
    return np.full((4, 4, 3), n % 256, dtype=np.uint8)


class FakeCapture:
    """
    Stands in for cv2.VideoCapture and records how it was walked.

    `reads` holds the 1-based index of every frame actually decoded and handed
    over; `grabs` counts the frames stepped past without being handed over;
    `seeks` holds every position jump. Those three are what separate "read the
    right frames" from "read the right frames cheaply".
    """

    def __init__(self, total, seekable=True, honest_count=True,
                 seek_bias=0, reopenable=True):
        self.total = total
        self.pos = 0                # frames consumed; next read yields pos + 1
        self.opened = True
        self.reads = []
        self.grabs = 0
        self.seeks = []
        self.opens = 0
        self.seekable = seekable
        self.honest_count = honest_count
        self.seek_bias = seek_bias  # where a seek really lands, relative to asked
        self.reopenable = reopenable

    def isOpened(self):
        return self.opened

    def get(self, prop):
        if prop == cv2.CAP_PROP_FRAME_COUNT:
            return float(self.total) if self.honest_count else 0.0
        if prop == cv2.CAP_PROP_POS_FRAMES:
            return float(self.pos)
        return 0.0

    def set(self, prop, value):
        if prop != cv2.CAP_PROP_POS_FRAMES or not self.seekable:
            return False
        target = int(value)
        self.seeks.append(target)
        # A rewind to the start is always exact; only a real jump can miss.
        landing = target + self.seek_bias if target else 0
        self.pos = max(0, min(self.total, landing))
        return True

    def grab(self):
        if self.pos >= self.total:
            return False
        self.pos += 1
        self.grabs += 1
        return True

    def read(self):
        if self.pos >= self.total:
            return False, None
        self.pos += 1
        self.reads.append(self.pos)
        return True, _frame(self.pos)

    def open(self, path):
        self.opens += 1
        if not self.reopenable:
            return False
        self.pos = 0
        self.opened = True
        return True

    def release(self):
        self.opened = False


def walk(total, start=1, end=-1, max_samples=None, mode="fast", frame_skip=0,
         extractor=None, normalize=False, **capkw):
    """
    Run one extraction against a fake capture.

    Returns (cap, rows, extractor) — the capture's receipt, whatever came back,
    and the extractor, so a caller can run a second clip through the same graph.
    """
    cap = FakeCapture(total, **capkw)
    ex = extractor or PoseExtractor(mode=mode, frame_skip=frame_skip)
    ex.start()
    real = cv2.VideoCapture
    cv2.VideoCapture = lambda *a, **k: cap
    try:
        fn = ex.process_video if normalize else ex.extract_video_landmarks
        rows = fn("clip.mp4", start, end, max_samples=max_samples)
    finally:
        cv2.VideoCapture = real
    return cap, rows, ex


def col0(rows):
    """The first feature of every row — the frame value the stub encoded."""
    return [] if rows is None else [float(v) for v in rows[:, 0]]


# ── 1. The frame convention ──────────────────────────────────────────────────
group("1. 1-based, both ends inclusive, -1 meaning to the end")

cap, rows, _ = walk(40)
check("an open window reads the whole file",
      cap.reads == list(range(1, 41)) and len(rows) == 40, f"{len(cap.reads)}")
check("and pays nothing to get to frame 1",
      cap.grabs == 0 and cap.seeks == [], f"grabs={cap.grabs} seeks={cap.seeks}")

cap, rows, _ = walk(40, start=5, end=9)
check("a closed window keeps both of its ends",
      cap.reads == [5, 6, 7, 8, 9], f"{cap.reads}")

cap, rows, _ = walk(40, start=5, end=5)
check("a one-frame window is one frame, not none",
      cap.reads == [5] and len(rows) == 1, f"{cap.reads}")

cap, rows, _ = walk(40, start=0)
check("a zero start still begins at frame 1",
      cap.reads == list(range(1, 41)), f"{cap.reads[:3]}")

cap, rows, _ = walk(10, start=1, end=99)
check("an end past the last frame stops at the last frame",
      cap.reads == list(range(1, 11)) and len(rows) == 10, f"{cap.reads}")

cap, rows, _ = walk(40, start=9, end=5)
check("a window that ends before it starts extracts nothing",
      rows is None and cap.reads == [], f"{cap.reads}")
check("and does not decode a frame finding that out",
      cap.grabs == 0 and cap.seeks == [], f"grabs={cap.grabs}")


# ── 2. Getting to frame_start ────────────────────────────────────────────────
group("2. a seek when the gap is worth one, a grab when it is not")

GAP = pe.SEEK_GAP_FRAMES
check("the seek threshold is 60 frames", GAP == 60, str(GAP))

cap, rows, _ = walk(1000, start=GAP, end=GAP + 2)
check("a short hop is grabbed, not seeked",
      cap.seeks == [] and cap.grabs == GAP - 1 and cap.reads[0] == GAP,
      f"seeks={cap.seeks} grabs={cap.grabs}")

cap, rows, _ = walk(1000, start=GAP + 1, end=GAP + 3)
check("a hop at the threshold is seeked, and costs no decode",
      cap.seeks == [GAP] and cap.grabs == 0 and cap.reads[0] == GAP + 1,
      f"seeks={cap.seeks} grabs={cap.grabs} first={cap.reads[:1]}")

# The case the change exists for: WLASL's 'skinny' is frames 4985-5031 of an
# 11498 frame compilation. Reading forward to reach it decoded 4984 frames.
cap, rows, _ = walk(11498, start=4985, end=5031)
check("the 4984 frame prefix before 'skinny' is skipped entirely",
      cap.seeks == [4984] and cap.grabs == 0,
      f"seeks={cap.seeks} grabs={cap.grabs}")
check("and the window itself is still read frame by frame",
      cap.reads == list(range(4985, 5032)), f"{len(cap.reads)} frames")

cap, rows, _ = walk(1000, start=200, end=202, seek_bias=-5)
check("a keyframe-aligned undershoot is closed by grabbing",
      cap.reads == [200, 201, 202] and cap.grabs == 5,
      f"reads={cap.reads} grabs={cap.grabs}")

cap, rows, _ = walk(1000, start=200, end=202, seek_bias=+5)
check("an overshoot is not trusted — the file is rewound and read forward",
      cap.seeks == [199, 0] and cap.grabs == 199 and cap.reads == [200, 201, 202],
      f"seeks={cap.seeks} grabs={cap.grabs} reads={cap.reads}")

cap, rows, _ = walk(1000, start=200, end=202, seekable=False)
check("a capture that cannot seek is reopened and grabbed through",
      cap.opens == 1 and cap.grabs == 199 and cap.reads == [200, 201, 202],
      f"opens={cap.opens} grabs={cap.grabs} reads={cap.reads}")

cap, rows, _ = walk(1000, start=200, end=202, seekable=False, reopenable=False)
check("and one that cannot even be reopened gives up instead of guessing",
      rows is None and cap.reads == [], f"reads={cap.reads}")


# ── 3. The sample cap ────────────────────────────────────────────────────────
group("3. a window longer than the cap is sampled, not walked")

check("the cap is 90 frames, three times a 30 frame sequence",
      pe.MAX_EXTRACT_SAMPLES == 90, str(pe.MAX_EXTRACT_SAMPLES))
check("and 360 frames — twelve seconds — for a file of unknown length",
      pe.UNKNOWN_LENGTH_FRAME_CAP == 360, str(pe.UNKNOWN_LENGTH_FRAME_CAP))

cap, rows, _ = walk(1000, max_samples=None)
check("no cap asked for means every frame, which is what the offline tools do",
      len(cap.reads) == 1000, f"{len(cap.reads)}")

cap, rows, _ = walk(50, max_samples=90)
check("a window under the cap is untouched by it",
      cap.reads == list(range(1, 51)), f"{len(cap.reads)} frames")

cap, rows, _ = walk(1000, max_samples=10)
check("an open window over the cap samples the file evenly",
      cap.reads == [1, 112, 223, 334, 445, 556, 667, 778, 889, 1000],
      f"{cap.reads}")
check("reaching each sample by seeking, decoding nothing in between",
      cap.grabs == 0 and cap.seeks == [111, 222, 333, 444, 555, 666, 777, 888, 999],
      f"grabs={cap.grabs} seeks={cap.seeks}")

cap, rows, _ = walk(12000, start=4985, end=5031, max_samples=10)
reads = cap.reads
check("a closed window over the cap is sampled across itself, ends included",
      len(reads) == 10 and reads[0] == 4985 and reads[-1] == 5031,
      f"{reads}")
check("and strictly forwards, so no frame is asked for twice",
      all(b > a for a, b in zip(reads, reads[1:])), f"{reads}")

cap, rows, _ = walk(1000, max_samples=90, honest_count=False)
check("a file that reports no length gets a bounded prefix instead",
      len(cap.reads) == 360 and cap.reads[-1] == 360, f"{len(cap.reads)}")

cap, rows, _ = walk(1000, max_samples=None, honest_count=False)
check("but only when a cap was asked for — otherwise it is read to the end",
      len(cap.reads) == 1000, f"{len(cap.reads)}")


# ── 4. What comes out ────────────────────────────────────────────────────────
group("4. the rows a dense read produces are the rows it always produced")

# frame_skip=2 is what the animator uses. Two frames in three are not shown to
# MediaPipe at all and repeat the previous row instead — which is why the first
# two rows of every clip the extractor has ever cached are zeros. It looks like a
# defect; changing it would rewrite every cached clip, so it is pinned.
cap, rows, ex = walk(9, frame_skip=2)
check("frames 1 and 2 are still zeros and 4, 5 still repeat frame 3",
      col0(rows) == [0, 0, 3, 3, 3, 6, 6, 6, 9], f"{col0(rows)}")
check("so a dense read costs MediaPipe one frame in three",
      StubHolistic.built[-1].seen == [3, 6, 9],
      f"{StubHolistic.built[-1].seen}")

cap, rows, ex = walk(200, frame_skip=2, max_samples=8)
check("a sampled read gives every row a frame of its own instead",
      col0(rows) == [float(n) for n in cap.reads], f"{col0(rows)}")
check("and shows MediaPipe exactly the frames it sampled, no more",
      StubHolistic.built[-1].seen == cap.reads, f"{StubHolistic.built[-1].seen}")
check("the frame skip the caller set is put back afterwards",
      ex.frame_skip == 2, str(ex.frame_skip))

cap, rows, _ = walk(1000, frame_skip=2, max_samples=None)
check("without a cap, MediaPipe still sees a third of a thousand frames",
      len(StubHolistic.built[-1].seen) == 333,
      str(len(StubHolistic.built[-1].seen)))

cap, rows, _ = walk(1000, frame_skip=2, max_samples=90)
check("with one, it sees 90 — the cap counts model calls, not decodes",
      len(StubHolistic.built[-1].seen) == 90 and len(cap.reads) == 90,
      f"seen={len(StubHolistic.built[-1].seen)} read={len(cap.reads)}")

cap, rows, _ = walk(200, max_samples=8, normalize=True)
check("a short sample is still padded to the 30 row sequence",
      rows.shape == (30, 225), str(rows.shape))
cap, rows, _ = walk(200, max_samples=None, normalize=True)
check("and a long one still thinned to it",
      rows.shape == (30, 225), str(rows.shape))


# ── 5. Graph lifetime ────────────────────────────────────────────────────────
group("5. one Holistic per daemon, not one per candidate clip")

built = len(StubHolistic.built)
ex = PoseExtractor(mode="fast", frame_skip=0)
first = ex.start()
again = ex.start()
check("start() twice builds one graph and hands back the same one",
      first is again and len(StubHolistic.built) - built == 1,
      f"{len(StubHolistic.built) - built} built")
check("configured exactly as it was before it outlived the clip",
      first.kwargs.get("smooth_landmarks") is True
      and first.kwargs.get("model_complexity") == 0
      and first.kwargs.get("static_image_mode") is False,
      str(first.kwargs))

ex.stop()
check("stop() closes it and forgets it",
      first.closed and ex.holistic is None, f"closed={first.closed}")
check("so the next start() builds a fresh one",
      ex.start() is not first and len(StubHolistic.built) - built == 2,
      f"{len(StubHolistic.built) - built} built")

# Priming: MediaPipe's smoothing carries across process() calls and cannot be
# cleared through any API, so the first frame of a clip that lands on a used graph
# is fed twice and the first answer dropped. One frame of work instead of a whole
# graph rebuild, and the retained row is smoothed toward its own clip.
ex = PoseExtractor(mode="fast", frame_skip=0)
cap, rows, _ = walk(20, extractor=ex)
graph = StubHolistic.built[-1]
check("the first clip on a new graph is not primed",
      graph.seen == list(range(1, 21)), f"{graph.seen}")

cap, rows, _ = walk(20, extractor=ex)
check("the second clip reuses that graph rather than building another",
      StubHolistic.built[-1] is graph, "a new graph was built")
check("priming is three frames, as cheap insurance against a stale tracker",
      pe.PRIME_FRAMES == 3, str(pe.PRIME_FRAMES))
check("and it primes by showing its own first frame, over and over",
      graph.seen[20:25] == [1, 1, 1, 1, 2]
      and len(graph.seen) == 20 + pe.PRIME_FRAMES + 20,
      f"{graph.seen[19:26]} len={len(graph.seen)}")
check("the discarded priming answers do not reach the caller",
      col0(rows) == [float(n) for n in range(1, 21)], f"{col0(rows)[:4]}")

ex.stop()
cap, rows, _ = walk(20, extractor=ex)
check("a clip after a stop starts clean again, with nothing to flush",
      StubHolistic.built[-1].seen == list(range(1, 21)),
      f"{StubHolistic.built[-1].seen[:4]}")

ex2 = PoseExtractor(mode="fast", frame_skip=2)
_, r1, _ = walk(4, extractor=ex2)
_, r2, _ = walk(4, extractor=ex2)
check("and every clip starts on the same frame-skip phase, primed or not",
      col0(r1) == [0, 0, 3, 3] and col0(r2) == [0, 0, 3, 3],
      f"{col0(r1)} then {col0(r2)}")


# ── Summary ──────────────────────────────────────────────────────────────────
print()
if failures:
    print(f"{len(failures)} FAILED, {passed} passed")
    for name in failures:
        print(f"  - {name}")
    sys.exit(1)
print(f"all {passed} checks passed")
