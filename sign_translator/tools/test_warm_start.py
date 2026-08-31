"""
Checks for the background walk that fills the vocabulary before anyone asks.

    python tools/test_warm_start.py

No network, no mediapipe, no real queue. WarmStart takes the queue and the word
list as arguments precisely so this file can drive it with a fake, and every check
here is about the one thing the module has to get right: **how little it queues at
a time.**

That is not a style preference. The acquire worker is a single FIFO thread, so a
walk that dumped all 1771 fetch-tier words in would put a word a real request had
just failed on behind hundreds of speculative ones — turning the feature that is
supposed to make the *next* attempt work into one that makes it work tomorrow. The
depth checks below are the ones that would catch that regression.

The last three groups are about not wedging: a queue that refuses everything, a
queue whose status method raises, and a word list already fully walked all have to
terminate rather than spin. Each waits with a deadline, so a regression that
introduces a busy loop fails the check instead of hanging the suite.
"""

import json
import sys
import tempfile
import threading
import time
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# warm_start logs through utils.helpers, which imports torch at module scope for
# helpers it never calls. Same stub as test_acquire.py, for the same reason: in a
# bare checkout this is the difference between running these checks and not being
# able to import them.
try:
    import torch  # noqa: F401
except ImportError:
    stub = types.ModuleType("torch")
    stub.float32 = "float32"
    sys.modules["torch"] = stub

from arabic_to_sign import warm_start  # noqa: E402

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


class FakeQueue:
    """
    Stands in for AcquireQueue: records what it was handed and how deep it looks.

      drain=True   every status() read reports the queue as empty again, i.e. an
                   infinitely fast worker — the case where the walk is free to go
                   as fast as its own poll interval allows.
      held         a fixed depth to report instead, i.e. a worker that is busy.
                   This is the case the low-water rule exists for.
      accept       what submit() claims to have taken. The real queue silently
                   drops words once it is at QUEUE_LIMIT, and returning 0 here is
                   how that looks from the walker's side.
    """

    def __init__(self, drain=True, held=None, accept=None, raises=False):
        self.batches = []
        self.pending = 0
        self.drain = drain
        self.held = held
        self.accept = accept
        self.raises = raises
        self._lock = threading.Lock()

    def submit(self, words):
        with self._lock:
            self.batches.append(list(words))
            self.pending += len(words)
        return len(words) if self.accept is None else self.accept

    def status(self):
        if self.raises:
            raise RuntimeError("queue status is broken")
        with self._lock:
            depth = self.held if self.held is not None else self.pending
            if self.drain:
                self.pending = 0
            return {"pending": depth}

    @property
    def words(self):
        return [w for b in self.batches for w in b]

    @property
    def deepest(self):
        return max((len(b) for b in self.batches), default=0)


