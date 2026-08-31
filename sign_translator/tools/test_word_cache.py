"""
Checks for the per-word clip cache.

    python tools/test_word_cache.py

Every cache in this project used to be keyed on a whole *sentence*. Type
something that shares nine words with a sentence you typed a minute ago and all
nine were located, scored, post-processed and trimmed again from nothing — work
that does not depend on the sentence at all. word_cache stores the finished clip
once, keyed on the word, and decides staleness with a signature over the files
the clip was derived from.

Two things are worth checking here, and they pull in opposite directions.

The first is that the cache is *correct about being stale*, because the bug it
was built to make impossible is the one the user hit: record a special fix for
`how`, mark the word, and watch the old broken sign play anyway. That needed
three separate processes and a long-lived daemon, and group 10 reproduces it in
that order — the daemon warm, the recording and the marking done from elsewhere.

The second is that it *cannot break a request*. A cache that fails is worse than
no cache, so every unreadable, wrong-shaped, non-finite, truncated or
signature-mismatched entry has to read as an ordinary miss, and a word that
produced nothing must never be remembered as producing nothing.

Everything runs against a fabricated tree in a temp directory. Nothing here may
touch the real caches: clear() and forget() delete files, and data/processed
holds hours of MediaPipe output plus the two flag files the admin page writes.
The tree is checked for isolation before a single delete is attempted and the run
aborts if it is not. No network, no mediapipe, no WLASL index.
"""

import hashlib
import json
import os
import shutil
import sys
import tempfile
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Set before either module is imported. word_cache reads SIGNAI_PROCESSED_DIR at
# import time and sign_animator_v2 rebinds its own PROCESSED_DIR from it, so a
# late assignment would leave the loader scanning one tree and the staleness
# signature the other — and this file deletes files.
TMP = Path(tempfile.mkdtemp(prefix="signai-wordcache-"))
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
from arabic_to_sign import word_cache                            # noqa: E402
import arabic_to_sign.sign_animator_v2 as sa                     # noqa: E402

DIM = sa.FEATURE_DIM
REAL_OPEN = open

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

def usable(rows=30, fill=0.5):
    """
    A clip every validity check in the module accepts.

    Flat on purpose. is_valid_frame wants shoulders and either arms or a hand, so
    a uniform non-zero fill passes; interpolate_hand_gaps finds no dropouts to
    repair; and _stabilize_idle_arm sees both hands present and no movement at
    all, so it decides nothing is idle and returns the clip untouched. That
    leaves the fill value itself as a clean fingerprint for *which source* a clip
    came from, which is what group 10 reads.
    """
    return np.full((rows, DIM), fill, dtype=np.float32)


def npy(rel, arr):
    """Write a landmark file at <processed>/<rel>, creating parents."""
    target = TMP / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    np.save(target, arr)
    return target


def mark(kind, words, invalidate=True):
    """
    Write one of the two flag files.

    invalidate=False writes it the way another process would: the file changes
    and nothing tells this one, which is the case the stat-key memo has to catch
    on its own.
    """
    path = (word_cache.SFIXED_WORDS_FILE if kind == "sfixed"
            else word_cache.FIXED_WORDS_FILE)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({kind: sorted(words)}), encoding="utf-8")
    if invalidate:
        word_cache.invalidate_flags()


def animator():
    """
    A SignAnimator with only what the clip path touches.

    Everything the path actually decides with — is_sfixed, is_fixed, the three
    _check_* locators, _postprocess_clip, get_landmarks_for_word — is the real
    method. Only the network is stubbed out.
    """
    a = sa.SignAnimator.__new__(sa.SignAnimator)
    a.landmark_cache = {}
    a.word_to_videos = {}
    a._fetch_and_extract = lambda *args, **kw: None
    return a


# ── 0. The isolation check, before anything is deleted ───────────────────────
# A hard abort rather than a failed check: if the override were ignored, the very
# next group would start deleting real extracted landmarks. Same shape as
# clearCache.test.mjs group 0, for the same reason.
group("0. the cache is pointed at the temp tree, not the real one")

def inside(p):
    return str(Path(p).resolve()).startswith(str(TMP.resolve()))

isolated = all(inside(p) for p in word_cache.paths.values())
check("all four of word_cache's paths resolve inside the temp root", isolated,
      json.dumps(word_cache.paths))
