"""
Checks for how a word's clip is chosen.

    python tools/test_clip_choice.py

`how`, `happy` and `please` played nonsense no matter what was recorded for them.
The cause is in a directory listing, not in a clip: landmarks/how/SiBub8VD5wo.npy
also sits under happy/, help/, home/ and hello/. One lesson video, extracted once
with no frame window, filed under every word somebody believed it contained.

The scorer cannot catch it, and the reason it cannot is the thing these checks are
built around. A lesson video is *cleanly tracked* — hands in frame throughout,
consecutive samples far enough apart that the movement term saturates, no dropout
run anywhere — so it scores 1.00 while the honest per-word clip, with the tracking
holes every real dictionary clip has, scores 0.75. Group 4 fabricates exactly that
pair and asserts the 0.75 clip wins, because that is the case that was failing.

Three properties beyond "pick the right file":

  * A shared clip is still played when it is all a word has. `please` has one file
    and it is piano's lesson video; a wrong sign is bad and a blank is worse. The
    word is handed to the acquirer instead, once, and the next play is right.
  * A clip carrying a frame window is this word's own by construction. That is
    what _extract_clip has always written, so every clip produced from here on is
    immune to the defect and needs no listing to prove it.
  * The verdict cannot go stale. It decides what a word signs with, so a clip
    landing under a second word has to change it without anything being cleared.

Everything runs against a fabricated tree in a temp directory: no network, no
mediapipe, no WLASL index, and nothing that touches data/processed, which holds
hours of real extraction plus the two flag files the admin page writes.
"""

import json
import os
import shutil
import sys
import tempfile
import time
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Set before any project module is imported. word_cache reads SIGNAI_PROCESSED_DIR
# at import time, clip_choice derives its landmarks root from word_cache, and
# sign_animator_v2 rebinds its own PROCESSED_DIR from the same place — a late
# assignment would leave the three looking at different trees.
TMP = Path(tempfile.mkdtemp(prefix="signai-clipchoice-"))
os.environ["SIGNAI_PROCESSED_DIR"] = str(TMP)

try:
    import torch  # noqa: F401
except ImportError:
    _torch = types.ModuleType("torch")
    _torch.float32 = "float32"
    sys.modules["torch"] = _torch

_mp = types.ModuleType("mediapipe")
_solutions = types.ModuleType("mediapipe.solutions")
_holistic = types.ModuleType("mediapipe.solutions.holistic")
_drawing = types.ModuleType("mediapipe.solutions.drawing_utils")
_holistic.Holistic = object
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
from arabic_to_sign import acquire_queue                         # noqa: E402
from arabic_to_sign import clip_choice                           # noqa: E402
from arabic_to_sign import word_cache                            # noqa: E402
import arabic_to_sign.sign_animator_v2 as sa                     # noqa: E402

DIM = sa.FEATURE_DIM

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

def real_clip(fill=0.25, rows=30):
    """
    A believable per-word dictionary clip: fully tracked, and still.

    Flat, so the movement term is zero and the score comes out at
    0.55 * 1.0 + 0.25 * 0.0 + 0.20 * 1.0 = 0.75. The fill value doubles as a
    fingerprint for which file a check was handed back.
    """
    return np.full((rows, DIM), fill, dtype=np.float32)


def lesson_clip(start=0.10, rows=30):
    """
    What a lesson video extracts to, and why it wins.

    Thirty rows sampled across forty minutes: consecutive frames are unrelated, so
    the mean absolute difference is enormous and min(movement * 100, 1.0) pins at
    its cap. Hands are visible throughout — someone is talking to camera the whole
    time — so coverage is 1.0 and there is no dropout run. Score: 1.00, against
    0.75 for the real clip above. Nothing in the scoring is wrong; it is measuring
    tracking quality, and the tracking is excellent.
    """
    rowvals = start + 0.03 * np.arange(rows, dtype=np.float32)
    return np.repeat(rowvals[:, None], DIM, axis=1).astype(np.float32)


def broken_clip():
    """Right directory, wrong shape — every locator has to step over it."""
    return np.full((1, DIM), 0.9, dtype=np.float32)


def npy(rel, arr):
    """Write a landmark file at <processed>/<rel>, creating parents."""
    target = TMP / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    np.save(target, arr)
    return target


def fresh_tree():
    """Start a group from an empty landmarks/ and no memoized verdicts."""
    shutil.rmtree(TMP / "landmarks", ignore_errors=True)
    (TMP / "landmarks").mkdir(parents=True, exist_ok=True)
    clip_choice.forget()


def fill_of(data):
    return float(np.asarray(data)[0][0])


