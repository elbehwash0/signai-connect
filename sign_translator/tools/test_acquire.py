"""
Checks for the clip-acquisition layer, without mediapipe and without the network.

    python tools/test_acquire.py

Two modules are under test and neither is allowed to reach the network here:

  * source_registry — where a clip for a word might live. Pure URL construction
    plus a JSON file, so all of it is testable directly. The registry is pointed
    at a temporary file so the real extra_sources.json is never touched.

  * acquire_queue — the queue's bookkeeping: what it accepts, what it refuses,
    and how long it stays away from a word that failed. The worker thread is
    never started, so nothing downloads. `_youtube` and `_acquire` are the only
    parts that touch the network and they are only reachable from `_run`.

The ordering check is the important one. "Multiple sources for every word" must
not change which clip a word that already works picks, or how long it takes to
get there, so every known URL has to come out ahead of every guessed one.

The last group runs real threads. Acquisition happens on a worker thread while
translations read the same registry on the request thread, and that file locks
writes but not reads, so the two-thread case is worth pinning rather than
reasoning about.
"""

import json
import sys
import tempfile
import time
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Both modules log through utils.helpers, which imports torch at module scope for
# helpers these two never call — one of them only as a default argument value. On
# Windows the venv has torch and this does nothing; in a bare checkout it is the
# difference between running these checks and not being able to import them.
try:
    import torch  # noqa: F401
except ImportError:
    stub = types.ModuleType("torch")
    stub.float32 = "float32"
    sys.modules["torch"] = stub

from arabic_to_sign import acquire_queue, source_registry  # noqa: E402
from arabic_to_sign import video_fetcher  # noqa: E402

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


# ── 1. Template URLs ─────────────────────────────────────────────────────────
group("1. a word becomes URLs on hosts that name files after the word")

cands = source_registry.pattern_candidates("hello")
urls = [c["url"] for c in cands]
check("every pattern host is tried", len(cands) >= 4, f"{len(cands)}")
check("aslbricks, measured at 100% of its WLASL urls, is among them",
      any("aslbricks.org/New/ASL-Videos/hello.mp4" in u for u in urls), str(urls))
check("so is startasl",
      any("files.startasl.com/asldictionary/hello.mp4" in u for u in urls), str(urls))
check("so is elementalasl, with its .mov extension",
      any(u.endswith("/hello.mov") for u in urls), str(urls))
check("every url is absolute and http(s)",
      all(u.startswith("http://") or u.startswith("https://") for u in urls), str(urls))
check("each carries the whole file, not a frame window",
      all(c["start"] == 1 and c["end"] == -1 for c in cands))
check("and is marked a guess, so ranking can keep it behind known urls",
      all(c["guess"] for c in cands))

multi = [c["url"] for c in source_registry.pattern_candidates("ice cream")]
check("a two-word gloss gets each host's real separator",
      any("ice%20cream.mp4" in u for u in multi) and any("ice-cream.mp4" in u for u in multi)
      and any("ice_cream.mov" in u for u in multi), str(multi))
check("signschool gets its title case",
      any("SignSchool%20Ice%20Cream.mp4" in u for u in multi), str(multi))

# Anything that could steer a request off the host, or is simply not a word, has
# to produce nothing at all rather than a quoted-but-attempted URL.
for bad in ("../../etc/passwd", "he/llo", "hello?x=1", "hello#frag", "", "  ",
            "مرحبا", "a" * 60 + "!", "%2e%2e", "hello\\world"):
    if not source_registry.pattern_candidates(bad):
        continue
    check(f"refuses {bad!r}", False, str(source_registry.pattern_candidates(bad)))
    break
else:
    check("refuses anything that is not a plain word", True)

check("but allows a hyphen and an apostrophe inside a word",
      bool(source_registry.pattern_candidates("mother-in-law")) and
      bool(source_registry.pattern_candidates("o'clock")))

# ── 2. Known urls keep their exact order ─────────────────────────────────────
group("2. known sources always come before guesses")

wlasl = [
    # A live direct host and a YouTube url, which is how most WLASL glosses look.
    {"path": None, "url": "https://media.spreadthesign.com/video/mp4/13/153289.mp4",
     "video_id": "153289", "start": 1, "end": -1},
    {"path": None, "url": "https://www.youtube.com/watch?v=abc123",
     "video_id": "abc123", "start": 12, "end": 48},
]
ranked = source_registry.candidates_for("hello", wlasl)
first_guess = next((i for i, (inst, _) in enumerate(ranked) if inst.get("guess")), None)
known_positions = [i for i, (inst, _) in enumerate(ranked) if not inst.get("guess")]
check("the known urls are all present", len(known_positions) == 2, str(known_positions))
check("and all of them precede the first guess",
      first_guess is not None and max(known_positions) < first_guess,
      f"guess at {first_guess}, known at {known_positions}")
check("the known ordering is byte-for-byte what rank_instances gave",
      [ranked[i][0]["url"] for i in known_positions] ==
      [i["url"] for i, _ in source_registry.candidates_for("hello", wlasl,
                                                           include_patterns=False)])
