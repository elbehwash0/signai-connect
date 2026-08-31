# arabic_to_sign/word_cache.py

"""
The per-word clip cache
━━━━━━━━━━━━━━━━━━━━━━━
Every cache in this project was keyed on a whole *sentence*: one directory of
rendered frames per typed sentence, named after a hash of it. Type something
that shares nine words with a sentence you typed a minute ago and all nine words
are located, loaded, post-processed and trimmed again from nothing. The work is
identical every time — a word's clip does not depend on the sentence around it —
so this stores the finished clip once, keyed on the word.

What is stored is the *end* of the chain, not the start: the frames
build_timeline is about to extend into the timeline, after _load_raw_landmarks
has chosen a source, _postprocess_clip has repaired and stabilised it, and
trim_and_repair_frames has cut the dead head and tail off. That is the whole of
the per-word cost and none of it is cheap — a my_data lookup loads and scores
fifteen clips, interpolate_hand_gaps and _stabilize_idle_arm walk every frame,
and the trim walks it twice more.

Staleness is decided by a signature rather than a timestamp, because the answer
depends on files this module does not own: which clips sit in the three source
directories, and whether the word is marked fixed or sfixed. Recording an sfix
for `how` and running `--sfix how` changes the signature, so the stale clip is
ignored on the next request without anyone having to remember to clear anything
first. That is the specific failure this is built to make impossible — a
recorded fix the renderer never picks up.

Only non-empty clips are stored. A word that produced nothing is not remembered
as producing nothing: the saving would be small and the failure mode is a word
that stops signing until someone clears a cache by hand. The worst a bug in here
can do is make a request slower.
"""

import hashlib
import json
import os
import re
import sys
from pathlib import Path

import numpy as np

sys.path.append(str(Path(__file__).parent.parent))

from config.settings import PROCESSED_DIR, FEATURE_DIM

# Bump this whenever anything downstream of _load_raw_landmarks changes the
# frames it produces: any of _postprocess_clip's three steps
# (interpolate_hand_gaps, _stabilize_idle_arm, _add_hand_fadeout),
# trim_and_repair_frames, or is_valid_frame's idea of a usable frame. Everything
# stored under an older number is then ignored and re-derived, which is the only
# way a rendering fix reaches words that were already cached.
POSTPROCESS_VERSION = 1

# One variable moves every path this module reads, so a check can build a fake
# tree laid out exactly like the real one and have the layout itself be what is
# under test. Same reasoning as SIGNAI_PROJECT_ROOT in api-server/clear-cache.js,
# and for the same reason: this module's paths are ones a check would otherwise
# have to delete real MediaPipe output to exercise.
_ENV_PROCESSED = os.environ.get("SIGNAI_PROCESSED_DIR")
PROCESSED_ROOT = Path(_ENV_PROCESSED) if _ENV_PROCESSED else Path(PROCESSED_DIR)

_ENV_CACHE = os.environ.get("SIGNAI_WORD_CACHE_DIR")
CACHE_DIR = Path(_ENV_CACHE) if _ENV_CACHE else (PROCESSED_ROOT / "word_cache")

# The three places a clip can come from, in the order _load_raw_landmarks tries
# them. All three go into the signature: which one wins depends on the flags, so
# a clip appearing in a higher-priority directory has to invalidate the entry
# even though the directory that supplied the cached clip has not changed.
SOURCE_DIRS = ("sfix_data", "my_data", "landmarks")

FIXED_WORDS_FILE = PROCESSED_ROOT / "fixed_words.json"
SFIXED_WORDS_FILE = PROCESSED_ROOT / "sfixed_words.json"

# Everything a path join must not receive. Not tidiness: `word` reaches a
# filename, so a separator or a reserved character in it would write outside this
# directory.
_UNSAFE = re.compile(r'[\x00-\x1f<>:"/\\|?*]')

# word -> (signature, frames as one 2-D array). Bounded by the vocabulary, which
# is 289 words with data: at ~40 frames of 225 float32 each that is around 10 MB
# fully warm, so there is nothing here worth evicting.
_mem = {}

# path -> (stat key, set of words), for the two flag files.
_flags = {}

_stats = {"hits": 0, "memHits": 0, "misses": 0, "stale": 0, "writes": 0, "drops": 0}

# The paths in use, so a check can assert it is not pointed at the real tree.
paths = {
    "processed": str(PROCESSED_ROOT),
    "wordCache": str(CACHE_DIR),
    "fixedWords": str(FIXED_WORDS_FILE),
    "sfixedWords": str(SFIXED_WORDS_FILE),
}

