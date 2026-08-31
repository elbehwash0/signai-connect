"""
Checks the animator's side of the extraction contract, without mediapipe.

    python tools/test_animator_extract.py

tools/test_extract_window.py pins what PoseExtractor does when it is asked for a
clip. This pins what the animator asks for, which is the half that turns those
capabilities into a faster request:

  * _extract_clip starts the graph and does not stop it. It used to build and
    tear down a Holistic per candidate clip — up to six per word, 0.3-1.5s each,
    inside the request — and the tear-down is the line that is gone. If it ever
    comes back, the seek and sampling work below is paid for and thrown away.
  * _extract_clip caps how much video reaches MediaPipe. The extractor's cap is
    opt-in so the offline dataset tools keep extracting every frame; a request
    has to opt in, and this is where it does.
  * release_extractor exists, closes the graph, and tolerates being called when
    there was never a graph — the daemon calls it on the way out and a crash
    there is a crash in shutdown.

The last group runs the real PoseExtractor against a stub Holistic and a fake
capture, so "one graph across three clips" is counted rather than asserted from
the shape of the code.
"""

import sys
import tempfile
import threading
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

try:
    import torch  # noqa: F401
except ImportError:
    _torch = types.ModuleType("torch")
    _torch.float32 = "float32"
    sys.modules["torch"] = _torch


# ── A MediaPipe that counts graph builds ─────────────────────────────────────

class _Landmark:
    def __init__(self, value):
        self.x = self.y = self.z = value


class _Group:
    def __init__(self, value, count):
        self.landmark = [_Landmark(value) for _ in range(count)]


class _Results:
    def __init__(self, value):
        self.pose_landmarks = _Group(value, 33)
        # Hands are present, because is_usable_clip rejects a clip whose hands
        # were never tracked and these checks are not about that rejection.
        self.left_hand_landmarks = _Group(value, 21)
        self.right_hand_landmarks = _Group(value, 21)


class StubHolistic:
    built = []

    def __init__(self, **kwargs):
        self.kwargs = kwargs
        self.seen = []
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
for _name, _mod in (("mediapipe", _mp),
                    ("mediapipe.solutions", _solutions),
                    ("mediapipe.solutions.holistic", _holistic),
                    ("mediapipe.solutions.drawing_utils", _drawing)):
    sys.modules[_name] = _mod

import numpy as np                                              # noqa: E402
import cv2                                                      # noqa: E402
from data.preprocessing.pose_extractor import PoseExtractor     # noqa: E402
import arabic_to_sign.sign_animator_v2 as sa                    # noqa: E402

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


# ── Scaffolding ──────────────────────────────────────────────────────────────

def bare_animator(extractor):
    """
    A SignAnimator with an extractor and nothing else.

    __init__ loads WLASL, the landmark directories and the fix files; none of
    that is under test here and all of it is slow, so it is skipped outright.
    """
    animator = sa.SignAnimator.__new__(sa.SignAnimator)
    animator.extractor = extractor
    # _extract_clip holds this across start() and process_video() so the acquire
    # worker and a request cannot feed two videos through one Holistic graph at
    # once. __init__ builds it; this animator skipped __init__.
    animator._extract_lock = threading.Lock()
    return animator


class RecordingExtractor:
    """Counts start/stop and remembers how process_video was called."""

    def __init__(self, result="usable"):
        self.starts = 0
        self.stops = 0
        self.calls = []
        self.result = result

    def start(self):
        self.starts += 1

    def stop(self):
        self.stops += 1

    def process_video(self, video_path, frame_start=1, frame_end=-1,
                      max_samples=None):
        self.calls.append({"path": video_path, "start": frame_start,
                           "end": frame_end, "max_samples": max_samples})
        if self.result == "none":
            return None
        if self.result == "handless":
            return np.zeros((30, sa.FEATURE_DIM), dtype=np.float32)
        rows = np.zeros((30, sa.FEATURE_DIM), dtype=np.float32)
        rows[:, 99:] = 0.5          # hands tracked, so is_usable_clip keeps it
        return rows


def extract(animator, tmp, **kw):
    """Run _extract_clip with the landmark cache pointed at a temp directory."""
    real = sa.PROCESSED_DIR
    sa.PROCESSED_DIR = Path(tmp)
    try:
        return animator._extract_clip("skinny", Path("52168.mp4"), "52168",
                                      kw.pop("frame_start", 4985),
                                      kw.pop("frame_end", 5031), **kw)
    finally:
        sa.PROCESSED_DIR = real