check("a frame window on a known instance survives",
      any(i.get("start") == 12 and i.get("end") == 48 for i, _ in ranked))
check("asking for no patterns returns only the known urls",
      len(source_registry.candidates_for("hello", wlasl, include_patterns=False)) == 2)

# ── 3. The learned registry ──────────────────────────────────────────────────
group("3. a source that worked is remembered")

with tempfile.TemporaryDirectory() as tmp:
    source_registry.EXTRA_SOURCES = Path(tmp) / "extra_sources.json"
    source_registry._cache = {"words": {}}
    source_registry._mtime = None

    entry = source_registry.add_source("zorbulate", "https://example.test/z.mp4",
                                       path=Path(tmp) / "z.mp4", source="startasl")
    check("it comes back with an id and a source",
          bool(entry and entry["video_id"].startswith("acq_zorbulate_")) and
          entry["source"] == "startasl", json.dumps(entry or {}))
    check("the file is on disk", source_registry.EXTRA_SOURCES.exists())
    check("and reading it back finds the word",
          [e["url"] for e in source_registry.extra_for("zorbulate")] ==
          ["https://example.test/z.mp4"])
    check("a word never recorded reads back empty",
          source_registry.extra_for("nothinghere") == [])

    # A second url for the same word is kept alongside the first, newest first,
    # because the first one may be the one that later goes dead.
    source_registry.add_source("zorbulate", "https://example.test/z2.mp4")
    urls2 = [e["url"] for e in source_registry.extra_for("zorbulate")]
    check("a second source is kept, newest first",
          urls2 == ["https://example.test/z2.mp4", "https://example.test/z.mp4"], str(urls2))
    source_registry.add_source("zorbulate", "https://example.test/z2.mp4")
    check("re-recording the same url does not duplicate it",
          [e["url"] for e in source_registry.extra_for("zorbulate")] == urls2)
    for n in range(8):
        source_registry.add_source("zorbulate", f"https://example.test/z{n + 3}.mp4")
    check("the list is capped so one word cannot grow without bound",
          len(source_registry.extra_for("zorbulate")) <= 5,
          f"{len(source_registry.extra_for('zorbulate'))}")

    check("a learned url is offered ahead of the guesses",
          not source_registry.candidates_for("zorbulate")[0][0].get("guess"))
    check("nothing is recorded without a word or a url",
          source_registry.add_source("", "https://example.test/x.mp4") is None and
          source_registry.add_source("word", "") is None)

    # ── 4. What the queue accepts ────────────────────────────────────────────
    group("4. the queue takes on words worth looking for, and refuses the rest")

    have = {"water"}
    q = acquire_queue.AcquireQueue(already_have=lambda w: w in have)   # never started

    check("a plain unknown word is accepted", q.submit(["perambulate"]) == 1)
    check("the same word twice is only queued once", q.submit(["perambulate"]) == 0)
    check("case and padding do not make a new word", q.submit(["  Perambulate "]) == 0)
    check("a word already renderable is skipped", q.submit(["water"]) == 0)
    check("Arabic is refused — an asl search for it finds nothing",
          q.submit(["مرحبا"]) == 0)
    check("so is anything with a path or a query in it",
          q.submit(["../etc/passwd", "a?b", "a/b", "a b c<script>"]) == 0)
    check("so is an empty or absurd token",
          q.submit(["", "   ", None, "z" * 41]) == 0)
    check("a two-word gloss is fine", q.submit(["ice cream"]) == 1)
    check("submitting nothing is not an error", q.submit(None) == 0 and q.submit([]) == 0)

    st = q.status()
    check("the queue reports what is waiting", st["pending"] == 2, json.dumps(st))
    check("and that it is not running, because it was never started",
          st["running"] is False)
    check("a word already renderable is counted as skipped, not queued",
          st["skipped"] == 1 and st["queued"] == 2, json.dumps(st))
    check("and tokens that were never words at all are counted apart from it",
          st["refused"] >= 6, json.dumps(st))

    # ── 5. Cooling off after a failure ───────────────────────────────────────
    group("5. a word that failed everywhere is left alone for a while")

    q2 = acquire_queue.AcquireQueue()
    q2._failed["gizmoish"] = time.time()
    check("it is not retried immediately", q2.submit(["gizmoish"]) == 0)
    q2._failed["gizmoish"] = time.time() - acquire_queue.RETRY_AFTER - 1
    check("but it is once the retry window has passed", q2.submit(["gizmoish"]) == 1)
    check("the window is long enough to outlast an outage",
          acquire_queue.RETRY_AFTER >= 6 * 60 * 60)

    # ── 6. Length limits ─────────────────────────────────────────────────────
    group("6. nothing long enough to be a lesson can be accepted")

    # This is the guard against the defect that produced the wrong animation for
    # how/happy/please: an hour-long lesson video subsampled to 30 frames.
    check("the ceiling is a few seconds, not minutes",
          0 < acquire_queue.MAX_CLIP_SECONDS <= 20, f"{acquire_queue.MAX_CLIP_SECONDS}")
    check("and there is a floor, so a still frame is not mistaken for a sign",
          acquire_queue.MIN_CLIP_SECONDS > 0)
    check("one word cannot monopolise the worker",
          acquire_queue.PER_WORD_BUDGET <= 120 and acquire_queue.MAX_DIRECT_ATTEMPTS <= 10)
    check("the queue itself is bounded", acquire_queue.QUEUE_LIMIT <= 1000)