def _file_for(word):
    """
    The .npz holding one word's clip.

    Words arriving here are resolved vocabulary glosses — ASCII, occasionally
    with a space — so the file is named after the word itself, which is also the
    name api-server/clear-cache.js deletes. The hashed fallback exists only so a
    word carrying a path separator cannot escape the directory.
    """
    name = str(word).strip()
    if (not name) or name in (".", "..") or _UNSAFE.search(name) or len(name) > 80:
        name = "w_" + hashlib.md5(str(word).encode("utf-8")).hexdigest()
    return CACHE_DIR / f"{name}.npz"


def _drop_file(target):
    try:
        os.unlink(target)
        return True
    except OSError:
        return False


def _stat_key(path):
    try:
        st = os.stat(path)
    except OSError:
        return None
    return (st.st_mtime_ns, st.st_size)


def _flag_set(path, key):
    """
    The words listed in one of the two flag files, re-read only when it changes.

    is_fixed and is_sfixed used to open, read and JSON-parse a file per call, and
    _load_raw_landmarks calls both for every word of every sentence — nine words
    is eighteen file reads before a single frame is loaded. The stat is the memo
    key rather than a TTL because the file is small, rarely written, and written
    by this process, so "has it changed" has an exact answer; a TTL would only
    choose between a stale answer and a wasted read.
    """
    stat_key = _stat_key(path)
    cached = _flags.get(path)
    if cached is not None and cached[0] == stat_key:
        return cached[1]

    words = set()
    if stat_key is not None:
        try:
            with open(path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            words = {str(w).lower().strip() for w in (data.get(key) or [])}
        except Exception:
            # Missing, truncated or reshaped. No flags is the safe reading: the
            # word falls through to its ordinary source instead of failing.
            words = set()

    _flags[path] = (stat_key, words)
    return words

def fixed_words():
    """The words pinned to my_data, read from disk at most once per change."""
    return _flag_set(FIXED_WORDS_FILE, "fixed")


def sfixed_words():
    """The words pinned to sfix_data, read from disk at most once per change."""
    return _flag_set(SFIXED_WORDS_FILE, "sfixed")


def invalidate_flags():
    """
    Forget the memoized flag files.

    Called after either file is written. The stat key would usually catch it on
    its own — adding or removing a word changes the file's length — but a swap of
    two equal-length words inside one filesystem timestamp tick would not, and
    the whole point of this module is that marking a word takes effect.
    """
    _flags.clear()


def _listing(path):
    """
    (name, mtime_ns, size) for every file in a source directory, sorted.

    The names matter as much as the times: _check_my_data_landmarks scores only
    the last fifteen clips of a sorted listing, so adding a sixteenth changes
    which clips are considered at all, without changing any of the first fifteen.
    """
    entries = []
    try:
        with os.scandir(path) as it:
            for entry in it:
                if not entry.is_file():
                    continue
                try:
                    st = entry.stat()
                except OSError:
                    continue
                entries.append((entry.name, st.st_mtime_ns, st.st_size))
    except OSError:
        return []
    entries.sort()
    return entries

def signature_for(word):
    """
    A fingerprint of everything the finished clip for `word` depends on.

    Deliberately not a timestamp comparison. The clip is derived from files in up
    to three directories and from two flag files, any of which can change without
    the others, and "is the cache file newer than its inputs" cannot express
    that — a word marked sfixed months after its sfix clip was recorded has newer
    flags and older clips. Hashing the inputs can express it, and it makes the
    case that matters invalidate on its own: record an sfix, mark the word, and
    the next request re-derives.

    Cheap enough to run per word per request: two stats for the flag files, both
    memoized, and a scandir of at most three small directories, two of which
    usually do not exist.

    One honest limit — a source clip rewritten in place, to the same byte length,
    inside one filesystem timestamp tick is invisible here. Bumping
    POSTPROCESS_VERSION or clearing the word is the answer to that, and nothing
    in the pipeline rewrites a clip that way: extraction writes a new file name.
    """
    word = str(word).lower().strip()
    parts = [
        "v%d" % POSTPROCESS_VERSION,
        word,
        "fix=1" if word in fixed_words() else "fix=0",
        "sfix=1" if word in sfixed_words() else "sfix=0",
    ]
    for source in SOURCE_DIRS:
        listing = _listing(PROCESSED_ROOT / source / word)
        parts.append(
            source + "=" + ";".join("%s:%d:%d" % row for row in listing)
        )
    return hashlib.md5("|".join(parts).encode("utf-8")).hexdigest()


def _frames_from(arr):
    """
    Hand back one frame per row, each its own array.

    build_timeline extends these into a shared list and passes the first and last
    to bezier_interpolate_landmarks, so a caller that writes into a frame would be
    writing into the cached clip and poisoning every later request in the process.
    _check_cached_landmarks already follows the same rule — it memoizes which file
    it chose and re-loads it rather than handing out the array — and this is the
    same hazard one layer up.
    """
    return [row.copy() for row in arr]

def load(word, signature):
    """
    The cached clip for `word`, or None.

    Anything short of an exact signature match is a miss, and a miss deletes the
    file. A stale entry can never become valid again — the sources it came from
    have already moved on — so keeping it costs a read on every future request for
    a word that is being re-derived anyway.

    Nothing in here raises. A cache that can fail a request is worse than no
    cache, so every unreadable, wrong-shaped or non-finite entry reads as a miss.
    """
    word = str(word).lower().strip()

    entry = _mem.get(word)
    if entry is not None:
        if entry[0] == signature:
            _stats["memHits"] += 1
            return _frames_from(entry[1])
        _mem.pop(word, None)

    target = _file_for(word)
    try:
        # The handle is opened here rather than left to np.load. np.load transfers
        # ownership of the file to NpzFile *before* constructing it, so when the
        # file is not really a zip, NpzFile.__init__ raises and that handle is
        # never closed. On Windows an open handle blocks the unlink below, which
        # would make a corrupt entry undeletable — re-read, and re-failed, on
        # every future request for the word. That is the one failure mode this
        # module claims to be free of, so the handle is ours to close.
        with open(target, "rb") as fh:
            with np.load(fh, allow_pickle=False) as data:
                if str(data["sig"].item()) != signature:
                    raise ValueError("signature")
                arr = np.array(data["frames"], dtype=np.float32)
    except FileNotFoundError:
        _stats["misses"] += 1
        return None
    except Exception:
        _drop_file(target)
        _stats["stale"] += 1
        return None

    if (arr.ndim != 2 or arr.shape[0] == 0 or arr.shape[1] != FEATURE_DIM
            or not bool(np.isfinite(arr).all())):
        _drop_file(target)
        _stats["stale"] += 1
        return None

    _mem[word] = (signature, arr)
    _stats["hits"] += 1
    return _frames_from(arr)

def store(word, signature, frames):
    """
    Remember the finished clip for `word`.

    Written to a temp name and renamed, so neither a crash nor a second daemon
    writing the same word can leave a half-written .npz for the next request to
    find. The memory copy is kept even when the disk write fails: the in-process
    saving does not depend on the file, and a read-only or full disk should not
    also cost the repeat-word case.

    An empty clip is not stored — see the module docstring.
    """
    word = str(word).lower().strip()
    if not word or frames is None or len(frames) == 0:
        return False

    try:
        arr = np.stack([
            np.asarray(f, dtype=np.float32).reshape(-1) for f in frames
        ]).astype(np.float32)
    except Exception:
        return False
    if arr.ndim != 2 or arr.shape[1] != FEATURE_DIM or not bool(np.isfinite(arr).all()):
        return False

    _mem[word] = (signature, arr)

    target = _file_for(word)
    tmp = target.with_name(".%s.%d.tmp" % (target.name, os.getpid()))
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        # np.savez appends .npz to a *name*, which would defeat the rename. Given
        # an open handle it writes exactly where it is told.
        with open(tmp, "wb") as fh:
            np.savez(fh, frames=arr, sig=np.array(signature))
        os.replace(tmp, target)
    except Exception:
        _drop_file(tmp)
        return False

    _stats["writes"] += 1
    return True

def forget(word):
    """Drop one word from memory and disk. True if anything was there."""
    word = str(word).lower().strip()
    dropped = _mem.pop(word, None) is not None
    if _drop_file(_file_for(word)):
        dropped = True
    if dropped:
        _stats["drops"] += 1
    return dropped


def clear():
    """
    Drop every cached clip. Returns the number of files deleted.

    Only .npz files, so a temp file from a crashed write is left for its owner and
    nothing outside this module's own output is touched.
    """
    _mem.clear()
    removed = 0
    try:
        names = os.listdir(CACHE_DIR)
    except OSError:
        return 0
    for name in names:
        if not name.endswith(".npz"):
            continue
        if _drop_file(CACHE_DIR / name):
            removed += 1
    _stats["drops"] += removed
    return removed


def stats():
    """Counters plus what is actually resident, for the daemon's status output."""
    on_disk = 0
    try:
        on_disk = sum(1 for n in os.listdir(CACHE_DIR) if n.endswith(".npz"))
    except OSError:
        pass
    return dict(
        _stats,
        memory=len(_mem),
        onDisk=on_disk,
        dir=str(CACHE_DIR),
        version=POSTPROCESS_VERSION,
    )

