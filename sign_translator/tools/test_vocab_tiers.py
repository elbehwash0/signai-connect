"""
Checks for what "ready" means in the vocabulary the whole app is sorted by.

    python tools/test_vocab_tiers.py

build_renderable_vocab decides one thing per word — plays now, or has to be
downloaded first — and everything downstream trusts it: the dictionary's badges
and sort order, the daemon's `_already_have` (so what the acquisition queue will
even accept), warm_start's work list, and the tier the API reports. Nothing tested
it. The report in tools/verify_timeline.py asserts the tiers partition the
vocabulary and that the source labels are plausible; it never asks whether a
`ready` word can sign itself.

It could not, for eighteen words. `ready` was `any(child.glob("*.npy"))`, which is
exactly the test clip_choice exists to override: 512 arrays sit under 304 word
directories in the real tree and only 90 carry a frame window, so one lesson video
filed under eight glosses made all eight `ready`. The words played somebody else's
sign — and, because `_already_have` reads this tier, nothing ever went looking for
a clip of their own. `please`, sharing piano's lesson video, is the reported case.

So these checks are mostly about the difference between having a file and owning
one, and about the arms that establish ownership some other way: a recording under
my_data/<word>/ cannot belong to another word, and a WLASL video on disk can be cut
to this word's frame window, which is why that arm still promotes.

Everything runs against a fabricated tree in a temp directory. One patch is needed
to keep it there: source_registry resolves extra_sources.json from
config.settings.PROCESSED_DIR rather than from word_cache.PROCESSED_ROOT, so
SIGNAI_PROCESSED_DIR does not move it and load_extra() would read the real
registry of learned words. It is replaced with a controlled one, which also lets
both of its arms be checked properly.
"""

import os
import shutil
import sys
import tempfile
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Set before any project module is imported: word_cache reads it at import time,
# clip_choice derives its landmarks root from word_cache, and sign_animator_v2
# rebinds its own PROCESSED_DIR from the same place.
TMP = Path(tempfile.mkdtemp(prefix="signai-vocabtiers-"))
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
import numpy as np                                                # noqa: E402
from arabic_to_sign import clip_choice                            # noqa: E402
from arabic_to_sign import word_cache                             # noqa: E402
import arabic_to_sign.sign_animator_v2 as sa                      # noqa: E402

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

# The learned registry, standing in for extra_sources.json. See the note at the
# top: the real file is not moved by SIGNAI_PROCESSED_DIR.
REGISTRY = {"words": {}}
sa.source_registry.load_extra = lambda force=False: REGISTRY


def clip(fill=0.25, rows=12):
    """A landmark array of the shape every consumer assumes. Content is irrelevant
    here — only which directory it sits in and what it is called."""
    return np.full((rows, DIM), fill, dtype=np.float32)


def npy(rel, arr=None):
    target = TMP / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    np.save(target, clip() if arr is None else arr)
    return target


def video(name):
    """A stand-in for a downloaded WLASL video: only its existence is read."""
    target = TMP / "raw" / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"\x00")
    return target


def fresh_tree():
    """Empty every tree this scan reads, and drop both memos."""
    for sub in ("landmarks", "my_data", "sfix_data", "raw"):
        shutil.rmtree(TMP / sub, ignore_errors=True)
    for flags in ("fixed_words.json", "sfixed_words.json"):
        (TMP / flags).unlink(missing_ok=True)
    REGISTRY["words"] = {}
    clip_choice.forget()


def flags(fixed=(), sfixed=()):
    (TMP / "fixed_words.json").write_text(
        json.dumps({"fixed": sorted(fixed)}), encoding="utf-8")
    (TMP / "sfixed_words.json").write_text(
        json.dumps({"sfixed": sorted(sfixed)}), encoding="utf-8")


def tiers_of(word_to_videos=None):
    """
    Run the real scan over whatever the tree currently holds.

    clip_choice is forgotten first rather than waited on: its memo key is a set of
    directory mtimes, and Windows publishes a directory's new last-write time
    lazily — up to a second after the write that caused it. A check that writes
    files and immediately scans would otherwise be racing NTFS's index rather than
    testing anything. test_clip_choice.py group 2 covers the memo itself.
    """
    clip_choice.forget()
    a = sa.SignAnimator.__new__(sa.SignAnimator)
    a.word_to_videos = word_to_videos or {}
    return a.build_renderable_vocab()


