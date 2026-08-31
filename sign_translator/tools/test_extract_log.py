"""
Checks for the record of clips that have already extracted to nothing.

    python tools/test_extract_log.py

A download landing and a download working are different events, and until
extract_log existed nothing in the system could tell them apart. A word whose
video arrives but holds no usable hands was left with a raw file on disk, and
every consequence of that was silent: the file made the word `ready`, the daemon's
`_already_have` reads that tier so nothing looked for a better source, each
request re-ran the identical extraction to reach the identical verdict, and the
word was reported as `acquiring` — telling the user a clip was on its way for one
that had already arrived and could not work. `for` in the real tree is this case:
raw/22993.mp4 on disk, no landmarks, 308 learned sources against 303 words with
landmarks.

So the checks below are mostly about identity — that a verdict is about specific
bytes and not about a name, because that is what lets a better download of the
same word retire it without anyone having to remember to — and about the two
readers that must agree with it: the tier scan, which may not call a dead clip
ready, and build_timeline, which must report `dead_clip` rather than `acquiring`
so the server asks for another source instead of promising a download.

The tier arms are exercised through the real build_renderable_vocab against a
fabricated tree, the same way test_vocab_tiers.py does it, with the same two traps
noted there: np.save appends .npy, and source_registry does not honour
SIGNAI_PROCESSED_DIR so load_extra has to be replaced.
"""

import os
import shutil
import sys
import tempfile
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Before any project import: word_cache reads the override at import time and
# extract_log derives LOG_PATH from it.
TMP = Path(tempfile.mkdtemp(prefix="signai-extractlog-"))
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

import json                                                       # noqa: E402
import time                                                       # noqa: E402
import numpy as np                                                # noqa: E402
from arabic_to_sign import extract_log                             # noqa: E402
from arabic_to_sign import word_cache                              # noqa: E402
import arabic_to_sign.sign_animator_v2 as sa                       # noqa: E402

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

REGISTRY = {"words": {}}
sa.source_registry.load_extra = lambda force=False: REGISTRY


def video(name, body=b"\x00" * 64):
    """A stand-in for a downloaded clip. Only its bytes and stat are read here."""
    target = TMP / "raw" / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(body)
    return target


def npy(rel, rows=12):
    target = TMP / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    np.save(target, np.full((rows, DIM), 0.25, dtype=np.float32))
    return target


def fresh():
    for sub in ("landmarks", "my_data", "sfix_data", "raw"):
        shutil.rmtree(TMP / sub, ignore_errors=True)
    for f in ("fixed_words.json", "sfixed_words.json", "extract_fail.json"):
        (TMP / f).unlink(missing_ok=True)
    REGISTRY["words"] = {}
    extract_log.forget()
    from arabic_to_sign import clip_choice
    clip_choice.forget()


def tiers_of(word_to_videos=None):
    from arabic_to_sign import clip_choice
    clip_choice.forget()
    a = sa.SignAnimator.__new__(sa.SignAnimator)
    a.word_to_videos = word_to_videos or {}
    return a.build_renderable_vocab()


def tier(tiers, word):
    return (tiers.get(word) or {}).get("tier")


def source(tiers, word):
    return (tiers.get(word) or {}).get("source")


# ── 0. Isolation ─────────────────────────────────────────────────────────────
# Hard abort, not a failed check: fresh() deletes landmarks/, my_data/ and the
# flag files, and if the override were ignored those would be the real ones.
group("0. the log and the scan are pointed at the temp tree")
if TMP not in extract_log.LOG_PATH.parents:
    print(f"  ABORT  extract_log writes {extract_log.LOG_PATH}, not under {TMP}")
    sys.exit(1)
if sa.PROCESSED_DIR != TMP:
    print(f"  ABORT  the animator reads {sa.PROCESSED_DIR}, not {TMP}")
    sys.exit(1)
check("the log file sits in the same tree the animator reads",
      extract_log.LOG_PATH == TMP / "extract_fail.json"
      and word_cache.PROCESSED_ROOT == TMP,
      f"{extract_log.LOG_PATH} / {word_cache.PROCESSED_ROOT}")

# ── 1. A verdict is about bytes, not about a name ─────────────────────────────
# The whole reason there is no TTL. Re-running the extractor over the same file at
# the same window cannot produce a different answer, so suppressing it is free —
# and the moment any of the three inputs changes it must stop being suppressed,
# with nobody having to remember to clear anything.
group("1. a recorded failure is identified by the file's own bytes")
fresh()
clip = video("22993.mp4", b"\x00" * 128)
check("an unrecorded clip is not dead", not extract_log.is_dead("for", clip, 1, -1))
extract_log.record("for", clip, 1, -1, "no_usable_hands")
check("and once recorded it is", extract_log.is_dead("for", clip, 1, -1))
check("the same file at a different window is a different attempt",
      not extract_log.is_dead("for", clip, 412, 520))
check("the same file for a different word is too",
      not extract_log.is_dead("they", clip, 1, -1))
check("a missing file is never dead — there is nothing to have a verdict about",
      not extract_log.is_dead("for", TMP / "raw" / "gone.mp4", 1, -1))
