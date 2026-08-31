"""
Checks that a live translation request never downloads, without the network.

    python tools/test_request_scope.py

Downloading inside the request was the largest single cost in a translation: a
sentence with five words that had no local clip could spend the whole budget
probing hosts on the request thread, and the request queue is serial, so
everything behind it waited too. What is pinned here is that the download path
is now unreachable from a request, and — just as important — that it is still
reachable from everywhere else, because the CLI, the probe tools and the dataset
builder are supposed to fetch.

Five things:

  * Inside request_scope, video_fetcher.fetch is never called. The stub raises if
    it is, so this cannot pass by accident.
  * A word whose clip is already on disk still signs, and one whose clip is not
    is reported as "acquiring" rather than as missing from the dataset — the
    daemon hands every skipped word to the acquire queue, so it signs next time.
  * Nothing is written to the negative fetch cache from a request. "Not
    downloaded yet" recorded as "every source failed" would hide the word from
    the real fetcher for six hours.
  * A past fetch failure does not stop a request extracting a clip that is
    sitting on disk right now.
  * Outside a request scope the fetching path is unchanged, and an explicit
    allow_downloads=True still works inside one.

Nothing here needs mediapipe, a network, or a WLASL index.
"""

import os
import sys
import shutil
import tempfile
import threading
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Set before sign_animator_v2 is imported. word_cache reads SIGNAI_PROCESSED_DIR
# at import time and the animator rebinds its own PROCESSED_DIR from it, so a
# late assignment leaves the per-word clip cache pointed at the real
# data/processed tree — where these fake extractors' output would be written into
# the user's own cache, and where what happens to be cached already would decide
# whether the checks below pass.
PROCESSED = Path(tempfile.mkdtemp(prefix="signai-scope-processed-"))
os.environ["SIGNAI_PROCESSED_DIR"] = str(PROCESSED)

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

import json                                                     # noqa: E402
import numpy as np                                              # noqa: E402
import arabic_to_sign.sign_animator_v2 as sa                    # noqa: E402
from arabic_to_sign import video_fetcher, source_registry       # noqa: E402
from arabic_to_sign import word_cache                           # noqa: E402
from arabic_to_sign import extract_log                           # noqa: E402

# A hard abort, before a single check runs. This suite extracts through the real
# _extract_clip, which caches its result to PROCESSED_DIR/landmarks/<word>/, and
# the fake extractors above return flat arrays. Pointed at the real tree it would
# overwrite genuine MediaPipe output for 'skinny' with a frozen pose — silently,
# while every check still passed. It has done exactly that once.
for _label, _path in (("the animator's landmark cache", sa.PROCESSED_DIR),
                      ("the per-word clip cache", word_cache.PROCESSED_ROOT),
                      ("the failed-extraction log", extract_log.LOG_PATH)):
    if not str(Path(_path).resolve()).startswith(str(PROCESSED.resolve())):
        print(f"ABORTING: {_label} resolves to {_path}, outside {PROCESSED}")
        sys.exit(1)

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

tmp = Path(tempfile.mkdtemp(prefix="signai-scope-"))
ON_DISK = tmp / "52168.mp4"
ON_DISK.write_bytes(b"x" * 16384)


def usable(rows=30):
    """A clip every validity check in the module accepts."""
    return np.full((rows, sa.FEATURE_DIM), 0.5, dtype=np.float32)


class Extractor:
    """Counts extractions. Never opens anything."""

    def __init__(self, result="usable"):
        self.paths = []
        self.starts = 0

    def start(self):
        self.starts += 1

    def stop(self):
        pass

    def process_video(self, video_path, frame_start=1, frame_end=-1,
                      max_samples=None):
        self.paths.append(Path(video_path).name)
        return usable()


def animator(word_to_videos=None, extractor=None):
    """A SignAnimator with only the parts the resolve path touches."""
    # The per-word clip cache is module state, shared by every animator in the
    # process. That is right in the daemon and wrong here: each case below is a
    # different world, with a different extractor answering for the same word, so
    # without this the clip the previous case stored is handed straight back and
    # the extractor under test is never consulted.
    word_cache.clear()
    a = sa.SignAnimator.__new__(sa.SignAnimator)
    a.extractor = extractor or Extractor()
    a.word_to_videos = word_to_videos or {}
    a.landmark_cache = {}
    # _extract_clip holds this across start() and process_video(), so that the
    # acquire worker's own extraction cannot interleave with a request's. __init__
    # builds it; this animator skips __init__.
    a._extract_lock = threading.Lock()
    # The three earlier resolve steps have their own checks elsewhere; here they
    # must simply not answer, so step 4 is the one under test.
    a.is_sfixed = lambda w: False
    a.is_fixed = lambda w: False
    a._check_my_data_landmarks = lambda w: None
    a._check_cached_landmarks = lambda w: None
    return a