# ── 7. Two threads on the registry at once ───────────────────────────────────
group("7. the worker can write while the request path reads")

# The acquisition worker records sources from its own thread while translations
# read the registry from theirs. Only writes are locked — see the note in
# source_registry — so this is the check that the unlocked read path cannot see a
# half-written file, and that a write cannot be lost off the end of the disk copy.
import threading  # noqa: E402  (only this section needs it)

with tempfile.TemporaryDirectory() as tmp:
    source_registry.EXTRA_SOURCES = Path(tmp) / "extra_sources.json"
    source_registry._cache = {"words": {}}
    source_registry._mtime = None

    errors = []
    words = [f"thrword{i}" for i in range(6)]

    def writer(n):
        try:
            for i in range(25):
                source_registry.add_source(words[i % len(words)],
                                           f"https://example.test/w{n}-{i}.mp4",
                                           path=Path(tmp) / f"w{n}-{i}.mp4")
        except Exception as e:                       # pragma: no cover
            errors.append(f"writer: {type(e).__name__}: {e}")

    def reader():
        try:
            for _ in range(200):
                for w in words:
                    for e in source_registry.extra_for(w):
                        # Touching the fields the daemon touches: a torn read would
                        # show up here as a KeyError or a non-dict entry.
                        assert isinstance(e, dict) and "url" in e
                    source_registry.candidates_for(w)
        except Exception as e:                       # pragma: no cover
            errors.append(f"reader: {type(e).__name__}: {e}")

    threads = [threading.Thread(target=writer, args=(n,)) for n in range(4)]
    threads += [threading.Thread(target=reader) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)

    check("neither side raised", not errors, "; ".join(errors[:3]))
    check("no thread is still running", all(not t.is_alive() for t in threads))

    with open(source_registry.EXTRA_SOURCES, encoding="utf-8") as f:
        final = json.load(f)
    check("the file on disk is still valid json with every word in it",
          sorted(final.get("words", {})) == sorted(words), str(sorted(final.get("words", {}))))
    check("each word is still capped, and holds no duplicate url",
          all(0 < len(v) <= 5 and len({e["url"] for e in v}) == len(v)
              for v in final["words"].values()))

    # The daemon decides "we already have this word" from the presence of a path on
    # a learned entry, so that a restart does not re-hunt everything the last run
    # found. That contract is here rather than in the daemon because the daemon
    # branch needs mediapipe to import.
    source_registry.add_source("haspath", "https://example.test/h.mp4",
                               path=Path(tmp) / "h.mp4")
    source_registry.add_source("nopath", "https://example.test/n.mp4")
    check("a recorded download reports where it landed",
          any(e.get("path") for e in source_registry.extra_for("haspath")))
    check("a url recorded without a download does not",
          not any(e.get("path") for e in source_registry.extra_for("nopath")))

# ── 8. Urgency: the dictionary click ─────────────────────────────────────────
group("8. a word someone is waiting for goes to the front")

# The background walk and a click are the same queue, and before this they were the
# same priority too — so pressing a word in the dictionary put it behind however
# many hundred words the walk had left, and a word that had failed once was simply
# ignored for twelve hours with nothing said. Everything below is about the click
# being able to say "no, this one, now" without giving it a way to run unbounded.

with tempfile.TemporaryDirectory() as tmp:
    source_registry.EXTRA_SOURCES = Path(tmp) / "extra_sources.json"
    source_registry._cache = {"words": {}}
    source_registry._mtime = None

    qu = acquire_queue.AcquireQueue()                       # never started
    check("an urgent word is accepted", qu.submit(["zorbulate"], urgent=True) == 1)
    j = qu.job("zorbulate")
    check("and its job says so", j and j["urgent"] is True and j["state"] == "queued",
          json.dumps(j or {}))
    check("a word this queue has never seen has no job", qu.job("neverasked") is None)
    check("the lookup does not care about case or padding",
          qu.job("  ZORBULATE ") is not None)

    # A promotion, not a second piece of work. `_seen` is what gates the work, so
    # the extra entry is a deliberate no-op that only exists to make the queue pop
    # this word sooner.
    qb = acquire_queue.AcquireQueue()
    check("a background word is queued once", qb.submit(["perambulate"]) == 1)
    check("a second background submit adds nothing", qb.submit(["perambulate"]) == 0)
    check("but an urgent submit of the same word is accepted",
          qb.submit(["perambulate"], urgent=True) == 1)
    check("as a second entry rather than a reshuffle", qb._q.qsize() == 2,
          f"{qb._q.qsize()}")
    first = qb._q.get_nowait()
    check("and it is the one that pops first",
          first[0] == acquire_queue.URGENT and first[2] == "perambulate", str(first))
    check("the leftover entry is the background one",
          qb._q.get_nowait()[0] == acquire_queue.BACKGROUND)
    check("urgent sorts ahead of background, which is what PriorityQueue reads",
          acquire_queue.URGENT < acquire_queue.BACKGROUND)