def settle(timeout=4.0):
    """
    Wait until the landmarks tree stops reporting new directory mtimes.

    Windows does not publish a directory's new last-write time at the moment of
    the write that caused it: the value a listing reports comes from the parent's
    index, which NTFS refreshes lazily, up to about a second later. The memo key
    is exactly those timestamps, so a check that writes ten files and immediately
    calls shared_names() twice can be handed two different keys with nothing at
    all having happened in between — which reads as broken memoization and is not.
    Group 6 is the same fact pointing the other way: it bumps an mtime by hand
    rather than trusting a real write to have moved one yet.
    """
    deadline = time.time() + timeout
    last = clip_choice._tree_key()
    while time.time() < deadline:
        time.sleep(0.12)
        current = clip_choice._tree_key()
        if current == last:
            return True
        last = current
    return False

# ── 0. Isolation, before anything is written or deleted ──────────────────────
# A hard abort rather than a failed check: fresh_tree() deletes a landmarks
# directory, and if the override were ignored that would be the real one. Same
# shape as test_word_cache.py group 0 and clearCache.test.mjs group 0.
group("0. clip_choice is pointed at the temp tree, not the real one")

def inside(p):
    return str(Path(p).resolve()).startswith(str(TMP.resolve()))

isolated = inside(clip_choice.LANDMARKS_DIR)
check("the landmarks root resolves inside the temp root", isolated,
      str(clip_choice.LANDMARKS_DIR))
# The divergence this pins: the animator reads PROCESSED_DIR / "landmarks" in six
# places and clip_choice reads its own module global. Two spellings of the same
# root would mean judging a clip's exclusivity against a tree it did not come from.
check("and is the same directory the animator scores clips from",
      Path(clip_choice.LANDMARKS_DIR).resolve()
      == (Path(sa.PROCESSED_DIR) / "landmarks").resolve(),
      f"{clip_choice.LANDMARKS_DIR} vs {sa.PROCESSED_DIR}")
check("derived from word_cache's root, so staleness and choice agree",
      Path(clip_choice.LANDMARKS_DIR).resolve()
      == (Path(word_cache.PROCESSED_ROOT) / "landmarks").resolve(),
      str(word_cache.PROCESSED_ROOT))
if not isolated:
    print("\nABORTING: refusing to run deletes against a real tree.")
    sys.exit(1)


# ── 1. Reading a clip's name ─────────────────────────────────────────────────
group("1. what a clip's file name says about it")
check("a bare name is a whole video with no window",
      clip_choice.video_id_of("SiBub8VD5wo.npy") == ("SiBub8VD5wo", False))
check("a window makes it one gloss out of that video",
      clip_choice.video_id_of("SiBub8VD5wo_10_40.npy") == ("SiBub8VD5wo", True))
check("the .npy is optional",
      clip_choice.video_id_of("SiBub8VD5wo_10_40") == ("SiBub8VD5wo", True))
# 18958 of WLASL's 21083 instances say "to the end of the file", which reaches
# _extract_clip as end=-1 and lands in the file name as a minus sign.
check("end=-1 — most of the index — still parses",
      clip_choice.video_id_of("zHd4YEFzpwE_1_-1.npy") == ("zHd4YEFzpwE", True))
check("WLASL's numeric ids are names, not windows",
      clip_choice.video_id_of("28201.npy") == ("28201", False))
# Both are real ids in the index. A video id containing an underscore must not be
# read as a window, or a shared lesson clip would pass itself off as word-specific.
check("an id with underscores is not mistaken for a window",
      clip_choice.video_id_of("ZXHHO_DY6_A.npy") == ("ZXHHO_DY6_A", False)
      and clip_choice.video_id_of("SHc7_8aD9Rw.npy") == ("SHc7_8aD9Rw", False))
check("only trailing integers count",
      clip_choice.video_id_of("clip_000.npy") == ("clip_000", False))

# ── 2. Who claims which clip ─────────────────────────────────────────────────
# The tree below is the shape of the real one, shortened. SiBub8VD5wo is the
# lesson video sitting under how/, happy/, help/, home/ and hello/; zHd4YEFzpwE is
# the one under please/ and piano/. The numeric names are WLASL per-gloss clips.
group("2. the map of which clips more than one word claims")
fresh_tree()
npy("landmarks/how/SiBub8VD5wo.npy", lesson_clip())
npy("landmarks/how/28201.npy", real_clip(0.25))
npy("landmarks/happy/SiBub8VD5wo.npy", lesson_clip())
npy("landmarks/happy/26524.npy", real_clip(0.30))
npy("landmarks/hello/SiBub8VD5wo.npy", lesson_clip())
npy("landmarks/please/zHd4YEFzpwE.npy", lesson_clip())
npy("landmarks/piano/zHd4YEFzpwE.npy", lesson_clip())
npy("landmarks/name/SiBub8VD5wo_120_150.npy", real_clip(0.40))
npy("landmarks/left/vidQ_1_9.npy", real_clip(0.45))
npy("landmarks/right/vidQ_1_9.npy", real_clip(0.45))