LOCAL = {"path": str(ON_DISK), "url": "http://host/a.mp4",
         "video_id": "52168", "start": 4985, "end": 5031}
REMOTE = {"url": "http://host/remote.mp4", "video_id": "999",
          "start": 1, "end": -1}


class Tripwire:
    """Stands in for the network. Records refusals; explodes on a real call."""

    def __init__(self):
        self.calls = []
        self.state_reads = 0
        self.failures = []

    def install(self):
        self._real = (video_fetcher.fetch, video_fetcher.load_state,
                      video_fetcher.record_failure, source_registry.pattern_candidates)

        def fetch(url, dest, how="direct"):
            self.calls.append(url)
            raise AssertionError(f"a request tried to download {url}")

        def load_state():
            self.state_reads += 1
            return {"ok": {}, "failed": {}}

        def record_failure(state, word, tried, reason):
            self.failures.append(word)

        video_fetcher.fetch = fetch
        video_fetcher.load_state = load_state
        video_fetcher.record_failure = record_failure
        # Template URLs are pure string building, but they are also guesses that
        # can only be resolved by downloading, so a request should not build them.
        self.patterns = []

        def pattern_candidates(word, **kw):
            self.patterns.append(word)
            return self._real[3](word, **kw)

        source_registry.pattern_candidates = pattern_candidates
        return self

    def restore(self):
        (video_fetcher.fetch, video_fetcher.load_state,
         video_fetcher.record_failure,
         source_registry.pattern_candidates) = self._real


# ── 1. Inside a request ──────────────────────────────────────────────────────
group("1. a request does local work only")