# ── 9. What urgency is allowed to override, and what it is not ───────────────
group("9. urgency overrides the cooldown, not the safety limits")

qc = acquire_queue.AcquireQueue(already_have=lambda w: w == "water")
qc._failed["gizmoish"] = time.time()
check("a cooling word is still refused to the background walk",
      qc.submit(["gizmoish"]) == 0)
# Pressing replay on a word has to mean something. The person doing it cannot see
# that a twelve-hour cooldown is the reason nothing happened.
check("but a click gets through", qc.submit(["gizmoish"], urgent=True) == 1)
check("and the cooldown is cleared, not merely bypassed once",
      "gizmoish" not in qc._failed)

check("a word already on disk is skipped for the background walk",
      qc.submit(["water"]) == 0)
check("and reported as done from disk, so a poller is not left waiting",
      (qc.job("water") or {}).get("state") == "done" and
      (qc.job("water") or {}).get("source") == "on disk")
# The reason force exists: a word whose only clip is a lesson video several words
# share passes every test this queue can apply.
check("force overrides that", qc.submit(["water"], force=True, urgent=True) == 1)
check("and is recorded, so the status can show it was used",
      qc.status()["forced"] >= 1 and qc.status()["urgent"] >= 2, json.dumps(qc.status()))

# Force is not a second urgency. A forced word that fails is put away like any
# other, which is what stops a caller that always forces from becoming a loop.
qd = acquire_queue.AcquireQueue()
qd._failed["gizmoish"] = time.time()
check("force alone does not beat the cooldown", qd.submit(["gizmoish"], force=True) == 0)

# The queue limit protects the walk from a runaway producer; a click is one word
# and refusing it because the walk filled the queue would be the wrong answer.
qe = acquire_queue.AcquireQueue()
qe.submit([f"zzfill{i}" for i in range(acquire_queue.QUEUE_LIMIT)])
check("the background walk stops at the queue limit",
      qe._q.qsize() >= acquire_queue.QUEUE_LIMIT and qe.submit(["zzoverflow"]) == 0,
      f"{qe._q.qsize()}")
check("a click still gets in", qe.submit(["zzoverflow"], urgent=True) == 1)

check("an urgent attempt is allowed more hosts than the walk",
      acquire_queue.MAX_DIRECT_ATTEMPTS_URGENT > acquire_queue.MAX_DIRECT_ATTEMPTS)
# The urgent budget used to be the larger of the two, because reaching the end of an
# eighteen-URL list one twenty-second timeout at a time needed 75 seconds. The list
# is now probed PROBE_WIDTH at a time, so the same reach costs a fraction of that —
# and a smaller number is the honest bound for work somebody is watching. What has
# to stay true is that a click is allowed to reach further than the walk, which is
# the attempt cap above, not the clock.
check("and it is bounded by attempts rather than by a longer clock",
      acquire_queue.PER_WORD_BUDGET_URGENT <= acquire_queue.PER_WORD_BUDGET,
      f"{acquire_queue.PER_WORD_BUDGET_URGENT} / {acquire_queue.PER_WORD_BUDGET}")
# Bounded all the same. This endpoint is reachable from the page, so "urgent" must
# not mean "unbounded network work on one word".
check("but both are still bounded",
      acquire_queue.MAX_DIRECT_ATTEMPTS_URGENT <= 30 and
      acquire_queue.PER_WORD_BUDGET_URGENT <= 180,
      f"{acquire_queue.MAX_DIRECT_ATTEMPTS_URGENT} / {acquire_queue.PER_WORD_BUDGET_URGENT}")
# A click does not sit through a translation's fetch window at all now — there is no
# BUSY_WAIT_URGENT to compare against, which is the assertion. The CPU contention it
# was introduced for was attributed to "the worker's ffmpeg trimming", and there is
# no ffmpeg on this thread.
check("a click does not wait for a render at all",
      not hasattr(acquire_queue, "BUSY_WAIT_URGENT"))
# Probing several URLs at once is what makes the shorter urgent budget reachable.
check("and the candidate list is probed several at a time",
      2 <= acquire_queue.PROBE_WIDTH <= 8, f"{acquire_queue.PROBE_WIDTH}")

# ── 10. The job record ───────────────────────────────────────────────────────
group("10. a verdict can name the hosts that were actually asked")

# The whole reason this table exists. The dictionary used to word its failure from
# the static `source` label in its own exported word list, so a word no host had
# ever been asked about came back as "signstock did not answer" — a sentence about
# a request that was never made.