stems, vids = clip_choice.shared_names()
check("the lesson video is counted under every word that filed it",
      vids.get("SiBub8VD5wo") == 4, json.dumps({k: v for k, v in vids.items()}))
check("a per-gloss clip is claimed once",
      vids.get("28201") == 1 and vids.get("26524") == 1)
check("the cut of the lesson video counts toward the same video id",
      stems.get("SiBub8VD5wo_120_150") == 1)
check("a stem two words wrote is counted twice", stems.get("vidQ_1_9") == 2)
# Memoization is only meaningful once the tree has stopped reporting new
# timestamps — see settle(). Without this the check measures how fast Windows
# flushes directory metadata, which is nobody's contract.
check("the listing settles, so a key means something", settle(),
      "directory mtimes never stopped moving")
clip_choice.forget()
clip_choice.shared_names()
scans_before = clip_choice.stats()["scans"]
clip_choice.shared_names()
check("an unchanged tree is not walked a second time",
      clip_choice.stats()["scans"] == scans_before,
      json.dumps(clip_choice.stats()))


# ── 3. Exclusivity ───────────────────────────────────────────────────────────
group("3. which of those clips a word may call its own")
check("a bare name several words filed is nobody's",
      not clip_choice.is_exclusive("SiBub8VD5wo.npy"))
check("a per-gloss clip only one word has is that word's",
      clip_choice.is_exclusive("28201.npy"))
# The load-bearing case for everything acquired from here on. _extract_clip names
# its output after the window precisely because WLASL serves several glosses from
# one compilation, so a cut of a shared video is word-specific by construction —
# and needs no listing to prove it.
check("a cut of a shared video is word-specific by construction",
      clip_choice.is_exclusive("SiBub8VD5wo_120_150.npy"))
check("but not when two words cut the same window out of it",
      not clip_choice.is_exclusive("vidQ_1_9.npy"))
check("a name nothing has filed yet is not shared",
      clip_choice.is_exclusive("brandNewVid.npy"))

# ── 4. Choosing, on the tree from group 2 ────────────────────────────────────
group("4. the clip a word is actually handed")
# The reported bug, reproduced and then fixed. Scored on tracking quality alone the
# lesson clip wins 1.00 to 0.75 — which is what shipped, and what made `how` play
# forty minutes of unrelated signing sampled thirty times.
lesson_score, lesson_cov = clip_choice.score_clip(lesson_clip())
real_score, real_cov = clip_choice.score_clip(real_clip())
check("the lesson clip really does outscore the per-word clip",
      lesson_score > real_score and abs(lesson_score - 1.0) < 1e-6
      and abs(real_score - 0.75) < 1e-6,
      f"lesson {lesson_score:.4f} vs real {real_score:.4f}")
check("and both look perfectly tracked, which is why score cannot decide this",
      abs(lesson_cov - 1.0) < 1e-6 and abs(real_cov - 1.0) < 1e-6)

opened = []
how = clip_choice.choose("how", load=lambda p: (opened.append(p.name), np.load(p))[1])
check("`how` is handed its own clip, not the higher-scoring lesson one",
      how is not None and how.path.name == "28201.npy", str(how and how.path))
check("and it is reported as the word's own", how is not None and how.exclusive)
check("the frames returned are that file's", how is not None
      and abs(fill_of(how.data) - 0.25) < 1e-6, str(how and fill_of(how.data)))
# The saving that comes with the fix: a clip nobody can claim is not even opened.
# `how` has seven candidates on the real disk and two of them are lesson videos.
check("the lesson clip is never loaded", "SiBub8VD5wo.npy" not in opened,
      json.dumps(opened))
check("and is counted as skipped rather than scored",
      how is not None and how.considered == 1 and how.skipped == 1,
      str(how and (how.considered, how.skipped)))

please = clip_choice.choose("please")
check("`please`, which has nothing else, still gets its shared clip",
      please is not None and please.path.name == "zHd4YEFzpwE.npy",
      str(please and please.path))
check("flagged as not its own, which is the cue to go and find one",
      please is not None and please.exclusive is False)