def tier(tiers, word):
    return (tiers.get(word) or {}).get("tier")


def source(tiers, word):
    return (tiers.get(word) or {}).get("source")

# ── 0. Isolation, before anything is written or deleted ──────────────────────
# A hard abort rather than a failed check: fresh_tree() deletes landmarks/,
# my_data/ and both flag files, and if the override were ignored those would be
# the real ones — hours of extraction and the two files the admin page writes.
group("0. the scan is pointed at the temp tree, not the real one")
if TMP not in sa.PROCESSED_DIR.parents and sa.PROCESSED_DIR != TMP:
    print(f"  ABORT  the animator reads {sa.PROCESSED_DIR}, not {TMP}")
    sys.exit(1)
if TMP not in clip_choice.LANDMARKS_DIR.parents:
    print(f"  ABORT  clip_choice reads {clip_choice.LANDMARKS_DIR}, not {TMP}")
    sys.exit(1)
check("the animator, clip_choice and word_cache agree on the temp root",
      sa.PROCESSED_DIR == TMP
      and clip_choice.LANDMARKS_DIR == TMP / "landmarks"
      and word_cache.PROCESSED_ROOT == TMP,
      f"{sa.PROCESSED_DIR} / {clip_choice.LANDMARKS_DIR} / {word_cache.PROCESSED_ROOT}")
check("and the flag files the scan reads are in it too",
      sa.SignAnimator.FIXED_WORDS_FILE.parent == TMP,
      str(sa.SignAnimator.FIXED_WORDS_FILE))

# ── 1. The reported case: a word whose only clip belongs to another word ─────
# landmarks/please/zHd4YEFzpwE.npy is piano's lesson video, extracted once with no
# frame window and filed under both. Before this, both words were `ready` and the
# queue would not accept either of them.
group("1. a shared lesson clip is not the word's own clip")
fresh_tree()
npy("landmarks/please/zHd4YEFzpwE.npy")
npy("landmarks/piano/zHd4YEFzpwE.npy")
npy("landmarks/water/eIrjKPTk9Vg.npy")
t = tiers_of()
check("the word sharing a clip is not advertised as ready",
      tier(t, "please") == "fetch", json.dumps(t.get("please")))
check("nor is the other word claiming the same file",
      tier(t, "piano") == "fetch", json.dumps(t.get("piano")))
check("and the label says why, rather than naming the file being demoted",
      source(t, "please") == "shared-clip", json.dumps(t.get("please")))
check("but the word stays in the vocabulary, so it still plays and can be fetched",
      "please" in t and "piano" in t, json.dumps(sorted(t)))
check("a bare clip nobody else claims is still ready",
      tier(t, "water") == "ready" and source(t, "water") == "landmarks",
      json.dumps(t.get("water")))

# ── 2. A cut of a shared video is the word's own, by its name alone ───────────
# What _extract_clip has always written. Every clip produced from here on carries
# a frame window, so it needs no directory listing to prove ownership — which is
# also why the fix cannot regress as the tree grows.
group("2. a clip carrying a frame window is owned by construction")
fresh_tree()
npy("landmarks/how/SiBub8VD5wo.npy")           # the lesson video, five words deep
npy("landmarks/hello/SiBub8VD5wo.npy")
npy("landmarks/happy/SiBub8VD5wo_412_520.npy")  # happy's own window out of it
npy("landmarks/help/SiBub8VD5wo.npy")
npy("landmarks/help/28201_1_-1.npy")            # help also has a real per-word cut
npy("landmarks/sofa/acq_sofa_9f8e7d6c_1_-1.npy")  # what the acquirer writes
t = tiers_of()
check("the word with a window out of the shared video is ready",
      tier(t, "happy") == "ready" and source(t, "happy") == "landmarks",
      json.dumps(t.get("happy")))
check("one own clip is enough, even beside a shared one",
      tier(t, "help") == "ready", json.dumps(t.get("help")))
