"""
Clips that have already been through the extractor and produced nothing.

The acquisition path and the extraction path are deliberately separate — the
background worker downloads files and never runs MediaPipe (see acquire_queue's
module docstring), and the first render of a word turns its video into landmarks.
That split has one gap, and this file is the record that closes it: **nothing
remembered that a download had already failed to extract.**

What that cost, concretely. A word whose video lands but whose frames hold no
usable hands — the window is wrong, the signer is out of frame, the file is a
still image with an .mp4 extension — is left with a raw video on disk and no
landmarks. Every consequence of that was silent:

  * The raw video makes the word ``ready``/``local_video`` in the tier scan, and
    ``_already_have`` reads that tier, so the acquirer never went looking for a
    different source. Same shape as the defect clip_choice fixed one layer up: a
    file on disk was being read as an answer.
  * Every request for the word re-decoded the same video and re-ran the extractor
    on it, spending the request's whole local-extraction budget to reach the same
    verdict, and it can never reach a different one — the file, the window and the
    extractor are all unchanged.
  * The word was then reported as ``acquiring``, so the UI said a clip was on its
    way for a word that had already been downloaded and was never going to work.

So a failed extraction is written down here, and the three readers above ask
first. The point is not the cache; it is that "downloaded but unextractable" is
now a state the system can name, count, and act on differently from "not
downloaded yet".

**Keyed by the bytes, not by the name.** The entry records the file's size and
mtime alongside the frame window, so replacing the video — a better download for
the same word, a re-encode, a fixed frame range — retires the verdict by itself.
Re-extracting the identical file is the only thing suppressed, and that is a
deterministic waste. There is deliberately no TTL: unlike a host that might come
back, this outcome cannot change while all three inputs are fixed.

Stdlib only, and that is a constraint rather than an accident: the tier scan, the
animator, the drift tool and the tests all read this, and two of those cannot
import anything that pulls in MediaPipe or torch. It is the lowest module in the
package.
"""

import json
import os
import time
from pathlib import Path

from arabic_to_sign.word_cache import PROCESSED_ROOT

# Deliberately derived from word_cache rather than from config.settings: that one
# is not moved by SIGNAI_PROCESSED_DIR, which is how source_registry's registry
# ends up outside a test's fake tree while everything around it moves.
LOG_PATH = PROCESSED_ROOT / "extract_fail.json"

VERSION = 1

# A ceiling, so a pathological run cannot grow this without bound. Oldest first;
# 4000 is twice the WLASL vocabulary and a word rarely has more than a couple of
# candidate clips on disk.
MAX_ENTRIES = 4000

_cache = None          # parsed contents
_cache_key = None      # (size, mtime_ns) of the file the cache was read from


def _stat_key(path):
    try:
        st = path.stat()
    except OSError:
        return None
    return (st.st_size, st.st_mtime_ns)


def forget():
    """Drop the memo. For tests, and for a caller that edited the file itself."""
    global _cache, _cache_key
    _cache = None
    _cache_key = None


def _load():
    """
    The parsed log, re-read only when the file on disk has changed.

    Several processes write this — the daemon, the CLI, tools/probe_sources.py —
    so the memo is validated against the file's stat rather than held for the
    life of the process.
    """
    global _cache, _cache_key
    key = _stat_key(LOG_PATH)
    if _cache is not None and key == _cache_key:
        return _cache
    data = {"version": VERSION, "clips": {}}
    if key is not None:
        try:
            with open(LOG_PATH, "r", encoding="utf-8") as f:
                raw = json.load(f)
            if isinstance(raw, dict) and isinstance(raw.get("clips"), dict) \
                    and raw.get("version") == VERSION:
                data = raw
            # A file from a different version is discarded rather than migrated:
            # the only thing in it is a list of things not worth retrying, and
            # retrying all of them once is the harmless outcome.
        except Exception:
            pass
    _cache = data
    _cache_key = key
    return data


def _save(data):
    global _cache, _cache_key
    try:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        # The pid is in the temp name for the same reason video_fetcher's is: more
        # than one process writes here, and a shared name would let one move the
        # other's half-written file into place. replace_over is not imported from
        # there because that module reaches torch through utils.helpers, and this
        # one has to stay importable by the tier scan and the drift tool.
        tmp = LOG_PATH.with_suffix(f".json.{os.getpid()}.tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1, ensure_ascii=False)
        delay = 0.01
        for attempt in range(5):
            try:
                os.replace(tmp, LOG_PATH)
                break
            except OSError:
                if attempt == 4:
                    raise
                time.sleep(delay)
                delay *= 2
    except Exception:
        # Losing a verdict costs one repeated extraction. Raising here would fail
        # a render that has already succeeded at everything that matters.
        try:
            os.unlink(tmp)
        except (OSError, NameError, UnboundLocalError):
            pass
        return
    _cache = data
    _cache_key = _stat_key(LOG_PATH)


def key_for(word, path, start=1, end=-1):
    """
    Identity of one extraction attempt, or None if the file is not there.

    None means "no verdict is possible", not "it worked": a missing file cannot be
    the thing a previous failure was about, so callers treat it as not-dead.
    """
    path = Path(path)
    st = _stat_key(path)
    if st is None:
        return None
    word = str(word or "").strip().lower()
    return f"{word}|{path.name}|{st[0]}|{st[1]}|{start}|{end}"


def is_dead(word, path, start=1, end=-1):
    """Has exactly this file, at this window, already extracted to nothing?"""
    k = key_for(word, path, start, end)
    if k is None:
        return False
    return k in _load()["clips"]


def record(word, path, start=1, end=-1, reason="no_usable_hands"):
    """Write down that this clip produced nothing for this word."""
    k = key_for(word, path, start, end)
    if k is None:
        return None
    data = _load()
    clips = dict(data["clips"])
    clips[k] = {
        "word": str(word or "").strip().lower(),
        "file": str(path),
        "window": [start, end],
        "reason": reason,
        "at": time.time(),
    }
    if len(clips) > MAX_ENTRIES:
        for old in sorted(clips, key=lambda c: clips[c].get("at", 0))[
                :len(clips) - MAX_ENTRIES]:
            del clips[old]
    _save({"version": VERSION, "clips": clips})
    return k


def clear(word, path=None, start=1, end=-1):
    """
    Retire a verdict. With no path, every verdict for the word.

    Called when a clip does extract, which is the case a stale entry would be
    worst in: a word whose file was replaced by a working one must not stay
    suppressed because the old bytes failed. The stat key already covers that, so
    this is belt and braces — and it is what a re-download should do explicitly.
    """
    data = _load()
    clips = data["clips"]
    if path is not None:
        k = key_for(word, path, start, end)
        if k is None or k not in clips:
            return False
        remaining = {c: v for c, v in clips.items() if c != k}
    else:
        w = str(word or "").strip().lower()
        remaining = {c: v for c, v in clips.items() if v.get("word") != w}
        if len(remaining) == len(clips):
            return False
    _save({"version": VERSION, "clips": remaining})
    return True


def dead_words():
    """word -> how many of its clips have been tried and found unusable."""
    counts = {}
    for entry in _load()["clips"].values():
        w = entry.get("word")
        if w:
            counts[w] = counts.get(w, 0) + 1
    return counts


def entries_for(word):
    """Every recorded verdict for one word, newest last. For reporting."""
    w = str(word or "").strip().lower()
    found = [dict(e) for e in _load()["clips"].values() if e.get("word") == w]
    found.sort(key=lambda e: e.get("at", 0))
    return found