check("the clip cache sits alongside the sources it is derived from",
      Path(word_cache.paths["wordCache"]).resolve() == (TMP / "word_cache").resolve(),
      word_cache.paths["wordCache"])
# The divergence this pins: is_fixed/is_sfixed read word_cache's registries while
# the six source-directory use sites read the animator's module global. Two
# spellings of the same root would mean a cached clip could be judged fresh
# against a tree it did not come from.
check("the animator resolves the same root",
      Path(sa.PROCESSED_DIR).resolve() == Path(word_cache.PROCESSED_ROOT).resolve(),
      f"{sa.PROCESSED_DIR} vs {word_cache.PROCESSED_ROOT}")
check("and names the same two flag files",
      sa.SignAnimator.FIXED_WORDS_FILE == word_cache.FIXED_WORDS_FILE
      and sa.SignAnimator.SFIXED_WORDS_FILE == word_cache.SFIXED_WORDS_FILE,
      f"{sa.SignAnimator.FIXED_WORDS_FILE} vs {word_cache.FIXED_WORDS_FILE}")
if not isolated:
    print("\nABORTING: refusing to run deletes against a real tree.")
    sys.exit(1)


# ── 1. When the signature moves ──────────────────────────────────────────────
group("1. the signature changes exactly when the finished clip would")
npy("landmarks/how/vidA_0_30.npy", usable())
base = word_cache.signature_for("how")
check("it is a 32-character hex digest",
      len(base) == 32 and all(c in "0123456789abcdef" for c in base), base)
check("stable when nothing moves", word_cache.signature_for("how") == base)
check("case and surrounding whitespace do not matter",
      word_cache.signature_for("  HOW ") == base)

npy("landmarks/how/vidB_0_30.npy", usable())
with_second = word_cache.signature_for("how")
# The case that makes a newly-acquired clip visible: the background queue lands a
# .npy mid-session, which changes which clips are scored at all.
check("a second extracted clip changes it", with_second != base, with_second)

npy("sfix_data/how/clip_001.npy", usable(fill=0.4))
with_clip = word_cache.signature_for("how")
check("a recorded sfix clip changes it before the word is even marked",
      with_clip != with_second, with_clip)

mark("sfixed", ["how"])
marked = word_cache.signature_for("how")
check("and marking the word changes it again", marked != with_clip, marked)
# A timestamp comparison cannot express this pair: the flags are newer than the
# clips, and marking a word months after recording it has to invalidate anyway.
mark("sfixed", [])
check("un-marking returns it to the previous value — it is a function of state, "
      "not a counter", word_cache.signature_for("how") == with_clip)

npy("landmarks/water/vidC_0_30.npy", usable())
check("another word's clips do not affect it",
      word_cache.signature_for("how") == with_clip)
check("and that word gets its own",
      word_cache.signature_for("water") not in (with_clip, base))
check("a word with no data anywhere still has one",
      len(word_cache.signature_for("gizmoish")) == 32)

word_cache.POSTPROCESS_VERSION += 1
bumped = word_cache.signature_for("how")
word_cache.POSTPROCESS_VERSION -= 1
check("bumping POSTPROCESS_VERSION invalidates the word, which is how a "
      "rendering fix reaches clips that were already cached", bumped != with_clip)
check("and putting it back restores the signature",
      word_cache.signature_for("how") == with_clip)


# ── 2. The flag files ────────────────────────────────────────────────────────
# is_fixed and is_sfixed used to open, read and JSON-parse a file per call, and
# _load_raw_landmarks calls both for every word: nine words was eighteen file
# reads before a single frame loaded.
group("2. the flag files are read once per change, not once per word")
mark("fixed", ["water"])
opens = []


def counting_open(path, *a, **kw):
    opens.append(str(path))
    return REAL_OPEN(path, *a, **kw)