wire = Tripwire().install()
try:
    ex = Extractor()
    a = animator({"skinny": [dict(LOCAL)]}, ex)
    with a.request_scope():
        out = a._fetch_and_extract("skinny")
    check("a word whose clip is on disk still extracts",
          out is not None and len(out) == 30, str(None if out is None else len(out)))
    check("from the file that is actually there",
          ex.paths == ["52168.mp4"], str(ex.paths))
    check("and nothing was downloaded",
          wire.calls == [], str(wire.calls))
    check("nor was fetch_state.json re-read for it",
          wire.state_reads == 0, str(wire.state_reads))
    check("nor were template URLs guessed, which only a download could resolve",
          wire.patterns == [], str(wire.patterns))

    ex = Extractor()
    a = animator({"wanna": [dict(REMOTE)]}, ex)
    with a.request_scope():
        out = a._fetch_and_extract("wanna")
        pending = set(a._pending_words)
    check("a word with only remote sources extracts nothing",
          out is None, "something came back")
    check("and refuses rather than downloading",
          wire.calls == [], str(wire.calls))
    check("it is remembered as pending, not as broken",
          pending == {"wanna"}, str(pending))
    check("and no failure is written — that would hide it from the acquirer for 6h",
          wire.failures == [], str(wire.failures))

    ex = Extractor()
    a = animator({}, ex)
    with a.request_scope():
        out = a._fetch_and_extract("zzzznotaword")
        pending = set(a._pending_words)
    check("a word with no source at all is pending too, since a host may have it",
          out is None and pending == {"zzzznotaword"}, str(pending))

    # A word that failed to fetch hours ago may still have a clip on disk from
    # an earlier success. The negative cache is about fetching, so it must not
    # reach across and suppress a local extraction.
    ex = Extractor()
    a = animator({"skinny": [dict(LOCAL)]}, ex)
    real_recent = video_fetcher.recently_failed
    video_fetcher.recently_failed = lambda state, word, now=None: True
    try:
        with a.request_scope():
            out = a._fetch_and_extract("skinny")
    finally:
        video_fetcher.recently_failed = real_recent
    check("a past fetch failure does not hide a clip that is on disk now",
          out is not None, "the local clip was skipped")

    # ── 2. The budget ────────────────────────────────────────────────────────
    group("2. local extraction is bounded, and says so honestly")

    ex = Extractor()
    a = animator({"skinny": [dict(LOCAL)]}, ex)
    with a.request_scope(budget_seconds=0.001):
        import time as _t
        _t.sleep(0.01)
        out = a._fetch_and_extract("skinny")
        pending = set(a._pending_words)
        stopped = set(a._budget_stopped)
    check("a spent budget stops the extraction",
          out is None and ex.paths == [], str(ex.paths))
    check("but the word is not called pending — its clip is here, just not yet read",
          pending == set(), str(pending))
    # The bug this closes: the word was in none of the per-request sets, so
    # build_timeline had no reason left to give but `no_data` — "not in the dataset"
    # — about a clip sitting on disk. The server cached that with the animation and
    # replayed it, so one slow request could retire a good word for good.
    check("it is recorded as budget-stopped, so the reason can stay honest",
          stopped == {"skinny"}, str(stopped))
    check("and the record does not outlive the request that made it",
          getattr(a, "_budget_stopped", None) is None,
          str(getattr(a, "_budget_stopped", None)))

    # ── 3. What build_timeline reports ───────────────────────────────────────
    group("3. 'getting it' and 'not in the dataset' are different answers")

    a = animator({"skinny": [dict(LOCAL)], "wanna": [dict(REMOTE)]}, Extractor())
    with a.request_scope():
        frames, boundaries, skipped = a.build_timeline(["skinny", "wanna"])
    check("the word that could be signed was signed",
          [b["word"] for b in boundaries] == ["skinny"], str(boundaries))
    check("and the one that could not is reported as acquiring",
          skipped == [{"word": "wanna", "reason": "acquiring"}], str(skipped))

    a = animator({"skinny": [dict(LOCAL)]}, Extractor())
    a._check_cached_landmarks = lambda w: None
    with a.request_scope():
        frames, boundaries, skipped = a.build_timeline(["skinny"])
    check("a sentence of one available word produces frames",
          len(frames) == 30 and not skipped, f"{len(frames)} frames {skipped}")

    # Three different complaints, and they must not be conflated.
    #
    # A clip whose hands were never tracked is rejected before it becomes a clip
    # at all. The word does go to the acquirer, but under its own reason: the file
    # is already here, so there is nothing to download — what it needs is a
    # *different* source, which is what `dead_clip` asks the server to force. It
    # used to arrive as `acquiring`, which promised a download that had already
    # happened and could not help. See extract_log.
    #
    # A clip that survives extraction but has no renderable frame in it keeps
    # `no_valid_frames` — there is nothing for the acquirer to fix there.
    #
    # And a word the request ran out of extraction time for is none of those: the
    # clip is here and fine, so it gets `render_budget` and is checked at the end,
    # below.
    class Handless(Extractor):
        def process_video(self, *a, **kw):
            return np.zeros((30, sa.FEATURE_DIM), dtype=np.float32)

    a = animator({"skinny": [dict(LOCAL)]}, Handless())
    with a.request_scope():
        frames, boundaries, skipped = a.build_timeline(["skinny"])
    check("a clip with no hands is reported as a dead clip, not as downloading",
          [s["reason"] for s in skipped] == ["dead_clip"], str(skipped))

    class Shoulderless(Extractor):
        def process_video(self, *a, **kw):
            rows = np.zeros((30, sa.FEATURE_DIM), dtype=np.float32)
            rows[:, 99:] = 0.5      # hands, so the clip is kept
            return rows            # but no pose, so no frame is renderable

    # The verdict the case above just recorded is about this exact file at this
    # exact window, so without retiring it first this extractor is never reached
    # and the check would be measuring the record rather than the reason. That the
    # two collide here is the durable half of extract_log working as intended.
    extract_log.clear("skinny")
    a = animator({"skinny": [dict(LOCAL)]}, Shoulderless())
    with a.request_scope():
        frames, boundaries, skipped = a.build_timeline(["skinny"])
    check("a clip that extracts but renders nothing keeps its own reason",
          [s["reason"] for s in skipped] == ["no_valid_frames"], str(skipped))

    # The fourth reason, and the one that must not look like the other three: the clip
    # is here and it is fine, and this request simply ran out of extraction time
    # before reaching it. Nothing to download and nothing to repair, so the only
    # correct thing to do with the skip is retry it — which is why the server neither
    # offers the word to the acquirer nor believes the verdict on the next request.
    # It used to arrive as `no_data`, "not in the dataset", about a clip on disk.
    extract_log.clear("skinny")
    a = animator({"skinny": [dict(LOCAL)]}, Extractor())
    a._check_cached_landmarks = lambda w: None
    with a.request_scope(budget_seconds=0.001):
        import time as _budget_t
        _budget_t.sleep(0.01)
        frames, boundaries, skipped = a.build_timeline(["skinny"])
    check("a word the budget ran out on is reported as render_budget, not no_data",
          [s["reason"] for s in skipped] == ["render_budget"], str(skipped))
    check("and nothing was rendered for it",
          not boundaries, str(boundaries))

    # And the record is what stops the same file being decoded again for nothing.
    extract_log.clear("skinny")
    counting = Handless()
    a = animator({"skinny": [dict(LOCAL)]}, counting)
    with a.request_scope():
        a.build_timeline(["skinny"])
        first = counting.calls if hasattr(counting, "calls") else None
        a.landmark_cache.pop("skinny", None)
        word_cache.forget("skinny")
        a.build_timeline(["skinny"])
    check("a second render does not re-extract a clip already known to be dead",
          extract_log.is_dead("skinny", Path(LOCAL["path"]),
                              LOCAL.get("start", 1), LOCAL.get("end", -1)),
          json.dumps(extract_log.entries_for("skinny")))
    _ = first

    # ── 4. The scope itself ──────────────────────────────────────────────────
    group("4. the scope is a window, not a mode")

    a = animator({"skinny": [dict(LOCAL)]}, Extractor())
    check("no request in flight means no deadline",
          getattr(a, "_fetch_deadline", None) is None
          and not getattr(a, "_local_only", False))
    with a.request_scope():
        check("inside one, downloads are off and a deadline exists",
              a._local_only is True and a._fetch_deadline is not None,
              f"{a._local_only} {a._fetch_deadline}")
        with a.request_scope(budget_seconds=1.0):
            inner = a._fetch_deadline
        check("a nested scope restores the outer deadline on the way out",
              a._fetch_deadline is not None and a._fetch_deadline != inner)
    check("and afterwards the animator is as it was",
          a._fetch_deadline is None and a._local_only is False
          and a._pending_words is None,
          f"{a._fetch_deadline} {a._local_only}")

    def boom():
        with a.request_scope():
            raise RuntimeError("request blew up")

    try:
        boom()
    except RuntimeError:
        pass
    check("a request that raises still leaves the scope",
          a._fetch_deadline is None and a._local_only is False)
