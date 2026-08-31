"""
Where a clip for a word comes from when WLASL has never heard of it.

WLASL is 2000 glosses. The vocabulary a user types from is the whole language, so
"we don't have all the words in the world" is not a bug to be fixed once but a gap
that has to keep closing on its own. Three layers do that, cheapest first:

  1. WLASL instances — the 21083 URLs already indexed. This module never reorders
     or drops them, so every word that works today still resolves by exactly the
     same route, at exactly the same cost.

  2. The learned registry — ``data/processed/extra_sources.json``, written by the
     background acquisition worker whenever it lands a clip for a word WLASL does
     not cover. Entries carry the downloaded file's path, so the second time a
     word is asked for, it is a local read.

  3. Pattern sources — hosts that name their files after the word. Measured
     against WLASL's own URLs rather than guessed at:

        aslbricks.org             218/218   100.0%   <word>.mp4, space kept
        files.startasl.com (s3)   584/623    93.7%   <word>.mp4, space -> "-"
        elementalaslconcepts      149/161    92.5%   <word>.mov, space -> "_"
        signstock (signschool)     72/111    64.9%   "SignSchool <Word>.mp4"

     For a given word each URL either exists or 404s, and a 404 costs one round
     trip. signstock is the ragged one and is tried last for it: its 1968 WLASL
     URLs include 1857 under a ``db_uploads/`` path behind an opaque id that no
     template could reach, so the rate above is against the 111 that are named
     after the word at all. The 39 it still misses are variants no template
     reaches either — "SignSchool Cow 2.mp4", "SignSchool bad5.mp4",
     "SignSchool Finance%2C Money.mp4" — and chasing them would cost every word
     an extra 404.

     These are dictionary sites with far more entries than WLASL's 2000 glosses.
     That is what makes a template worth trying for a word WLASL never listed.

A pattern URL is one sign, so it carries no frame window: ``start`` 1, ``end`` -1,
the whole file. That is deliberate, and it is the opposite of the trap that
produced the wrong animation for how/happy/please. Those come from shared lesson
compilations where a gloss occupies frames 2382-2418 of an hour-long video, and
extracting the whole file yields 30 frames sampled across every sign in it.
Nothing here can reintroduce that: a template file holds one sign, and the
YouTube search path in acquire_queue.py refuses anything long enough to be a
lesson.
"""

import hashlib
import json
import os
import re
import threading
import time
from pathlib import Path
from urllib.parse import quote

from config.settings import PROCESSED_DIR
from utils.helpers import setup_logger
from arabic_to_sign import video_fetcher

logger = setup_logger("SourceRegistry")

EXTRA_SOURCES = PROCESSED_DIR / "extra_sources.json"

# ── Pattern sources ──────────────────────────────────────────────────────────
# `seps` is the separator order to try for a multi-word gloss, read off the real
# URLs: aslbricks has "thank%20you.mp4", startasl has "ice-cream.mp4",
# elementalasl has "civil_war.mov". One extra separator per host is enough — a
# third variant doubles the round trips to catch a handful of words.
PATTERN_SOURCES = (
    {
        "label": "aslbricks",
        "template": "http://aslbricks.org/New/ASL-Videos/{name}.mp4",
        "seps": (" ", "-"),
    },
    {
        "label": "startasl",
        "template": ("https://s3-us-west-1.amazonaws.com/files.startasl.com"
                     "/asldictionary/{name}.mp4"),
        "seps": ("-", " "),
    },
    {
        "label": "elementalasl",
        "template": ("https://elementalaslconcepts.weebly.com"
                     "/uploads/2/4/4/5/24454483/{name}.mov"),
        "seps": ("_", "-"),
    },
    {
        "label": "signschool",
        "template": ("https://signstock.blob.core.windows.net/signschool"
                     "/videos/{name}.mp4"),
        "seps": (" ",),
        "prefix": "SignSchool ",
        "title": True,
    },
)