# A module global shadows the builtin for the duration, which is the only way to
# count reads that happen inside word_cache without changing it.
word_cache.open = counting_open
try:
    for _ in range(4):
        word_cache.fixed_words()
    check("four calls, one read", len(opens) == 1, str(opens))

    # sfix_recorder.py and the CLI write these files from other processes, so
    # "nobody told us" is the normal case, not the exception.
    mark("fixed", ["water", "store"], invalidate=False)
    got = word_cache.fixed_words()
    check("a write from another process is picked up without being told",
          len(opens) == 2 and got == {"water", "store"}, f"{opens} {sorted(got)}")

    word_cache.invalidate_flags()
    word_cache.fixed_words()
    check("invalidate_flags forces the re-read that an equal-length swap inside "
          "one filesystem tick would otherwise hide", len(opens) == 3, str(opens))

    word_cache.FIXED_WORDS_FILE.unlink()
    word_cache.invalidate_flags()
    check("a missing file reads as no flags", word_cache.fixed_words() == set())
    check("without being opened at all", len(opens) == 3, str(opens))

    word_cache.FIXED_WORDS_FILE.write_text("{not json", encoding="utf-8")
    word_cache.invalidate_flags()
    # No flags is the safe reading: the word falls through to its ordinary source
    # instead of failing the request.
    check("so does a truncated one, without raising",
          word_cache.fixed_words() == set())
    check("having tried to read it", len(opens) == 4, str(opens))
finally:
    del word_cache.open
mark("fixed", [])


# ── 3. Store and load ────────────────────────────────────────────────────────
group("3. a stored clip comes back the way it went in")
word_cache.clear()
sig = word_cache.signature_for("how")
clip = [row for row in usable(12, fill=0.3)]
check("storing reports success", word_cache.store("how", sig, clip) is True)

target = word_cache.CACHE_DIR / "how.npz"
# The file name is a cross-language contract: clear-cache.js deletes
# word_cache/<word>.npz by that exact name.
check("the file is named after the word", target.exists(), str(target))
check("and no temp file was left behind",
      not any(n.name.startswith(".") for n in word_cache.CACHE_DIR.iterdir()),
      str([n.name for n in word_cache.CACHE_DIR.iterdir()]))

out = word_cache.load("how", sig)
check("loading gives the same frames back",
      out is not None and len(out) == 12 and np.allclose(np.stack(out), np.stack(clip)))
check("as float32 frames of the right width",
      out[0].dtype == np.float32 and out[0].shape == (DIM,), str(out[0].shape))

# build_timeline extends these into a shared list and hands the first and last to
# bezier_interpolate_landmarks. A caller writing into one would be writing into
# the cached clip and poisoning every later request in the process.
out[0][:] = 9.0

again = word_cache.load("how", sig)
check("writing into a returned frame does not reach the cache",
      abs(float(again[0][0]) - 0.3) < 1e-6, str(float(again[0][0])))
check("a 2-D array stores as readily as a list of frames",
      word_cache.store("water", word_cache.signature_for("water"),
                       usable(5, fill=0.2)) is True
      and len(word_cache.load("water", word_cache.signature_for("water"))) == 5)


# ── 4. Restarting the daemon ──────────────────────────────────────────────────
group("4. the disk copy is what makes the first request after a restart cheap")
before = word_cache.stats()
# The memory map is everything a restart loses, so emptying it is the closest
# thing to one available in a single process.
word_cache._mem.clear()
out = word_cache.load("how", sig)
after = word_cache.stats()
check("the clip survives losing the memory map",
      out is not None and len(out) == 12)
check("counted as a disk hit, not a memory one",
      after["hits"] == before["hits"] + 1 and after["memHits"] == before["memHits"],
      json.dumps(after))
check("and promoted into memory", after["memory"] >= 1, json.dumps(after))
word_cache.load("how", sig)
final = word_cache.stats()
check("so the read after that does not touch disk at all",
      final["memHits"] == after["memHits"] + 1 and final["hits"] == after["hits"],
      json.dumps(final))


# ── 5. Staleness ─────────────────────────────────────────────────────────────
group("5. a stale entry reads as a miss and deletes itself")
stale = word_cache.stats()["stale"]
check("a signature that does not match misses",
      word_cache.load("how", "0" * 32) is None)
# It can never become valid again — the sources it came from have already moved
# on — so keeping it costs a read on every future request for a word that is
# being re-derived anyway.
check("the file went with it", not target.exists())
check("counted as stale rather than as a plain miss",
      word_cache.stats()["stale"] == stale + 1, json.dumps(word_cache.stats()))
misses = word_cache.stats()["misses"]
check("and the next request for it is an ordinary miss",
      word_cache.load("how", sig) is None
      and word_cache.stats()["misses"] == misses + 1
      and word_cache.stats()["stale"] == stale + 1)