qf = acquire_queue.AcquireQueue()
qf.submit(["flumdiddle"], urgent=True)
qf._note_job("flumdiddle", "working")
qf._note_attempt("flumdiddle", "spreadthesign", "https://s.test/f.mp4", False)
qf._note_attempt("flumdiddle", "aslbricks", "https://a.test/f.mp4", False)
qf._note_job("flumdiddle", "failed", reason="no-source")
jf = qf.job("flumdiddle")
check("the hosts come back in the order they were tried",
      [t["source"] for t in jf["tried"]] == ["spreadthesign", "aslbricks"],
      json.dumps(jf["tried"]))
check("none of them is marked as having had it",
      all(t["ok"] is False for t in jf["tried"]))
check("the reason separates 'nobody has it' from 'ran out of time'",
      jf["reason"] == "no-source")
check("and the attempt is closed off", jf["finished_at"] is not None)

# Handed out as a copy: the poller is a different thread from the worker that is
# appending to `tried`.
jf["tried"].append({"source": "spoofed", "url": None, "ok": True})
check("what a poller gets back cannot be edited into the queue's own record",
      len(qf.job("flumdiddle")["tried"]) == 2)

# A click on a word that already failed is a fresh attempt, and the hosts from the
# old one are not what is happening now.
qf.submit(["flumdiddle"], urgent=True)
jf2 = qf.job("flumdiddle")
check("a re-submit starts the record over",
      jf2["state"] == "queued" and jf2["tried"] == [] and jf2["reason"] is None and
      jf2["finished_at"] is None, json.dumps(jf2))

# A promotion arrives as "queued" for a word the worker already has in hand.
qf._note_job("flumdiddle", "working")
qf._note_job("flumdiddle", "queued", urgent=True)
check("promoting a word already in hand does not report it as back in the queue",
      qf.job("flumdiddle")["state"] == "working")

for i in range(60):
    qf._note_attempt("flumdiddle", f"host{i}", None, False)
check("the tried list is bounded, so one word cannot become a leak",
      len(qf.job("flumdiddle")["tried"]) <= 40)

qg = acquire_queue.AcquireQueue()
for i in range(acquire_queue.MAX_JOBS + 30):
    qg._note_job(f"zzjob{i}", "queued")
    qg._note_job(f"zzjob{i}", "done", source="on disk")
qg._note_job("zzstillgoing", "working")
for i in range(acquire_queue.MAX_JOBS + 5):
    qg._note_job(f"zzmore{i}", "done", source="on disk")
check("the table is capped", len(qg.jobs()) <= acquire_queue.MAX_JOBS,
      f"{len(qg.jobs())}")
check("and what is dropped is settled records, not one still being worked on",
      "zzstillgoing" in qg.jobs())
check("jobs() reports every word it still holds",
      all(v["word"] == k for k, v in qg.jobs().items()))

# ── 11. The candidates are probed together, not walked one at a time ─────────
group("11. a word's candidates are asked all at once")
# The whole of why a dictionary click used to take ~48 seconds. `download_direct`
# was called with a 20-second timeout per URL and nothing overrode it, so a word
# whose first three hosts had gone quiet spent a minute finding out. Now a round of
# PROBE_WIDTH URLs is asked at once with a Range request, and the real download is
# spent only on one that answered.

PROBED = []
FETCHED = []
BOUNDS = []


class FakeNetwork:
    """
    Stands in for video_fetcher. `has` is the set of URLs with a clip behind them;
    `slow` are the ones whose probe times out without answering either way.

    Every probe sleeps, so a serial walk and a concurrent round are distinguishable
    by wall clock — which is the one thing about this change that cannot be checked
    by counting calls.
    """

    def __init__(self, has=(), slow=(), delay=0.25):
        self.has = set(has)
        self.slow = set(slow)
        self.delay = delay

    def probe_direct(self, url, timeout=None):
        time.sleep(self.delay)
        PROBED.append((url, time.time()))
        if url in self.slow:
            return None
        return url in self.has

    def fetch(self, url, dest, how="direct", max_seconds=None):
        FETCHED.append(url)
        # The bound the queue passes is what stops a host trickling a compilation
        # from outliving the word's whole budget, so it is checked rather than
        # merely accepted: a caller that forgot it would look identical here.
        BOUNDS.append(max_seconds)
        return Path(dest) if url in self.has else None

    def source_label(self, url):
        return "fake"


def with_network(net, **kwargs):
    """An AcquireQueue whose video_fetcher is `net`, and a restore function."""
    real = acquire_queue.video_fetcher
    acquire_queue.video_fetcher = net
    q = acquire_queue.AcquireQueue(**kwargs)
    # The last resort after every direct candidate refuses is a yt-dlp search,
    # which is the one part of _acquire that would leave this process. Stubbed per
    # instance rather than patched on the module: it keeps "found nothing" as a
    # reachable outcome here without any of these checks depending on whether
    # yt_dlp happens to be installed.
    q._youtube = lambda w, deadline, urgent=False: None
    return q, (lambda: setattr(acquire_queue, "video_fetcher", real))