def wait_done(warmer, timeout=5.0):
    """True once the walk reports itself finished. False means it wedged."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        if warmer.status()["done"]:
            return True
        time.sleep(0.01)
    return False


# ── 1. Order ─────────────────────────────────────────────────────────────────
group("1. commonest words first, then everything else")

ordered = warm_start.order_words(["zebra", "me", "apple", "you", "i"])
check("the priority list sets the order", ordered[:3] == ["i", "you", "me"], str(ordered))
check("and the rest follows alphabetically", ordered[3:] == ["apple", "zebra"], str(ordered))

pool = ["Me", "  YOU ", "me", ""]
check("case and padding are folded, duplicates collapse",
      warm_start.order_words(pool) == ["you", "me"], str(warm_start.order_words(pool)))

# The constant is stitched together by hand from overlapping lists, so it repeats
# itself. That is allowed on purpose — the dedupe lives in order_words so the
# constant stays editable without anyone having to check it against itself.
check("the priority constant does repeat itself",
      len(warm_start.PRIORITY_WORDS) != len(set(warm_start.PRIORITY_WORDS)))
every = warm_start.order_words(list(warm_start.PRIORITY_WORDS) + ["zzlast"])
check("but the walk order never does", len(every) == len(set(every)))
check("and nothing is lost from the pool",
      set(every) == set(warm_start.PRIORITY_WORDS) | {"zzlast"})
check("a word not in the pool is not invented",
      "hospital" not in warm_start.order_words(["me"]))

# ── 2. Queue depth ───────────────────────────────────────────────────────────
group("2. how little it queues at a time")

WORDS = [f"warmword{i:02d}" for i in range(30)]

with tempfile.TemporaryDirectory() as tmp:
    warm_start.STATE_FILE = Path(tmp) / "warm_start.json"

    # A worker that is busy: the queue reports a steady depth of 10 and never
    # drains. With low_water 12 that leaves room for exactly 2, and 2 is what it
    # must hand over — not the 30 it has waiting.
    busy = FakeQueue(drain=False, held=10)
    slow = warm_start.WarmStart(busy, WORDS, delay=0.0, low_water=12, poll=0.01).start()
    finished = wait_done(slow, 5.0)
    slow.stop()
    slow._thread.join(2.0)

    check("a busy queue is topped up, not filled", busy.deepest <= 2, f"{busy.deepest}")
    check("it still gets through the whole list", finished and set(busy.words) == set(WORDS),
          f"done={finished} queued={len(busy.words)}")
    check("and never hands the same word over twice",
          len(busy.words) == len(set(busy.words)))
    # The reason all of this matters, stated as the number the user would feel: a
    # word a real request just failed on waits behind at most this many.
    check("so a real request's word is never more than low_water back",
          busy.deepest + 10 <= 12, f"{busy.deepest} + 10")

# ── 3. Progress ──────────────────────────────────────────────────────────────
group("3. progress survives a restart")

with tempfile.TemporaryDirectory() as tmp:
    warm_start.STATE_FILE = Path(tmp) / "warm_start.json"

    done_calls = []
    fast = FakeQueue(drain=True)
    first = warm_start.WarmStart(fast, WORDS, on_done=lambda: done_calls.append(1),
                                 delay=0.0, low_water=12, poll=0.01).start()
    finished = wait_done(first, 5.0)
    first.stop()
    first._thread.join(2.0)

    check("an idle queue is filled to low_water and no further",
          fast.deepest <= 12, f"{fast.deepest}")
    check("the whole list is walked", finished and set(fast.words) == set(WORDS),
          f"done={finished} queued={len(fast.words)}")
    check("on_done fires exactly once", done_calls == [1], str(done_calls))
    check("the state file is written", warm_start.STATE_FILE.exists())
    saved = json.loads(warm_start.STATE_FILE.read_text(encoding="utf-8"))
    check("and remembers every word it handed over",
          set(saved.get("seen") or {}) == set(WORDS))

    # The restart. A word that failed everywhere costs six HTTP round trips and a
    # YouTube search to fail again, and the queue's own cooling map is in memory
    # only — so this file is what stops a development restart from re-probing the
    # same hundreds of dead words before reaching anything new.
    again = FakeQueue(drain=True)
    second = warm_start.WarmStart(again, WORDS, delay=0.0, low_water=12, poll=0.01)
    check("a second run starts with the list already remembered",
          second.status()["remembered"] == len(WORDS),
          str(second.status()))
    second.start()
    finished2 = wait_done(second, 5.0)
    second.stop()
    second._thread.join(2.0)
    check("and hands over nothing", finished2 and again.batches == [], str(again.batches))

# ── 4. The state file ────────────────────────────────────────────────────────
group("4. what the state file is allowed to contain")

with tempfile.TemporaryDirectory() as tmp:
    warm_start.STATE_FILE = Path(tmp) / "warm_start.json"
    now = time.time()
    warm_start.STATE_FILE.write_text(json.dumps({"at": now, "seen": {
        "fresh": now - 3600,
        "stale": now - warm_start.RECHECK_AFTER - 60,
        "bogus": "not a number",
    }}), encoding="utf-8")
    seen = warm_start._load_seen()
    check("a word tried an hour ago is not tried again", "fresh" in seen, str(seen))
    check("one tried before the recheck window is", "stale" not in seen, str(seen))
    check("a non-numeric timestamp is ignored", "bogus" not in seen, str(seen))

    # Refusing to run because a cache file is malformed would leave the vocabulary
    # permanently unwarmed. The cost of the opposite default is one redundant pass.
    warm_start.STATE_FILE.write_text("{not json", encoding="utf-8")
    check("a corrupt file reads as empty rather than stopping the walk",
          warm_start._load_seen() == {})
    warm_start.STATE_FILE = Path(tmp) / "fresh" / "warm_start.json"
    check("so does a missing one", warm_start._load_seen() == {})
    warm_start._save_seen({"w": time.time()})
    check("and saving creates the directory it needs",
          warm_start.STATE_FILE.exists())

# ── 5. Not wedging ───────────────────────────────────────────────────────────
group("5. neither a full queue nor a broken one wedges the walk")

with tempfile.TemporaryDirectory() as tmp:
    warm_start.STATE_FILE = Path(tmp) / "warm_start.json"

    # The real queue silently drops words once it is at QUEUE_LIMIT, and reports it
    # by returning a smaller number than it was given. The walk must not stall on
    # that: the words it loses are speculative, and a request's own word does not
    # come through here.
    full = FakeQueue(drain=True, accept=0)
    refused = warm_start.WarmStart(full, WORDS, delay=0.0, low_water=12, poll=0.01).start()
    ok = wait_done(refused, 5.0)
    refused.stop()
    refused._thread.join(2.0)
    check("a queue that accepts nothing is still walked to the end", ok)
    check("and the walk reports having placed none of them",
          refused.status()["submitted"] == 0, str(refused.status()))

    # A status method that raises gets the conservative answer — assume full — so a
    # broken queue throttles this to a stop instead of being flooded by it.
    broken = FakeQueue(raises=True)
    blind = warm_start.WarmStart(broken, WORDS, delay=0.0, low_water=12, poll=0.01).start()
    time.sleep(0.2)
    check("a broken status method queues nothing", broken.batches == [], str(broken.batches))
    check("and the walk is alive rather than crashed", blind.status()["running"])
    blind.stop()
    blind._thread.join(2.0)
    check("stop() ends the thread", not blind.status()["running"])

    idle = FakeQueue()
    empty = warm_start.WarmStart(idle, [], delay=0.0).start()
    st = empty.status()
    check("an empty word list starts no thread at all",
          not st["running"] and st["done"], str(st))
    check("and queues nothing", idle.batches == [])

    # The daemon's shutdown path calls stop() during the 25-second opening delay
    # every time someone restarts it quickly. That must not block the shutdown.
    late = FakeQueue()
    waiting = warm_start.WarmStart(late, WORDS, delay=30.0, poll=0.01).start()
    t0 = time.time()
    waiting.stop()
    waiting._thread.join(2.0)
    check("stopping during the opening delay returns at once",
          not waiting.status()["running"] and late.batches == [],
          f"{time.time() - t0:.2f}s")

print(f"\n{passed} passed, {len(failures)} failed")
if failures:
    for f in failures:
        print(f"  - {f}")
    sys.exit(1)
print("ALL WARM-START CHECKS PASSED")