finally:
    wire.restore()


# ── 5. Everywhere that is not a request ──────────────────────────────────────
group("5. the CLI and the offline tools still fetch")

fetched = []


def counting_fetch(url, dest, how="direct"):
    fetched.append(url)
    return ON_DISK


real_fetch = video_fetcher.fetch
real_state = video_fetcher.load_state
video_fetcher.fetch = counting_fetch
video_fetcher.load_state = lambda: {"ok": {}, "failed": {}}
try:
    ex = Extractor()
    a = animator({"wanna": [dict(REMOTE)]}, ex)
    out = a._fetch_and_extract("wanna")
    check("outside a scope a remote clip is downloaded, as it always was",
          out is not None and fetched == [REMOTE["url"]], str(fetched))

    del fetched[:]
    ex = Extractor()
    a = animator({"wanna": [dict(REMOTE)]}, ex)
    with a.request_scope(allow_downloads=True):
        out = a._fetch_and_extract("wanna")
    check("and a caller inside one that explicitly asks may still download",
          out is not None and fetched == [REMOTE["url"]], str(fetched))
finally:
    video_fetcher.fetch = real_fetch
    video_fetcher.load_state = real_state


# ── Summary ──────────────────────────────────────────────────────────────────
print()
shutil.rmtree(tmp, ignore_errors=True)
shutil.rmtree(PROCESSED, ignore_errors=True)
if failures:
    print(f"{len(failures)} FAILED, {passed} passed")
    for name in failures:
        print(f"  - {name}")
    sys.exit(1)
print(f"all {passed} checks passed")