def insts(*urls):
    return [{"path": None, "url": u, "video_id": f"v{i}", "start": 1, "end": -1}
            for i, u in enumerate(urls)]


# Six URLs on live hosts, only the last of which has the clip. Serially that is six
# probes end to end; in rounds of PROBE_WIDTH it is two.
SIX = [f"https://media.spreadthesign.com/video/mp4/{i}.mp4" for i in range(6)]
net = FakeNetwork(has={SIX[5]})
q11, restore = with_network(net, known_instances=lambda w: insts(*SIX))
try:
    PROBED.clear()
    FETCHED.clear()
    started = time.time()
    q11._acquire("zzprobe", urgent=True)
    elapsed = time.time() - started

    check("every candidate was asked", len(PROBED) >= 6, f"{len(PROBED)}")
    # Two rounds of four (the sixth URL falls in the second round), so about two
    # probe delays rather than six. The bound is deliberately loose — this is a
    # thread pool on a loaded machine — but it is far below the serial 1.5s.
    check("in rounds rather than one after another",
          elapsed < net.delay * 4, f"{elapsed:.2f}s for {len(PROBED)} probes")
    first_round = sorted(t for _, t in PROBED)[:acquire_queue.PROBE_WIDTH]
    check("the first round really was concurrent",
          first_round[-1] - first_round[0] < net.delay,
          f"spread {first_round[-1] - first_round[0]:.2f}s")
    # And the download is spent once, on the URL that answered — not on each of
    # the five that did not.
    check("only the candidate that answered was downloaded",
          FETCHED == [SIX[5]], str(FETCHED))
    check("and the word is recorded as acquired",
          q11.job("zzprobe")["state"] == "done", json.dumps(q11.job("zzprobe")))
    check("with every host it asked named in the record",
          len(q11.job("zzprobe")["tried"]) >= 6,
          json.dumps(q11.job("zzprobe")["tried"]))
    check("and the download was given a bound, so it cannot outlive the budget",
          BOUNDS and all(b is not None and 0 < b <= acquire_queue.PER_WORD_BUDGET_URGENT
                         for b in BOUNDS), str(BOUNDS))
finally:
    restore()

# A round costs the winner's probe, not the slowest probe in it. Measured on the
# real hosts: spreadthesign answered `bull` in 1.3s inside a round that took 7.0s,
# because asldeafined was still thinking about a clip nothing was going to use.
FIRST = "https://media.spreadthesign.com/video/mp4/quick.mp4"
SLUGGISH = [f"https://media.asldeafined.com/vocabulary/slow{i}.mp4" for i in range(3)]


class Uneven(FakeNetwork):
    def probe_direct(self, url, timeout=None):
        time.sleep(0.02 if url == FIRST else 1.2)
        PROBED.append((url, time.time()))
        return url in self.has


q11c, restore = with_network(Uneven(has={FIRST}),
                            known_instances=lambda w: insts(FIRST, *SLUGGISH))
try:
    FETCHED.clear()
    started = time.time()
    q11c._acquire("zzquick", urgent=True)
    check("the round is over when the best-ranked host answers",
          time.time() - started < 1.0, f"{time.time() - started:.2f}s")
    check("and it is that host's clip that was taken", FETCHED == [FIRST], str(FETCHED))
finally:
    restore()

# A probe that does not answer is not a "no". These hosts are slow far more often
# than they are missing, and writing one off on a 3-second probe would lose a clip
# the old serial walk would have found.
slow_url = "https://media.spreadthesign.com/video/mp4/slow.mp4"
net2 = FakeNetwork(has={slow_url}, slow={slow_url}, delay=0.05)
q11b, restore = with_network(net2, known_instances=lambda w: insts(slow_url))
try:
    FETCHED.clear()
    q11b._acquire("zzslow", urgent=True)
    check("a probe that times out is followed up rather than written off",
          FETCHED == [slow_url], str(FETCHED))
    check("and the clip it had is acquired",
          q11b.job("zzslow")["state"] == "done", json.dumps(q11b.job("zzslow")))
finally:
    restore()

# ── 12. What the job record says while it is happening ──────────────────────
group("12. a wait shows what it is doing")
# Nothing was instrumented: queued_at/started_at/finished_at were recorded and
# reached the browser, and no code differenced them. A twelve-second wait with a
# stage on it reads as work; the same twelve seconds without one reads as a hang.

STAGES = []
seen_url = "https://media.spreadthesign.com/video/mp4/staged.mp4"


class StageWatcher(FakeNetwork):
    def probe_direct(self, url, timeout=None):
        STAGES.append(q12.job("zzstage")["stage"])
        return super().probe_direct(url, timeout)

    def fetch(self, url, dest, how="direct", max_seconds=None):
        STAGES.append(q12.job("zzstage")["stage"])
        return super().fetch(url, dest, how, max_seconds)


extracted = []
q12, restore = with_network(StageWatcher(has={seen_url}, delay=0.0),
                            known_instances=lambda w: insts(seen_url),
                            extract=lambda w, e: extracted.append(w))
