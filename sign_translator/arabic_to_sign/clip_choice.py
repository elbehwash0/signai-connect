# arabic_to_sign/clip_choice.py

"""
Which pre-extracted clip actually belongs to a word
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`how`, `happy` and `please` animated as nonsense no matter what was recorded for
them, and the reason is visible in a directory listing rather than in any clip.
data/processed/landmarks/how/ holds SiBub8VD5wo.npy — and so do happy/, help/,
home/ and hello/. It is one lesson video, run through the extractor once with no
frame window, and filed under every word somebody believed it contained. Thirty
rows sampled across forty minutes of a person talking is not the sign for `how`;
it is not the sign for anything.

Scoring cannot tell the difference, and it is worth being exact about why, because
the scorer is not broken. It rewards coverage, movement, and the absence of
dropout runs — "is this clip cleanly tracked". A lesson video is cleanly tracked:
someone's hands are in frame throughout, consecutive samples are seconds or
minutes apart so the movement term saturates at its cap, and there is no hole
anywhere. It scores near 1.00, while the honest per-word clip — with the tracking
gaps every real dictionary clip has — scores lower. The best-looking file in the
directory was reliably the one that was not the word.

What separates them needs no video and no model. A file name that appears under
more than one landmarks/<word>/ cannot be specific to any of them. And the fix
for every *future* clip is already in the tree: _extract_clip names its output
{video_id}_{frame_start}_{frame_end}.npy precisely because WLASL serves several
glosses from one compilation, so a correctly cut clip carries its window in its
name and is word-specific by construction. dataset_builder.py wrote bare
{video_id}.npy with no bounds at all, and that is exactly the set of files to
demote.

A preference, not a rejection. When a shared clip is all a word has — please/
holds one file, which is piano's lesson video — it is still returned. A wrong sign
is bad and a blank is worse, and the wrong sign is what the user sees today. The
caller is told the clip is not the word's own so it can ask the acquirer for a
per-word source; the next play is then right without anyone clearing anything,
because a new file under landmarks/<word>/ moves word_cache's signature on its
own.
"""

import os
import re
import sys
from collections import namedtuple
from pathlib import Path

import numpy as np

sys.path.append(str(Path(__file__).parent.parent))

from config.settings import FEATURE_DIM
from arabic_to_sign import word_cache

# Derived from word_cache rather than resolved from config.settings a second time,
# so "where processed data lives" has one definition and a check can move the
# whole tree with one environment variable. test_word_cache.py group 0 already
# asserts the animator agrees with word_cache about this root; the same reasoning
# applies here, and disagreement would mean judging a clip against a tree it did
# not come from.
LANDMARKS_DIR = word_cache.PROCESSED_ROOT / "landmarks"

# The trailing frame window _extract_clip appends. Greedy on purpose: the bounds
# are the last two components, and a video id can itself contain underscores and
# digits — ZXHHO_DY6_A and SHc7_8aD9Rw are both real ids in the index. `end` is
# -1 for "to the end of the file" more often than not, hence the optional sign.
_BOUNDS = re.compile(r"^(?P<vid>.+)_(?P<start>-?\d+)_(?P<end>-?\d+)$")

# Where the hand landmarks start in a feature row. The pose block occupies
# everything before it, and pose is present in a lesson video as reliably as in a
# dictionary clip, so only these columns say anything about the sign.
HANDS_FROM = 99

Choice = namedtuple("Choice", "data path exclusive considered skipped score coverage")

# (tree key, {stem: words claiming it}, {video id: words claiming it})
_shared = None

_stats = {"scans": 0, "demoted": 0}


def video_id_of(name):
    """
    (video id, does this name carry a frame window) for one clip file or stem.

    'SiBub8VD5wo.npy'        -> ('SiBub8VD5wo', False)   whole file, no bounds
    'SiBub8VD5wo_10_40.npy'  -> ('SiBub8VD5wo', True)    one gloss out of it
    '28201.npy'              -> ('28201', False)         WLASL's numeric ids
    """
    stem = name[:-4] if str(name).endswith(".npy") else str(name)
    match = _BOUNDS.match(stem)
    if match:
        return match.group("vid"), True
    return stem, False


def _tree_key():
    """
    (name, mtime) for every word directory under landmarks/.

    Exact rather than a TTL, because this decides which clip a word signs with and
    a stale verdict is the failure this module exists to remove. Creating a file
    inside a directory moves that directory's mtime, so a clip landing in
    landmarks/please/ is noticed here without the walk below running.

    os.stat(entry.path) rather than the free entry.stat(): on Windows a scandir
    entry's timestamps come from the parent directory's index, which NTFS updates
    lazily — up to about a second after the write that changed it. Reading them
    means the key can move on its own with nothing having happened, and every move
    costs a full walk of ~289 directories on a request. The authoritative stat is
    one syscall per word directory, well under a millisecond for the whole tree,
    and only on a word_cache miss; a warm word never reaches this module.
    """
    entries = []
    try:
        with os.scandir(LANDMARKS_DIR) as it:
            for entry in it:
                if not entry.is_dir():
                    continue
                try:
                    entries.append((entry.name, os.stat(entry.path).st_mtime_ns))
                except OSError:
                    continue
    except OSError:
        return ()
    entries.sort()
    return tuple(entries)