check("and recording one writes nothing",
      extract_log.record("for", TMP / "raw" / "gone.mp4") is None)

# Replacing the download is the case this has to get right by itself: a better
# clip for the same word usually arrives under the same name.
time.sleep(0.01)
clip.write_bytes(b"\x00" * 4096)
extract_log.forget()
check("replacing the file retires the verdict without anyone clearing it",
      not extract_log.is_dead("for", clip, 1, -1),
      json.dumps(extract_log.entries_for("for")))

# ── 2. Persistence and clearing ──────────────────────────────────────────────
# Several processes write this file — the daemon, the CLI, probe_sources.py — so
# the memo is validated against the file's stat rather than held for the life of
# the process. forget() stands in for "another process wrote it".
group("2. the record survives the process and can be retired")
fresh()
a = video("a.mp4")
b = video("b.mp4", b"\x01" * 64)
extract_log.record("wolf", a, 1, -1, "no_usable_hands")
extract_log.record("wolf", b, 1, -1, "error: cv2error")
extract_log.forget()
check("both verdicts are read back from disk",
      extract_log.is_dead("wolf", a) and extract_log.is_dead("wolf", b))
check("the file is valid json with a version on it",
      json.loads((TMP / "extract_fail.json").read_text(encoding="utf-8"))
      .get("version") == extract_log.VERSION)
check("dead_words counts clips per word, not words",
      extract_log.dead_words().get("wolf") == 2,
      json.dumps(extract_log.dead_words()))
check("the reason is kept, because a crash and an empty clip are different bugs",
      sorted(e["reason"] for e in extract_log.entries_for("wolf"))
      == ["error: cv2error", "no_usable_hands"],
      json.dumps(extract_log.entries_for("wolf")))
check("clearing one clip leaves the other",
      extract_log.clear("wolf", a) and not extract_log.is_dead("wolf", a)
      and extract_log.is_dead("wolf", b))
check("clearing the word drops the rest",
      extract_log.clear("wolf") and not extract_log.is_dead("wolf", b))
check("clearing something never recorded says so rather than raising",
      extract_log.clear("nosuchword") is False)

# ── 3. The tier scan may not call a dead clip ready ──────────────────────────
# The arm that matters most. `_already_have` returns True on tier == "ready", so a
# word marked ready over a video that extracts to nothing is a word the acquirer
# will never look for again — the same shape as the shared-lesson-clip defect one
# layer up, and the reason both are demoted rather than dropped.
group("3. the WLASL arm: a video on disk that extracts to nothing")
fresh()
good = video("28201.mp4")
bad = video("22993.mp4", b"\x02" * 64)
wlasl = {
    "help": [{"path": str(good), "url": "https://aslbricks.org/28201.mp4",
              "video_id": "28201", "start": 1, "end": -1}],
    "for": [{"path": str(bad), "url": "https://aslbricks.org/22993.mp4",
             "video_id": "22993", "start": 1, "end": -1}],
}
t = tiers_of(wlasl)
check("before any verdict, both words are ready from their local video",
      tier(t, "help") == "ready" and tier(t, "for") == "ready",
      json.dumps([t.get("help"), t.get("for")]))
extract_log.record("for", bad, 1, -1, "no_usable_hands")
t = tiers_of(wlasl)
check("the word whose only video is unextractable is demoted to fetch",
      tier(t, "for") == "fetch", json.dumps(t.get("for")))
check("and labelled so the report can tell it from a word never downloaded",
      source(t, "for") == "dead-clip", json.dumps(t.get("for")))
check("the other word is untouched — this is per file, not per host",
      tier(t, "help") == "ready" and source(t, "help") == "local_video",
      json.dumps(t.get("help")))
check("the demoted word stays in the vocabulary so it can be fetched again",
      "for" in t, json.dumps(sorted(t)))

# Landmarks that already exist outrank all of this: the extraction has happened
# and succeeded, so a stale verdict about the video must not undo it.
npy("landmarks/for/22993_1_-1.npy")
t = tiers_of(wlasl)
check("but landmarks of its own make it ready again regardless of the verdict",
      tier(t, "for") == "ready", json.dumps(t.get("for")))

# ── 4. The learned registry, the other half of the same lie ──────────────────
# A word outside WLASL's glosses only exists in the vocabulary through this
# registry, and `_already_have`'s second arm reads it directly — so a learned entry
# whose file is unextractable used to be doubly invisible: ready in the tier map
# and "already have it" to the queue.
group("4. words the worker learned, whose download does not extract")
fresh()
landed = video("acq_they.mp4")
other = video("acq_quasar.mp4", b"\x03" * 64)
REGISTRY["words"] = {
    "they": [{"path": str(landed), "source": "spreadthesign", "start": 1, "end": -1}],
    "quasar": [{"path": str(other), "source": "aslsignbank", "start": 1, "end": -1}],
}
t = tiers_of()
check("a landed download is ready before anything has tried to extract it",
      tier(t, "they") == "ready" and source(t, "they") == "acquired",
      json.dumps(t.get("they")))