tmpdir = tempfile.mkdtemp(prefix="signai-anim-")


# ── 1. The graph outlives the clip ───────────────────────────────────────────
group("1. one clip does not close the graph")

ex = RecordingExtractor()
anim = bare_animator(ex)
rows = extract(anim, tmpdir)
check("the clip extracted", rows is not None and rows.shape[0] == 30,
      str(None if rows is None else rows.shape))
check("the graph was started", ex.starts == 1, str(ex.starts))
check("and never stopped — this is the line that used to cost 0.3-1.5s a clip",
      ex.stops == 0, str(ex.stops))

for _ in range(5):
    extract(anim, tmpdir)
check("six candidate clips still ask for the graph six times",
      ex.starts == 6, str(ex.starts))
check("and still close it none",
      ex.stops == 0, str(ex.stops))

ex_none = RecordingExtractor(result="none")
extract(bare_animator(ex_none), tmpdir)
check("a clip that extracts nothing leaves the graph open too",
      ex_none.stops == 0, str(ex_none.stops))

ex_hand = RecordingExtractor(result="handless")
out = extract(bare_animator(ex_hand), tmpdir)
check("a clip whose hands were never tracked is still rejected",
      out is None, "a handless clip was accepted")
check("and does not close the graph on its way out",
      ex_hand.stops == 0, str(ex_hand.stops))


class ExplodingExtractor(RecordingExtractor):
    def process_video(self, *a, **kw):
        raise RuntimeError("decoder died")


ex_boom = ExplodingExtractor()
out = extract(bare_animator(ex_boom), tmpdir)
check("an extractor that raises is caught rather than sinking the request",
      out is None, "the exception escaped")


# ── 2. The request opts into the sample cap ──────────────────────────────────
group("2. a request bounds what reaches MediaPipe; offline callers do not")

ex = RecordingExtractor()
extract(bare_animator(ex), tmpdir)
check("the default is the 90 frame cap, not 'every frame in the file'",
      ex.calls[0]["max_samples"] == sa.MAX_EXTRACT_SAMPLES,
      str(ex.calls[0]["max_samples"]))
check("the cap the animator imports is the extractor's own",
      sa.MAX_EXTRACT_SAMPLES == 90, str(sa.MAX_EXTRACT_SAMPLES))
check("and the frame window is passed through untouched",
      ex.calls[0]["start"] == 4985 and ex.calls[0]["end"] == 5031,
      str(ex.calls[0]))

ex = RecordingExtractor()
extract(bare_animator(ex), tmpdir, max_samples=12)
check("a caller that wants a different cap gets it",
      ex.calls[0]["max_samples"] == 12, str(ex.calls[0]["max_samples"]))

ex = RecordingExtractor()
extract(bare_animator(ex), tmpdir, max_samples=0)
check("and one that asks for no cap at all is not overridden",
      ex.calls[0]["max_samples"] == 0, str(ex.calls[0]["max_samples"]))


# ── 3. Where the clip is cached ──────────────────────────────────────────────
group("3. the cache file still names the frame window, not just the video")

saved = sorted(p.name for p in
               (Path(tmpdir) / "landmarks" / "skinny").glob("*.npy"))
check("the window is in the filename, so two glosses in one compilation differ",
      saved == ["52168_4985_5031.npy"], str(saved))


def failing_save(*a, **kw):
    raise OSError("read-only volume")


ex = RecordingExtractor()
real_save = sa.np.save
sa.np.save = failing_save
try:
    out = extract(bare_animator(ex), tmpdir)
finally:
    sa.np.save = real_save
check("a cache write that fails still returns the clip to the caller",
      out is not None, "a failed cache write lost the extraction")


# ── 4. release_extractor ─────────────────────────────────────────────────────
group("4. the one place the graph closes")

ex = RecordingExtractor()
anim = bare_animator(ex)
anim.release_extractor()
check("release closes the graph", ex.stops == 1, str(ex.stops))
anim.release_extractor()
check("and closing an already closed graph is not an error",
      ex.stops == 2, str(ex.stops))