try:
    q12._acquire("zzstage", urgent=True)
    check("the record says 'probing' while the probes are out",
          STAGES and STAGES[0] == "probing", str(STAGES))
    check("and 'downloading' while the clip comes down",
          "downloading" in STAGES, str(STAGES))
    job12 = q12.job("zzstage")
    check("a settled job carries no stage, so it does not read as still going",
          job12["stage"] is None, json.dumps(job12))
    check("and it can be timed, which is what the three timestamps are for",
          job12["started_at"] is not None and job12["finished_at"] is not None
          and job12["finished_at"] >= job12["queued_at"], json.dumps(job12))
    # The point of moving the landmark pass here: `done` means playable.
    check("the clip was extracted before the word was called done",
          extracted == ["zzstage"], str(extracted))
finally:
    restore()

# An extract hook that raises does not lose the acquisition. The clip is on disk
# either way and the request path still knows how to extract it — which is what
# happened for every acquired word before the hook existed.
def boom(word, entry):
    raise RuntimeError("mediapipe is not here")


q12b, restore = with_network(FakeNetwork(has={seen_url}, delay=0.0),
                             known_instances=lambda w: insts(seen_url),
                             extract=boom)
try:
    q12b._acquire("zzboom", urgent=True)
    check("an extraction that fails still leaves the word acquired",
          q12b.job("zzboom")["state"] == "done", json.dumps(q12b.job("zzboom")))
finally:
    restore()

# ── 13. A click interrupts the walk ─────────────────────────────────────────
group("13. a background word stands down for a click")
# Front of the queue bought nothing while the word in hand had a 45-second budget
# of its own: a click arriving mid-word waited that word out, and then waited
# GAP_BETWEEN_WORDS on top, for ~46.5s before its first HTTP request.

MANY = [f"https://media.spreadthesign.com/video/mp4/n{i}.mp4" for i in range(12)]
q13, restore = with_network(FakeNetwork(has=(), delay=0.0),
                            known_instances=lambda w: insts(*MANY))
try:
    # A click lands while the background word is between probe rounds.
    q13._urgent_waiting = 1
    PROBED.clear()
    result = q13._acquire("zzbackground", urgent=False)
    check("the background word puts itself down", result is acquire_queue._PREEMPTED,
          repr(result))
    check("before reaching the end of its candidates",
          len(PROBED) == 0, f"{len(PROBED)} probes")
    check("and goes back in the queue rather than being dropped",
          q13.job("zzbackground")["state"] == "queued",
          json.dumps(q13.job("zzbackground")))
    # The record has to say it is waiting, not working. A poller watching a word
    # left at "working" with a stage on it is watching something nothing is doing.
    check("with no stage left naming a step that stopped",
          q13.job("zzbackground")["stage"] is None,
          json.dumps(q13.job("zzbackground")))
    check("and it says why it went backwards",
          q13.job("zzbackground")["reason"] == "preempted",
          json.dumps(q13.job("zzbackground")))
    check("not recorded as a failure, which would cool it for twelve hours",
          "zzbackground" not in q13._failed and q13.status()["failed"] == 0,
          json.dumps(q13.status()))
    check("and the stand-down is counted", q13.status()["preempted"] >= 1,
          json.dumps(q13.status()))

    # A click does not stand down for another click. Two people waiting is worse
    # than one, and the second is behind the first in the queue anyway.
    q13._urgent_waiting = 1
    PROBED.clear()
    urgent_result = q13._acquire("zzclick", urgent=True)
    check("but a click carries on regardless of another click arriving",
          urgent_result is not acquire_queue._PREEMPTED and len(PROBED) > 0,
          f"{urgent_result!r}, {len(PROBED)} probes")
finally:
    restore()

# A click landing after the last probe round is the same stand-down, and used to be
# read as "tried everything, found nothing" — which cooled the word for RETRY_AFTER
# over somebody else's click. Measured on `curtain`: failed / no-source, having never
# been allowed to run its search.
FOUR = [f"https://media.spreadthesign.com/video/mp4/z{i}.mp4" for i in range(4)]
q13c, restore = with_network(FakeNetwork(has=(), delay=0.0),
                            known_instances=lambda w: insts(*FOUR))
try:
    late = q13c._acquire("zzlate", urgent=False)          # nothing pending yet
    check("a word that really did run out of hosts is a failure",
          late is None and q13c.job("zzlate")["reason"] == "no-source",
          json.dumps(q13c.job("zzlate")))
    q13c._urgent_waiting = 1
    late2 = q13c._acquire("zzlate2", urgent=False)
    check("but one that stood down after its last round is not",
          late2 is acquire_queue._PREEMPTED, repr(late2))
    check("and is not cooled for hours over somebody else's click",
          "zzlate2" not in q13c._failed and q13c.job("zzlate2")["reason"] == "preempted",
          json.dumps(q13c.job("zzlate2")))
finally:
    restore()