check("a word with no directory at all is None",
      clip_choice.choose("gizmoish") is None)

# ── 5. When the word's own clips are unusable ────────────────────────────────
group("5. a preference, not a rejection")
fresh_tree()
npy("landmarks/happy/26524.npy", broken_clip())
npy("landmarks/happy/SiBub8VD5wo.npy", lesson_clip())
npy("landmarks/hello/SiBub8VD5wo.npy", lesson_clip())
demoted_before = clip_choice.stats()["demoted"]
happy = clip_choice.choose("happy")
check("an unusable clip of its own does not cost the word its animation",
      happy is not None and happy.path.name == "SiBub8VD5wo.npy",
      str(happy and happy.path))
check("and the fall-through is counted",
      clip_choice.stats()["demoted"] == demoted_before + 1)
check("still flagged as not the word's own", happy is not None
      and happy.exclusive is False)

(TMP / "landmarks" / "empty").mkdir(parents=True, exist_ok=True)
clip_choice.forget()
check("a directory with no clips in it is None", clip_choice.choose("empty") is None)

# A cache that can fail a request is worse than no cache — the same rule word_cache
# is built on. An unreadable file is skipped and reported, never raised.
truncated = TMP / "landmarks" / "happy" / "26524.npy"
truncated.write_bytes(b"not a numpy file")
clip_choice.forget()
warnings = []
again = clip_choice.choose("happy", warn=warnings.append)
check("a corrupt clip is stepped over, not raised",
      again is not None and again.path.name == "SiBub8VD5wo.npy")
check("and is reported once", len(warnings) == 1 and "26524" in warnings[0],
      json.dumps(warnings))


# ── 6. The verdict cannot go stale ───────────────────────────────────────────
group("6. a clip landing under a second word changes the answer")
fresh_tree()
npy("landmarks/left/vidZ.npy", real_clip(0.25))
npy("landmarks/right/other.npy", real_clip(0.30))
check("one word's bare clip is its own", clip_choice.is_exclusive("vidZ.npy"))

# A new word directory changes the listing, so this needs nothing else.
npy("landmarks/middle/vidZ.npy", real_clip(0.25))
check("a new word directory filing the same video is noticed",
      not clip_choice.is_exclusive("vidZ.npy"))

# A file appearing inside a directory that already existed. The mtime is moved
# forward by hand rather than trusted: creating a file does update its directory's
# mtime, but the system clock ticks about every 15 ms and this check writes faster
# than that, so a real change could land inside one tick and read as no change.
# What is under test is that the key covers directory contents at all.
fresh_tree()
npy("landmarks/left/vidY.npy", real_clip(0.25))
npy("landmarks/right/other.npy", real_clip(0.30))
check("one word again", clip_choice.is_exclusive("vidY.npy"))
npy("landmarks/right/vidY.npy", real_clip(0.25))
bumped = time.time_ns() + 2_000_000_000
os.utime(TMP / "landmarks" / "right", ns=(bumped, bumped))
check("a clip added to an existing word directory is noticed too",
      not clip_choice.is_exclusive("vidY.npy"))

# ── 7. Through the animator's source ladder ──────────────────────────────────
group("7. what _load_raw_landmarks does with the verdict")
fresh_tree()
npy("landmarks/how/SiBub8VD5wo.npy", lesson_clip())
npy("landmarks/how/28201.npy", real_clip(0.25))
npy("landmarks/hello/SiBub8VD5wo.npy", lesson_clip())
npy("landmarks/please/zHd4YEFzpwE.npy", lesson_clip(0.20))
npy("landmarks/piano/zHd4YEFzpwE.npy", lesson_clip(0.20))


def animator(**attrs):
    """
    A SignAnimator with only what the raw-source ladder touches.

    is_sfixed, is_fixed, the three _check_* locators and _request_reacquire are all
    the real methods; the flag files simply do not exist in the temp tree, so both
    flags read false. Only the network half is replaced.
    """
    a = sa.SignAnimator.__new__(sa.SignAnimator)
    a.landmark_cache = {}
    a.word_to_videos = {}
    a._fetch_and_extract = lambda *args, **kw: None
    for key, value in attrs.items():
        setattr(a, key, value)
    return a


def boom(*a, **kw):
    raise AssertionError("a word with its own clip went looking for a video")


a = animator(_fetch_and_extract=boom)
raw, source = a._load_raw_landmarks("how")
check("`how` resolves from its own clip, at the cached step",
      raw is not None and source == "cached" and abs(fill_of(raw) - 0.25) < 1e-6,
      f"{source} {raw is not None and fill_of(raw)}")