extract_log.record("they", landed, 1, -1, "no_usable_hands")
t = tiers_of()
check("once it extracts to nothing the word is fetch, not ready",
      tier(t, "they") == "fetch", json.dumps(t.get("they")))
check("labelled dead-clip rather than with the host that did answer",
      source(t, "they") == "dead-clip", json.dumps(t.get("they")))
check("the other learned word is unaffected",
      tier(t, "quasar") == "ready", json.dumps(t.get("quasar")))

# A word with two learned sources is only lost when both are dead — one working
# clip is all it ever needed.
second = video("acq_they_2.mp4", b"\x04" * 64)
REGISTRY["words"]["they"].append(
    {"path": str(second), "source": "aslbricks", "start": 1, "end": -1})
t = tiers_of()
check("a second, unjudged source makes it ready again",
      tier(t, "they") == "ready", json.dumps(t.get("they")))
extract_log.record("they", second, 1, -1, "no_usable_hands")
t = tiers_of()
check("and only when every source is dead is it fetch again",
      tier(t, "they") == "fetch" and source(t, "they") == "dead-clip",
      json.dumps(t.get("they")))

# ── 5. What a render does with it ────────────────────────────────────────────
# The request path's half. A dead clip has to be skipped for a different stated
# reason from a word that has not been downloaded, because the two ask for
# opposite things next: the server force-enqueues one to find another source, and
# tells the user the other is on its way.
group("5. the render separates 'here and useless' from 'not here yet'")
fresh()


class _NoHands:
    """An extractor that decodes fine and finds nothing — the whole defect."""
    def __init__(self):
        self.calls = []

    def start(self):
        pass

    def process_video(self, path, frame_start=1, frame_end=-1, max_samples=None):
        self.calls.append(Path(path).name)
        return None


here = video("here.mp4")
animator = sa.SignAnimator.__new__(sa.SignAnimator)
animator.extractor = _NoHands()
ranked_here = [({"path": str(here), "url": "https://aslbricks.org/here.mp4",
                 "video_id": "here", "start": 1, "end": -1}, "direct")]
ranked_nothing = [({"path": None, "url": "https://aslbricks.org/x.mp4",
                    "video_id": "x", "start": 1, "end": -1}, "direct")]

with animator.request_scope(budget_seconds=30, allow_downloads=False):
    check("a clip that extracts to nothing yields no landmarks",
          animator._extract_from_disk("for", ranked_here) is None)
    check("the word is called out as having a dead clip",
          "for" in animator._dead_local, str(animator._dead_local))
    check("and is not also reported as being downloaded",
          "for" not in animator._pending_words, str(animator._pending_words))
    check("the failure was written down, so the next request will not repeat it",
          extract_log.is_dead("for", here, 1, -1),
          json.dumps(extract_log.entries_for("for")))
    # The cost half. The verdict exists to stop a request paying MediaPipe to
    # reach an answer that is already known.
    before = len(animator.extractor.calls)
    animator._extract_from_disk("for", ranked_here)
    check("a second attempt does not run the extractor again",
          len(animator.extractor.calls) == before,
          f"{len(animator.extractor.calls) - before} extra call(s)")
    check("a word with nothing on disk is still reported as being acquired",
          animator._extract_from_disk("store", ranked_nothing) is None
          and "store" in animator._pending_words
          and "store" not in animator._dead_local,
          f"{animator._pending_words} / {animator._dead_local}")

check("the scope leaves nothing behind on the animator",
      getattr(animator, "_dead_local", None) is None,
      str(getattr(animator, "_dead_local", None)))

# ── 6. The reason that reaches the user ──────────────────────────────────────
# build_timeline's own choice, isolated from the extraction path above: given a
# word it could not render, which of the three sentences does it hand back. The
# distinction is load-bearing on the server side — one of these is force-enqueued
# to go and find another source, and one is reported to the browser as a download
# in flight.
group("6. build_timeline names the three ways a word can fail")
timeline = sa.SignAnimator.__new__(sa.SignAnimator)
timeline.get_clip_for_word = lambda w, force_my_data=False: ([], False)
timeline._dead_local = {"for"}
timeline._pending_words = {"store"}
_frames, _bounds, skipped = timeline.build_timeline(["for", "store", "gizmoish"])
reasons = {s["word"]: s["reason"] for s in skipped}
check("a dead clip is reported as dead_clip, not as acquiring",
      reasons.get("for") == "dead_clip", json.dumps(reasons))
check("a word being downloaded is still reported as acquiring",
      reasons.get("store") == "acquiring", json.dumps(reasons))
check("a word with no source anywhere is still no_data",
      reasons.get("gizmoish") == "no_data", json.dumps(reasons))

timeline.get_clip_for_word = lambda w, force_my_data=False: ([], True)
_frames, _bounds, skipped = timeline.build_timeline(["for"])
check("landmarks that trim away to nothing still outrank the dead-clip label",
      skipped[0]["reason"] == "no_valid_frames", json.dumps(skipped))

shutil.rmtree(TMP, ignore_errors=True)

print(f"\n{passed} passed, {len(failures)} failed")
if failures:
    for name in failures:
        print(f"  - {name}")
    sys.exit(1)
print("ALL EXTRACT LOG CHECKS PASSED")