check("the words left holding only the lesson video are not",
      tier(t, "how") == "fetch" and tier(t, "hello") == "fetch",
      json.dumps([t.get("how"), t.get("hello")]))
check("an acquirer clip is ready — it is minted per word and always bounded",
      tier(t, "sofa") == "ready", json.dumps(t.get("sofa")))

# ── 3. Ownership established by the directory, not by the filename ────────────
# my_data and sfix_data hold recordings made for one word. Two words cannot share
# a file there, so clip_choice is not consulted and a name like clip_000.npy —
# which would look bare and shared in landmarks/ — is fine.
group("3. recordings under my_data and sfix_data are owned by their directory")
fresh_tree()
npy("landmarks/please/zHd4YEFzpwE.npy")
npy("landmarks/piano/zHd4YEFzpwE.npy")
npy("my_data/please/clip_000.npy")
npy("sfix_data/piano/clip_000.npy")
npy("my_data/thanks/clip_000.npy")
npy("sfix_data/thanks/clip_000.npy")
t = tiers_of()
check("a user recording makes a shared-clip word ready again",
      tier(t, "please") == "ready" and source(t, "please") == "my_data",
      json.dumps(t.get("please")))
check("so does a curated sfix clip",
      tier(t, "piano") == "ready" and source(t, "piano") == "sfix_data",
      json.dumps(t.get("piano")))
check("clip_000.npy under two different words is not treated as shared",
      tier(t, "thanks") == "ready", json.dumps(t.get("thanks")))

# ── 4. The flag files are a claim, and are confirmed against the data ─────────
# fix_words checks my_data before writing a flag, but nothing rechecks when the
# recording is later deleted — and the flags are read first, so a stale one used to
# mark a word `ready` before the directory scan could disagree. `hello` in the real
# tree is exactly this: ready/fixed, over a landmarks dir holding nothing but a
# lesson video.
group("4. a flag with no recording behind it does not make a word ready")
fresh_tree()
npy("my_data/how/clip_000.npy")
npy("sfix_data/happy/clip_000.npy")
npy("landmarks/hello/SiBub8VD5wo.npy")
npy("landmarks/how/SiBub8VD5wo.npy")
flags(fixed=["how", "hello"], sfixed=["happy", "goodbye"])
t = tiers_of()
check("a fixed word with its recording is ready, and credited to the flag",
      tier(t, "how") == "ready" and source(t, "how") == "fixed",
      json.dumps(t.get("how")))
check("an sfixed word with its clip is credited to that flag",
      tier(t, "happy") == "ready" and source(t, "happy") == "sfix",
      json.dumps(t.get("happy")))
check("a stale fixed flag no longer masks a shared-only landmarks dir",
      tier(t, "hello") == "fetch" and source(t, "hello") == "shared-clip",
      json.dumps(t.get("hello")))
check("and a stale sfix flag for a word with nothing at all claims nothing",
      "goodbye" not in t, json.dumps(t.get("goodbye")))

# ── 5. The learned registry ──────────────────────────────────────────────────
# The only way a word outside WLASL's glosses enters the vocabulary at all. An
# entry whose file is on disk is ready; an entry that is only a promise is the
# fetch tier's honest case, and keeps the host label it would be fetched from.
group("5. words the background worker learned")
fresh_tree()
landed = npy("landmarks/quasar/acq_quasar_11223344_1_-1.npy")
REGISTRY["words"] = {
    "quasar": [{"path": str(landed), "source": "spreadthesign"}],
    "trombone": [{"path": None, "source": "aslsignbank"}],
    "kayak": [{"path": str(TMP / "landmarks" / "kayak" / "gone.npy"),
               "source": "spreadthesign"}],
}
t = tiers_of()
check("an entry with a file on disk is ready",
      tier(t, "quasar") == "ready", json.dumps(t.get("quasar")))
check("an entry that is only a promise is fetch, labelled with its host",
      tier(t, "trombone") == "fetch" and source(t, "trombone") == "aslsignbank",
      json.dumps(t.get("trombone")))
check("an entry whose file has since been deleted is fetch, not ready",
      tier(t, "kayak") == "fetch", json.dumps(t.get("kayak")))