# Only ASCII letters, digits, spaces and hyphens can appear in a word we are
# willing to paste into a URL. Everything else is either a typo or an attempt to
# reach somewhere else on the host.
_SAFE_WORD = re.compile(r"^[a-z0-9][a-z0-9 \-']*$")

# Words a title leaves lowercase. WLASL's one multiword signschool URL is
# "SignSchool%20Fall%20in%20Love.mp4": capitalising every word would ask for
# "Fall%20In%20Love" and 404 on a file that exists.
_TITLE_LOWER = frozenset(
    ("a", "an", "and", "at", "for", "in", "of", "on", "or", "the", "to", "with")
)


def _title_case(word):
    parts = word.split()
    return " ".join(
        p if i and p in _TITLE_LOWER else p.capitalize()
        for i, p in enumerate(parts)
    )


def _slug(word):
    """Filesystem-safe stem for a cached download."""
    return re.sub(r"[^a-z0-9]+", "_", (word or "").strip().lower()).strip("_") or "word"


def pattern_candidates(word):
    """
    URLs that would hold `word` if these hosts have it, in try order.

    Returns instance dicts shaped exactly like WLASL's, so the existing ranking
    and fetching code needs no special case. No network access happens here —
    this only writes down where to look.
    """
    w = (word or "").strip().lower()
    if not w or not _SAFE_WORD.match(w):
        return []

    out = []
    for src in PATTERN_SOURCES:
        seen = set()
        for sep in src["seps"]:
            # The whole filename stem is quoted in one go, so the separator the
            # host uses between its own prefix and the word is encoded the same
            # way as the separators inside a multiword gloss — which is what the
            # real URLs look like.
            stem = (_title_case(w) if src.get("title") else w).replace(" ", sep)
            stem = src.get("prefix", "") + stem
            if stem in seen:
                continue
            seen.add(stem)
            url = src["template"].format(name=quote(stem))
            out.append({
                "path": None,
                "url": url,
                "video_id": f"pat_{src['label']}_{_slug(stem)}",
                # One sign per file: take all of it. See the module docstring on
                # why a frame window here would be a mistake, not a refinement.
                "start": 1,
                "end": -1,
                "source": src["label"],
                "guess": True,
            })
    return out


# ── Learned registry ─────────────────────────────────────────────────────────
# Read through an mtime check rather than once at import: the acquisition worker
# and the request path are different threads in the same process today, but the
# file is also how a restarted daemon inherits everything the last one learned.
#
# Reads are deliberately not locked, only writes. Two threads re-reading at once
# can leave `_cache` and `_mtime` from different passes, and a write can lose a
# cache mutation to a concurrent re-read — but the entry is on disk by then, so
# the next mtime check picks it up. Taking `_lock` on the read path instead would
# deadlock: add_source holds it and calls load_extra itself.

_lock = threading.Lock()
_cache = {"words": {}}
_mtime = None

# Entries add_source accepted but could not get onto disk. On Windows a reader
# with the file open blocks the replace outright (see _replace_over), and the
# forced re-read at the top of the next add_source would then overwrite _cache
# with the disk copy and lose them — so a source that worked would be forgotten
# by the very thread that learned it. Re-applied after every re-read instead: a
# read-only or contended data directory costs the next restart, not this session.
_unpersisted = {}

# Newest first, and the same ceiling add_source enforces.
_MAX_PER_WORD = 5


def _reapply_unpersisted():
    """Put entries that never reached disk back on top of a freshly read cache."""
    if not _unpersisted:
        return
    words = _cache.setdefault("words", {})
    for w, pending in _unpersisted.items():
        have = words.get(w) or []
        urls = {e.get("url") for e in have}
        merged = [e for e in pending if e.get("url") not in urls] + have
        words[w] = merged[:_MAX_PER_WORD]