# The stand-down only takes effect between transfers — a socket mid-stream cannot be
# cancelled cleanly — so a background transfer's bound *is* the worst case for how
# long a click waits behind one. Measured at 41.0s before the slice existed.
q13d, restore = with_network(FakeNetwork(has=FOUR[:1], delay=0.0),
                            known_instances=lambda w: insts(*FOUR))
try:
    BOUNDS.clear()
    q13d._acquire("zzslice", urgent=False)
    check("a background transfer is sliced, not given the whole budget",
          BOUNDS and all(0 < b <= acquire_queue.BACKGROUND_FETCH_SLICE
                         for b in BOUNDS), repr(BOUNDS))
    BOUNDS.clear()
    q13d._acquire("zzwhole", urgent=True)
    # A clicked word is sliced too, for a different reason: a probe establishes
    # that a host has the clip, not that it will send it. Unsliced, the first host
    # to answer got everything the word had left — `sauce` spent 31.7s on one
    # signstock URL, failed, and never reached the five candidates behind it.
    check("a clicked one is sliced too, so one stalled host cannot take the word",
          BOUNDS and all(0 < b <= acquire_queue.FETCH_SLICE for b in BOUNDS),
          repr(BOUNDS))
finally:
    restore()

# submit() raises the claim, so the in-flight word can see it without the queue
# having to be inspected. Raised before the put, so the worker can never find the
# entry without the claim.
q13b = acquire_queue.AcquireQueue()
q13b.submit(["zzbg"])
check("a background submit makes no claim on the worker", q13b._urgent_waiting == 0)
q13b.submit(["zzclicked"], urgent=True)
check("a click does", q13b._urgent_waiting == 1)
q13b.submit(["zzclicked2"], urgent=True)
check("and two clicks are two claims, so neither cancels the other's",
      q13b._urgent_waiting == 2)

# ── 14. The search fallback lives inside the word's budget ───────────────────
group("14. the last resort cannot outlive the budget")
# Measured on `curtain`: every direct host refused it, and the search fallback that
# ran afterwards had no wall clock of its own — a search whose socket_timeout was 20
# per operation, then a full YouTube download with nothing bounding it at all. The
# word failed at 69.7s against a 30s budget. Both halves are now floored and bounded.

q14 = acquire_queue.AcquireQueue()
t14 = time.time()
check("a fallback with no time to finish in is not started",
      q14._youtube("zzlate", time.time() + 1.0) is None)
check("and refusing costs nothing — no search goes out",
      time.time() - t14 < 0.5, f"{time.time() - t14:.2f}s")
check("the floor leaves room for both halves of it, not just the search",
      acquire_queue.YOUTUBE_MIN_SECONDS > acquire_queue.YOUTUBE_MIN_FETCH_SECONDS,
      f"{acquire_queue.YOUTUBE_MIN_SECONDS} vs "
      f"{acquire_queue.YOUTUBE_MIN_FETCH_SECONDS}")

# A search that runs long is abandoned at the budget rather than waited out. This
# is the check that matters: yt_dlp's socket_timeout is per socket operation, so a
# search can stay under every one of its own timeouts and still take a minute.
q14._youtube_search = lambda word, deadline: time.sleep(30) or ("u", Path("p"))
t14 = time.time()
overran = q14._youtube("zzslow", time.time() + acquire_queue.YOUTUBE_MIN_SECONDS)
spent = time.time() - t14
check("a search that runs long is abandoned, not waited out",
      overran is None, repr(overran))
check("and abandoned at the budget, not after it",
      spent < acquire_queue.YOUTUBE_MIN_SECONDS + 1.0, f"{spent:.1f}s")

# And a click gets in front of it. The search is the longest single step a word has,
# so before it was waited on in slices it was the one place a background word could
# still make a click wait out most of a budget — measured at 39.6s.
q14._urgent_waiting = 1
t14 = time.time()
stood = q14._youtube("zzslow2", time.time() + 60.0, urgent=False)
spent = time.time() - t14
check("a background search stands down for a click instead of finishing",
      stood is None and spent < 2.0, f"{stood!r} after {spent:.1f}s")
q14._urgent_waiting = 0

# The bound has to reach the YouTube download too. It used to stop at the direct
# path, which is the one that was never the problem.
YT_BOUNDS = []
real_yt = video_fetcher.download_ytdlp
video_fetcher.download_ytdlp = \
    lambda url, dest, **kw: YT_BOUNDS.append(kw.get("max_seconds")) or None
try:
    video_fetcher.fetch("https://youtu.be/zz", Path("zznever.mp4"), "ytdlp",
                        max_seconds=7.5)
    check("a bounded fetch bounds the YouTube transport as well",
          YT_BOUNDS == [7.5], repr(YT_BOUNDS))
finally:
    video_fetcher.download_ytdlp = real_yt

print(f"\n{passed} passed, {len(failures)} failed")
if failures:
    for f in failures:
        print(f"  - {f}")
    sys.exit(1)
print("ALL ACQUISITION CHECKS PASSED")