check("and the verdict is memoized beside the choice",
      a._cached_clip_choice["how"][0].name == "28201.npy"
      and a._cached_clip_choice["how"][1] is True,
      str(a._cached_clip_choice.get("how")))

asked = []
b = animator(reacquire_hook=asked.append)
raw, source = b._load_raw_landmarks("please")
check("`please` still animates from the clip it shares with piano",
      raw is not None and source == "cached" and abs(fill_of(raw) - 0.20) < 1e-6,
      f"{source} {raw is not None and fill_of(raw)}")
check("and a per-word source was asked for", asked == ["please"], json.dumps(asked))
b._load_raw_landmarks("please")
# The queue has no memory of a word it has already satisfied, and already_have is
# true for this one by every measure it can take. Asking twice would mean a second
# download for a word that is only waiting on extraction.
check("asked once per process, not once per request", asked == ["please"],
      json.dumps(asked))

extracted = real_clip(0.77)
c = animator(reacquire_hook=asked.append,
             _fetch_and_extract=lambda w, **kw: extracted)
raw, source = c._load_raw_landmarks("please")
check("a video on disk to cut beats the shared clip",
      raw is not None and source == "wlasl" and abs(fill_of(raw) - 0.77) < 1e-6,
      f"{source} {raw is not None and fill_of(raw)}")
check("and nothing is asked for, because the cut is the fix",
      asked == ["please"], json.dumps(asked))
check("a word with no source at all is still None",
      animator()._load_raw_landmarks("gizmoish") == (None, None))

# A memoized choice outliving the file it names. Reachable now in a way it was not
# before: the acquirer writes into landmarks/<word>/ while the daemon runs,
# retime_clips rewrites clips in place, and the admin page can delete them. The
# memo holds a path, and re-loading it is how a caller is handed a fresh array.
asked2 = []
d = animator(reacquire_hook=asked2.append)
raw, source = d._load_raw_landmarks("how")
check("`how` is memoized on the first call", source == "cached"
      and d._cached_clip_choice["how"][0].name == "28201.npy")
(TMP / "landmarks" / "how" / "28201.npy").unlink()
raw, source = d._load_raw_landmarks("how")
check("a memoized clip that has been deleted does not fail the request",
      raw is not None and source == "cached",
      f"{source} {raw is not None}")
check("it is re-chosen, and what is left is the shared clip",
      raw is not None and abs(fill_of(raw) - 0.10) < 1e-6
      and d._cached_clip_choice["how"][0].name == "SiBub8VD5wo.npy",
      str(d._cached_clip_choice.get("how")))
check("so a per-word source is asked for", asked2 == ["how"], json.dumps(asked2))

# ── 8. Forcing a word the acquirer thinks it already has ─────────────────────
# The queue's whole job is to not chase words that are already renderable, and
# `please` *is* renderable — that is why nothing had ever gone looking for a real
# clip of it. force is the one caller that knows better, and it may bypass exactly
# one check.
group("8. the acquire queue's force flag")
have = {"please", "how"}
q = acquire_queue.AcquireQueue(already_have=lambda w: w in have)  # never started
check("a word the queue believes is done is skipped", q.submit(["please"]) == 0)
check("forcing it is accepted", q.submit(["please"], force=True) == 1)
check("and counted, so the status can show it",
      q.status()["forced"] == 1 and q.status()["queued"] == 1,
      json.dumps(q.status()))
check("but only once while it is in flight",
      q.submit(["please"], force=True) == 0)
check("force does not leak into the ordinary path", q.submit(["how"]) == 0)
check("and does not get a word past the shape rules",
      q.submit(["../etc/passwd", "مرحبا", "z" * 41], force=True) == 0)

q2 = acquire_queue.AcquireQueue(already_have=lambda w: True)
q2._failed["please"] = time.time()
# The loop guard. A forced word is submitted from the render path, which reaches
# that point on every request for the sentence; without the cooldown surviving
# force, a word nothing can find would be re-hunted for as fast as someone can
# press play.
check("a forced word that just failed everywhere still waits out its cooldown",
      q2.submit(["please"], force=True) == 0, json.dumps(q2.status()))
q2._failed["please"] = time.time() - (acquire_queue.RETRY_AFTER + 1)
check("and is accepted once the window has passed",
      q2.submit(["please"], force=True) == 1)


# ── Summary ──────────────────────────────────────────────────────────────────
print()
shutil.rmtree(TMP, ignore_errors=True)
if failures:
    print(f"{len(failures)} FAILED, {passed} passed")
    for name in failures:
        print(f"  - {name}")
    sys.exit(1)
print(f"all {passed} checks passed")