def _replace_over(tmp, target, attempts=5):
    """
    Move `tmp` onto `target`, retrying past a Windows sharing refusal.

    The retry ladder lives in video_fetcher, which this module already imports and
    which needs the same thing for fetch_state.json; see the docstring there for
    why a rename can fail on Windows and not on POSIX.
    """
    return video_fetcher.replace_over(tmp, target, attempts=attempts)


def load_extra(force=False):
    """The learned registry, re-read only when the file has actually changed."""
    global _cache, _mtime
    try:
        stat = EXTRA_SOURCES.stat()
    except OSError:
        return _cache
    if not force and _mtime == stat.st_mtime_ns:
        return _cache
    try:
        with open(EXTRA_SOURCES, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("words"), dict):
            _cache = data
            _mtime = stat.st_mtime_ns
            _reapply_unpersisted()
    except Exception as e:
        logger.debug(f"could not read {EXTRA_SOURCES.name}: {e}")
    return _cache


def extra_for(word):
    """Learned instances for `word`, newest first."""
    entries = load_extra()["words"].get((word or "").strip().lower()) or []
    return [dict(e) for e in entries]


def add_source(word, url, path=None, source="acquired", start=1, end=-1):
    """
    Record a source that worked, so the next request does not have to find it.

    Rewritten in full under a lock and moved into place, because the daemon reads
    this file from the request thread while the worker writes it.
    """
    global _mtime
    w = (word or "").strip().lower()
    if not w or not url:
        return None
    entry = {
        "path": str(path) if path else None,
        "url": url,
        "video_id": f"acq_{_slug(w)}_{hashlib.md5(url.encode()).hexdigest()[:8]}",
        "start": start,
        "end": end,
        "source": source,
        "at": time.time(),
    }
    with _lock:
        data = load_extra(force=True)
        words = data.setdefault("words", {})
        kept = [e for e in words.get(w, []) if e.get("url") != url]
        words[w] = [entry] + kept[:_MAX_PER_WORD - 1]
        # Named before the try, so the cleanup below cannot trip over an unbound
        # name when it is the mkdir that failed. The pid is in it so a second
        # daemon writing at the same moment cannot have its half-written file
        # moved into place by this one.
        tmp = EXTRA_SOURCES.with_name(f".{EXTRA_SOURCES.name}.{os.getpid()}.tmp")
        try:
            EXTRA_SOURCES.parent.mkdir(parents=True, exist_ok=True)
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=1, ensure_ascii=False)
            _replace_over(tmp, EXTRA_SOURCES)
            _mtime = EXTRA_SOURCES.stat().st_mtime_ns
            # Everything in `data` is now on disk, including anything that had
            # been waiting.
            _unpersisted.clear()
        except Exception as e:
            # Kept in memory so this daemon still uses what it learned. The
            # entry is already in `words`; recording it here is what stops the
            # next forced re-read from dropping it.
            pending = _unpersisted.setdefault(w, [])
            if not any(p.get("url") == url for p in pending):
                pending.insert(0, entry)
                del pending[_MAX_PER_WORD:]
            try:
                os.unlink(tmp)
            except OSError:
                pass
            logger.warning(f"could not persist source for '{w}': {e}")
    return entry


def candidates_for(word, wlasl_instances=None, include_patterns=True):
    """
    Everything worth trying for `word`, best first, as (instance, how) pairs.

    Order is the point. Known URLs — WLASL's index and anything already proven to
    work — are ranked exactly as they were before this module existed, so no word
    that resolves today gets slower or picks a different clip. Guesses are
    appended after that list, never mixed into it: a template URL that happens to
    sit on a fast host must not displace a URL we know serves this word.
    """
    known = list(wlasl_instances or []) + extra_for(word)
    ranked = video_fetcher.rank_instances(known)
    if not include_patterns:
        return ranked
    seen = {(i.get("url") or "") for i, _ in ranked}
    guesses = [c for c in pattern_candidates(word) if c["url"] not in seen]
    return ranked + video_fetcher.rank_instances(guesses)