# ── 6. Damaged entries ───────────────────────────────────────────────────────
# Nothing in load may raise. A cache that can fail a request is worse than no
# cache at all, and every one of these is a real way for an .npz to end up wrong:
# a crash mid-write, a shape change upstream, a NaN out of MediaPipe.
group("6. anything unusable reads as a miss, never an error")

def damaged(word, **arrays):
    """An .npz at the name load will look for, holding whatever is given."""
    path = word_cache.CACHE_DIR / f"{word}.npz"
    path.parent.mkdir(parents=True, exist_ok=True)
    with REAL_OPEN(path, "wb") as fh:
        np.savez(fh, **arrays)
    return path


wrong = damaged("shape", frames=np.zeros((3, 4), np.float32), sig=np.array("s"))
check("a clip of the wrong width misses", word_cache.load("shape", "s") is None)
check("and is deleted", not wrong.exists())

nan = usable(4)
nan[2][7] = np.nan
broken = damaged("nan", frames=nan, sig=np.array("s"))
check("a clip with a non-finite value misses", word_cache.load("nan", "s") is None)
check("and is deleted", not broken.exists())

hollow = damaged("empty", frames=np.zeros((0, DIM), np.float32), sig=np.array("s"))
check("a clip of no frames misses", word_cache.load("empty", "s") is None)
check("and is deleted", not hollow.exists())

unsigned = damaged("nosig", frames=usable(4))
check("an entry with no signature misses", word_cache.load("nosig", "s") is None)
check("and is deleted", not unsigned.exists())

torn = word_cache.CACHE_DIR / "torn.npz"
torn.write_bytes(b"PK\x03\x04 not really a zip")
check("a half-written file misses", word_cache.load("torn", "s") is None)
# On Windows an open handle blocks the unlink, which is why load reads the array
# inside a `with np.load(...)` block and drops the file after it closes.
check("and is deleted", not torn.exists())


# ── 7. Nothing is remembered about a word that produced nothing ──────────────
# The saving would be small and the failure mode is a word that stops signing
# until someone clears a cache by hand. The worst a bug in word_cache can do is
# make a request slower.
group("7. only clips that exist are stored")
gone = word_cache.signature_for("gizmoish")
check("an empty clip is not stored", word_cache.store("gizmoish", gone, []) is False)
check("nor is None", word_cache.store("gizmoish", gone, None) is False)
check("no file was created",
      not (word_cache.CACHE_DIR / "gizmoish.npz").exists())
check("and it reads as a miss, so the next request retries the word",
      word_cache.load("gizmoish", gone) is None)
check("a blank word is not stored",
      word_cache.store("   ", gone, [usable(1)[0]]) is False)
# Validation happens before the memory copy is taken, so a rejected clip cannot
# be served from memory either.
check("nor a frame of the wrong width",
      word_cache.store("gizmoish", gone, [np.zeros(7, np.float32)]) is False
      and word_cache.load("gizmoish", gone) is None)
check("nor one carrying a NaN",
      word_cache.store("gizmoish", gone, [np.full(DIM, np.nan, np.float32)]) is False
      and word_cache.load("gizmoish", gone) is None)


# ── 8. The word reaches a filename ───────────────────────────────────────────
# Not tidiness. Words arriving here are resolved vocabulary glosses, but the
# resolver is fed user input, and a separator in a name that is joined onto a
# path writes outside the directory.
group("8. a word cannot write outside the cache directory")
evil = "../../evil"
esig = word_cache.signature_for(evil)
frames = [usable(2)[0], usable(2)[1]]
check("it still stores", word_cache.store(evil, esig, frames) is True)
hashed = word_cache.CACHE_DIR / ("w_" + hashlib.md5(evil.encode("utf-8")).hexdigest() + ".npz")
check("under a hashed name inside the cache directory", hashed.exists(), str(hashed))
check("nothing was written above it",
      not (TMP / "evil.npz").exists() and not (TMP.parent / "evil.npz").exists())
# From disk, not from the memory map, so the hashed name is proven for reads too.
word_cache._mem.pop(evil, None)
check("and it round-trips", word_cache.load(evil, esig) is not None)
check("a Windows-reserved character is hashed too",
      word_cache.store('a"b:c', esig, frames) is True
      and (word_cache.CACHE_DIR / ("w_" + hashlib.md5(b'a"b:c').hexdigest() + ".npz")).exists())