def _scan():
    """How many distinct words claim each stem, and each video id."""
    stems, vids = {}, {}
    try:
        words = sorted(p for p in LANDMARKS_DIR.iterdir() if p.is_dir())
    except OSError:
        return {}, {}
    for word_dir in words:
        try:
            names = [p.name for p in word_dir.glob("*.npy")]
        except OSError:
            continue
        for name in names:
            stem = name[:-4]
            stems.setdefault(stem, set()).add(word_dir.name)
            vid, _bounded = video_id_of(stem)
            vids.setdefault(vid, set()).add(word_dir.name)
    _stats["scans"] += 1
    return ({s: len(w) for s, w in stems.items()},
            {v: len(w) for v, w in vids.items()})


def shared_names():
    """
    ({stem: count}, {video id: count}) for the whole landmarks tree, memoized.

    Cost, since this sits on the request path: one scandir of landmarks/ plus a
    stat per word directory to build the key — a few milliseconds for the 289
    directories that exist — and a full walk only when the key moves. It is
    consulted once per word per *derive*, and a word_cache hit never reaches this
    module at all, so a warm sentence pays nothing.

    Worth knowing which way staleness would err: a clip _extract_clip has just
    written is exclusive by construction, from its name alone, so extraction never
    waits on this map being fresh. The map only ever adjudicates bare names, and
    nothing at runtime writes one — only dataset_builder.py does, offline.
    """
    global _shared
    key = _tree_key()
    if _shared is not None and _shared[0] == key:
        return _shared[1], _shared[2]
    stems, vids = _scan()
    _shared = (key, stems, vids)
    return stems, vids


def is_exclusive(name, shared=None):
    """
    True if `name` is a clip only this word claims.

    Two ways to fail. The exact file appearing under a second word is one: two
    glosses cut to the same window out of the same video is a compilation the
    index describes badly, and neither word can claim the result. A *bare* name
    whose video id is claimed elsewhere is the other, and is the common case — no
    window means the whole file, and a file covering five words is four words'
    worth of unrelated signing however cleanly it is tracked.
    """
    stems, vids = shared if shared is not None else shared_names()
    stem = str(name)[:-4] if str(name).endswith(".npy") else str(name)
    if stems.get(stem, 0) > 1:
        return False
    vid, bounded = video_id_of(stem)
    return bounded or vids.get(vid, 0) <= 1


def usable(data):
    """The shape every consumer of a landmark array assumes."""
    return (getattr(data, "ndim", 0) == 2
            and data.shape[1] == FEATURE_DIM
            and len(data) >= 2)


def score_clip(data):
    """
    (score, coverage) for one clip — how cleanly the hands are tracked.

    Unchanged from the version that lived in _check_cached_landmarks, and left
    exactly as it was on purpose: it answers the question it was written for
    correctly. Two clips of the *same word* differ mostly in tracking quality, and
    'want' had four candidates where the first one listed had hands in 30% of its
    frames with a fifteen-frame hole in the middle. What it cannot answer is
    whether a clip is the word at all, which is why is_exclusive runs first rather
    than as another term in this sum.
    """
    hands = data[:, HANDS_FROM:]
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
    return score, coverage


def choose(word, load=None, warn=None):
    """
    The best pre-extracted clip for `word`, or None if there is nothing usable.

    Returns a Choice: `.data` is the array, `.path` the file it came from,
    `.exclusive` whether it is a clip only this word claims, `.considered` how many
    candidates the winning group held, `.skipped` how many were never opened.

    The two groups are scored separately and the exclusive one wins whenever it
    holds anything usable at all. A shared clip is never compared against a
    per-word clip, because that comparison is what got this wrong — see the module
    docstring. Not scoring the shared ones is also the cheaper path: `how` has
    seven exclusive candidates and two shared, and the two are no longer loaded.

    `.exclusive is False` is the caller's cue to ask for a per-word source. It is
    not an error and the clip is still worth playing.
    """
    load = load or np.load
    directory = LANDMARKS_DIR / str(word).lower().strip()
    try:
        # sorted: a tie must not depend on the order the filesystem lists in.
        clips = sorted(p for p in directory.glob("*.npy") if p.is_file())
    except OSError:
        return None
    if not clips:
        return None

    shared = shared_names()
    mine, theirs = [], []
    for path in clips:
        (mine if is_exclusive(path.name, shared) else theirs).append(path)

    for exclusive, group in ((True, mine), (False, theirs)):
        if not group:
            continue
        best = None
        for path in group:
            try:
                data = load(path)
            except Exception as e:
                if warn is not None:
                    warn(f"Failed to load cached clip {path.name}: {e}")
                continue
            if not usable(data):
                continue
            value, coverage = score_clip(data)
            if best is None or value > best.score:
                best = Choice(data, path, exclusive,
                              len(group), len(clips) - len(group),
                              value, coverage)
        if best is not None:
            if not exclusive and mine:
                # Every clip of this word's own was unreadable or the wrong shape,
                # so a shared one is being played after all. Counted rather than
                # logged loudly: it is rare, and the caller already reports the
                # shared verdict.
                _stats["demoted"] += 1
            return best
    return None


def forget():
    """Drop the memoized tree map. For checks that rebuild a tree underneath it."""
    global _shared
    _shared = None


def stats():
    """Counters plus what is resident, for the daemon's diagnostics."""
    resident = 0 if _shared is None else len(_shared[1])
    return dict(_stats, stems=resident, dir=str(LANDMARKS_DIR))