# ── 6. The WLASL index, and the one case where a demotion is reversed ─────────
# A video on disk still means ready: _extract_clip cuts this word's frame window
# out of it, and a bounded clip is the word's own. That is why the arm order
# matters — a word demoted for holding only a shared clip is promoted again here,
# which is the same reasoning as _load_raw_landmarks preferring the cut over the
# shared clip rather than asking for a download.
group("6. the WLASL index")
fresh_tree()
npy("landmarks/how/SiBub8VD5wo.npy")
npy("landmarks/hello/SiBub8VD5wo.npy")
local = video("28201.mp4")
t = tiers_of({
    "how": [{"path": str(local), "url": "https://aslbricks.org/28201.mp4",
             "video_id": "28201", "start": 1, "end": -1}],
    "hello": [{"path": None, "url": "https://www.youtube.com/watch?v=SiBub8VD5wo",
               "video_id": "SiBub8VD5wo", "start": 1, "end": -1}],
    "store": [{"path": None, "url": "https://www.youtube.com/watch?v=abc123",
               "video_id": "abc123", "start": 1, "end": -1}],
    "gizmoish": [{"path": None, "url": "https://example.com/page.html",
                  "video_id": "x", "start": 1, "end": -1}],
})
check("a word with a video to cut is ready, even holding only a shared clip",
      tier(t, "how") == "ready" and source(t, "how") == "local_video",
      json.dumps(t.get("how")))
check("a word with only a remote instance stays fetch, labelled with the host",
      tier(t, "hello") == "fetch" and source(t, "hello") == "youtube",
      json.dumps(t.get("hello")))
check("a word with no clip at all is fetch, which is what most of them are",
      tier(t, "store") == "fetch" and source(t, "store") == "youtube",
      json.dumps(t.get("store")))
check("a gloss whose every instance is a dead link enters no tier",
      "gizmoish" not in t, json.dumps(t.get("gizmoish")))

# ── 7. What the rest of the system relies on ─────────────────────────────────
# Two invariants, because four other places read this map: the daemon's
# _already_have gates the acquisition queue on it, warm_start walks the fetch tier,
# the API reconciles its own snapshot against it, and the dictionary sorts by it.
group("7. the map as a whole")
fresh_tree()
npy("landmarks/please/zHd4YEFzpwE.npy")
npy("landmarks/piano/zHd4YEFzpwE.npy")
npy("landmarks/water/eIrjKPTk9Vg.npy")
# Two shapes of "not a word": a directory holding something that is not a landmark
# array, and one holding nothing. np.save would append .npy to this name, which is
# how it would stop being the case being tested.
(TMP / "landmarks" / "empty").mkdir(parents=True, exist_ok=True)
(TMP / "landmarks" / "empty" / "notes.txt").write_text("nothing here", encoding="utf-8")
(TMP / "landmarks" / "nothing").mkdir(parents=True, exist_ok=True)
npy("my_data/thanks/clip_000.npy")
t = tiers_of({"store": [{"path": None, "url": "https://www.youtube.com/watch?v=q",
                         "video_id": "q", "start": 1, "end": -1}]})
check("every word has exactly one of the two tiers, and nothing else",
      all((e or {}).get("tier") in ("ready", "fetch") for e in t.values()),
      json.dumps(sorted({(e or {}).get("tier") for e in t.values()})))
check("a directory with no landmark file in it is not a word",
      "empty" not in t and "nothing" not in t, json.dumps(sorted(t)))
check("every ready word can name what it would play",
      all(source(t, w) in ("landmarks", "my_data", "sfix_data", "fixed", "sfix",
                           "acquired", "local_video")
          for w in t if tier(t, w) == "ready"),
      json.dumps({w: source(t, w) for w in t if tier(t, w) == "ready"}))
check("and the words the queue should go and find are the ones it is offered",
      sorted(w for w in t if tier(t, w) == "fetch") == ["piano", "please", "store"],
      json.dumps(sorted(w for w in t if tier(t, w) == "fetch")))

shutil.rmtree(TMP, ignore_errors=True)

print(f"\n{passed} passed, {len(failures)} failed")
if failures:
    for name in failures:
        print(f"  - {name}")
    sys.exit(1)
print("ALL VOCAB TIER CHECKS PASSED")