check("so is a name that is nothing but dots",
      word_cache.store("..", esig, frames) is True
      and (word_cache.CACHE_DIR / ("w_" + hashlib.md5(b"..").hexdigest() + ".npz")).exists())
check("and one too long to be a filename",
      word_cache.store("z" * 90, esig, frames) is True
      and (word_cache.CACHE_DIR / ("w_" + hashlib.md5(b"z" * 90).hexdigest() + ".npz")).exists())
check("every file written sits directly in the cache directory",
      all(p.parent == word_cache.CACHE_DIR for p in word_cache.CACHE_DIR.rglob("*")),
      str([str(p) for p in word_cache.CACHE_DIR.rglob("*")]))


# ── 9. Forgetting and wiping ─────────────────────────────────────────────────
group("9. forgetting one word and wiping the lot")
word_cache.clear()
one = word_cache.signature_for("how")
other = word_cache.signature_for("water")
word_cache.store("how", one, [usable(2)[0]])
word_cache.store("water", other, [usable(2)[0]])
check("forget reports that it dropped something", word_cache.forget("how") is True)
check("from disk", not (word_cache.CACHE_DIR / "how.npz").exists())
check("and from memory", word_cache.load("how", one) is None)
check("forgetting it twice is not an error", word_cache.forget("how") is False)
check("the other word is untouched", word_cache.load("water", other) is not None)

# A temp file belongs to whichever process crashed mid-write, and a stray file is
# not this module's output.
(word_cache.CACHE_DIR / ".how.npz.9999.tmp").write_bytes(b"x")
(word_cache.CACHE_DIR / "notes.txt").write_bytes(b"x")
removed = word_cache.clear()
check("clear reports what it deleted", removed == 1, str(removed))
check("and touches nothing it did not write",
      (word_cache.CACHE_DIR / ".how.npz.9999.tmp").exists()
      and (word_cache.CACHE_DIR / "notes.txt").exists())
check("the memory map goes with it", word_cache.stats()["memory"] == 0)
check("clearing an empty cache is not an error", word_cache.clear() == 0)
st = word_cache.stats()
check("stats name the directory and version in use, for the daemon's status",
      st["dir"] == str(word_cache.CACHE_DIR) and st["onDisk"] == 0
      and st["version"] == word_cache.POSTPROCESS_VERSION, json.dumps(st))


# ── 10. The whole path, through the animator ─────────────────────────────────
group("10. get_clip_for_word, from cold to cached")
word_cache.clear()
for stale_dir in ("landmarks", "sfix_data", "my_data"):
    shutil.rmtree(TMP / stale_dir, ignore_errors=True)
mark("sfixed", [])
mark("fixed", [])
npy("landmarks/how/vidA_0_30.npy", usable(30, 0.5))
# Created now rather than later: force_my_data must not be what changes the tree,
# or the signature would move for a reason unrelated to what is being checked.
npy("my_data/how/clip_001.npy", usable(30, 0.25))

daemon = animator()
clip, had = daemon.get_clip_for_word("how")
check("a cold word derives and signs", had is True and len(clip) == 30,
      f"had_source={had} frames={len(clip)}")
check("from the extracted clip", abs(float(clip[0][0]) - 0.5) < 1e-6,
      str(float(clip[0][0])))
check("and was written to the cache", (word_cache.CACHE_DIR / "how.npz").exists())
# Stored under the signature *after* the work, not before it. _load_raw_landmarks
# can extract a new .npy on the way through, and storing under the earlier value
# would have the request that did the expensive work cache something the very
# next request throws away — the cold word, which needs it most.
check("under a signature the next request will agree with",
      word_cache.load("how", word_cache.signature_for("how")) is not None)

# The performance claim, made so it cannot pass by accident: a second process
# must answer without locating a source at all. _mem is cleared first, because it
# is module state this process already filled — leaving it would let the check
# pass off the in-memory map, which a genuinely restarted daemon would not have.
word_cache._mem.clear()
fresh = animator()


def tripwire(word):
    raise AssertionError("the resolve path ran on a cache hit")


fresh._check_cached_landmarks = tripwire
hit, had = fresh.get_clip_for_word("how")
check("a second process answers from the cache without scoring a single clip",
      had is True and len(hit) == 30 and abs(float(hit[0][0]) - 0.5) < 1e-6,
      f"{had} {len(hit)}")