class StubbornExtractor(RecordingExtractor):
    def stop(self):
        raise RuntimeError("close() hung")


bare_animator(StubbornExtractor()).release_extractor()
check("an extractor that will not close does not crash daemon shutdown",
      True)


# ── 5. Counted end to end, against the real extractor ───────────────────────
group("5. three clips, one Holistic")

opened = []


class FakeCapture:
    """
    Enough of cv2.VideoCapture to walk, plus a receipt of what it decoded.

    The stub Holistic can only report a frame's pixel value, which wraps at 256,
    so which source frames were decoded is read off `reads` here rather than
    inferred from what the graph saw.
    """

    def __init__(self, total):
        self.total = total
        self.pos = 0
        self.opened = True
        self.reads = []
        opened.append(self)

    def isOpened(self):
        return self.opened

    def get(self, prop):
        if prop == cv2.CAP_PROP_FRAME_COUNT:
            return float(self.total)
        if prop == cv2.CAP_PROP_POS_FRAMES:
            return float(self.pos)
        return 0.0

    def set(self, prop, value):
        if prop != cv2.CAP_PROP_POS_FRAMES:
            return False
        self.pos = max(0, min(self.total, int(value)))
        return True

    def grab(self):
        if self.pos >= self.total:
            return False
        self.pos += 1
        return True

    def read(self):
        if self.pos >= self.total:
            return False, None
        self.pos += 1
        self.reads.append(self.pos)
        return True, np.full((4, 4, 3), self.pos % 256, dtype=np.uint8)

    def open(self, path):
        self.pos = 0
        return True

    def release(self):
        self.opened = False


import data.preprocessing.pose_extractor as pe                  # noqa: E402

built_before = len(StubHolistic.built)
real_extractor = PoseExtractor(mode="fast", frame_skip=0)
anim = bare_animator(real_extractor)
real_cap = cv2.VideoCapture
cv2.VideoCapture = lambda *a, **k: FakeCapture(11498)
try:
    for _ in range(3):
        extract(anim, tmpdir)
finally:
    cv2.VideoCapture = real_cap

check("three clips built exactly one graph",
      len(StubHolistic.built) - built_before == 1,
      f"{len(StubHolistic.built) - built_before} built")

graph = StubHolistic.built[-1]
window = list(range(4985, 5032))            # 47 frames, under the 90 frame cap
check("each clip decoded its own window and nothing outside it",
      [c.reads for c in opened] == [window] * 3,
      f"{[len(c.reads) for c in opened]}")
check("and none of them decoded the 4984 frame prefix to get there",
      all(c.reads[0] == 4985 for c in opened), "a prefix was walked")

expected = 3 * 47 + 2 * pe.PRIME_FRAMES
check("the graph saw every window frame once, plus priming between clips",
      len(graph.seen) == expected, f"{len(graph.seen)} vs {expected}")
check("the clips after the first are primed with their own first frame",
      graph.seen[47:47 + pe.PRIME_FRAMES] == [4985 % 256] * pe.PRIME_FRAMES,
      str(graph.seen[47:47 + pe.PRIME_FRAMES + 1]))

# The case the cap exists for: 18958 of WLASL's 21083 instances say "to the end
# of the file", and for a word pointing at this 11498 frame compilation that was
# 11498 calls into MediaPipe to keep a 30 frame sequence.
del opened[:]
cv2.VideoCapture = lambda *a, **k: FakeCapture(11498)
try:
    extract(anim, tmpdir, frame_start=1, frame_end=-1)
finally:
    cv2.VideoCapture = real_cap
reads = opened[0].reads
check("an open window on an 11498 frame file costs 90 decodes, not 11498",
      len(reads) == sa.MAX_EXTRACT_SAMPLES, str(len(reads)))
check("sampled across the whole file, first frame to last",
      reads[0] == 1 and reads[-1] == 11498, f"{reads[:2]}..{reads[-2:]}")

anim.release_extractor()
check("release closes the real graph as well",
      graph.closed and real_extractor.holistic is None,
      f"closed={graph.closed}")


# ── Summary ──────────────────────────────────────────────────────────────────
print()
if failures:
    print(f"{len(failures)} FAILED, {passed} passed")
    for name in failures:
        print(f"  - {name}")
    sys.exit(1)
print(f"all {passed} checks passed")