hit[0][:] = 9.0
again, _ = fresh.get_clip_for_word("how")
check("and a caller that writes into the frames it was handed cannot poison it",
      abs(float(again[0][0]) - 0.5) < 1e-6, str(float(again[0][0])))

nothing, had = daemon.get_clip_for_word("gizmoish")
check("a word with no data reports that there was no source",
      len(nothing) == 0 and had is False, f"{len(nothing)} {had}")
check("and is not remembered as unsignable",
      not (word_cache.CACHE_DIR / "gizmoish.npz").exists())

forced, had = daemon.get_clip_for_word("how", force_my_data=True)
check("forcing my_data returns the recording instead",
      had is True and abs(float(forced[0][0]) - 0.25) < 1e-6, str(float(forced[0][0])))
# Bypassed in both directions. A forced clip is not what the ordinary path
# produces and the signature has no way to say so, so writing one into the cache
# would hand a debugging aid to every later request.
check("without overwriting what the ordinary path cached",
      abs(float(word_cache.load("how", word_cache.signature_for("how"))[0][0]) - 0.5) < 1e-6)
ordinary, _ = daemon.get_clip_for_word("how")
check("so the very next ordinary request is unaffected by it",
      abs(float(ordinary[0][0]) - 0.5) < 1e-6, str(float(ordinary[0][0])))


# ── 11. The reported bug, in the order it happened ───────────────────────────
# "I removed it from cache, then recorded sfix, then applied it" — and the same
# broken sign played. Three processes are involved and only one of them is the
# daemon: the recording comes from sfix_recorder.py, the marking from the CLI or
# the admin page, and the daemon that has to notice is already warm. Deleting
# files, which is all the admin page could do, never reached landmark_cache or
# _cached_clip_choice, and get_landmarks_for_word consults the first of those
# before anything else and unconditionally.
group("11. a recorded sfix reaches a daemon that has already served the word")
check("the daemon is warm, which is the precondition for the bug",
      "how" in daemon.landmark_cache
      and "how" in getattr(daemon, "_cached_clip_choice", {}),
      str(sorted(getattr(daemon, "_cached_clip_choice", {}))))

npy("sfix_data/how/clip_001.npy", usable(30, 0.4))    # sfix_recorder.py
marker = animator()                                   # --sfix how, another process
added, failed = marker.sfix_words(["how"])
check("the mark is written and the recording verified",
      added == ["how"] and failed == [], f"{added} {failed}")

fixed_clip, had = daemon.get_clip_for_word("how")
check("the running daemon picks it up on the next request",
      had is True and abs(float(fixed_clip[0][0]) - 0.4) < 1e-6,
      str(float(fixed_clip[0][0])))
check("with the curated clip's hand fade-out on the end",
      len(fixed_clip) == 38, str(len(fixed_clip)))
check("the stale in-memory clip was dropped, not just the file",
      abs(float(daemon.landmark_cache["how"][0][0]) - 0.4) < 1e-6,
      str(float(daemon.landmark_cache["how"][0][0])))
# The same pop fixes a second bug: _cached_clip_choice memoizes "no usable clip
# here" as well as a chosen path, so a word whose clip the background acquirer
# lands mid-session used to stay invisible for the life of the daemon.
check("and the memoized clip choice with it",
      "how" not in daemon._cached_clip_choice,
      str(sorted(daemon._cached_clip_choice)))

marker.unsfix_words(["how"])
back, had = daemon.get_clip_for_word("how")
check("un-marking puts the ordinary clip back",
      had is True and len(back) == 30 and abs(float(back[0][0]) - 0.5) < 1e-6,
      f"{len(back)} {float(back[0][0])}")
warm = word_cache.stats()["memHits"]
daemon.get_clip_for_word("how")
check("and a repeat request re-derives nothing",
      word_cache.stats()["memHits"] == warm + 1, json.dumps(word_cache.stats()))


# ── Summary ──────────────────────────────────────────────────────────────────
print()
shutil.rmtree(TMP, ignore_errors=True)
if failures:
    print(f"{len(failures)} FAILED, {passed} passed")
    for name in failures:
        print(f"  - {name}")
    sys.exit(1)
print(f"all {passed} checks passed")
