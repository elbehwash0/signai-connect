"""
Background clip acquisition — the half of "sources for every word" that must not
be allowed to cost a request anything.

Finding a clip for a word nobody has asked for before is slow and unreliable: a
template URL is one round trip that usually 404s, and a YouTube search is several
seconds before a single byte of video arrives. Doing that inside a translation
request would trade the thing the user cares about most — how long a sentence
takes to appear — for a word that is going to be missing from *this* animation
either way. So it happens here instead, on one background thread, and the request
path never waits for it.

The bargain that makes this worth doing: a word asked for once is usually asked
for again. The first sentence containing "perambulate" is captioned "no sign for
this" exactly as it is today; by the time anyone types it again the clip is on
disk and it signs. Nothing gets slower and the vocabulary grows on its own.

Two hard rules, both load-bearing:

  * **No MediaPipe on this thread's own initiative.** This thread downloads files.
    It may ask the animator to extract *the one clip it just landed*, through the
    `extract` callback, and that callback serialises against the request path's own
    extraction — because two MediaPipe graphs running concurrently in one process is
    exactly the kind of change that produces hand-tracking artefacts that are
    impossible to attribute later. What that buys: `state=done` means *playable*
    rather than "an mp4 exists". Before it, the extraction happened inside the next
    translation request, on a different progress channel, after the dictionary had
    already told the user it was finished — so a click cost two waits and only the
    first one was shown.

  * **Nothing long enough to be a lesson.** A YouTube search for "how asl sign"
    returns tutorials as readily as dictionary clips, and a 40-minute tutorial run
    through the extractor produces 30 frames sampled across an hour of unrelated
    signing — which is precisely the defect behind the wrong animations for
    how/happy/please. Anything over MAX_CLIP_SECONDS is refused, and a result
    whose length cannot be established is refused too.

There is a second caller now, and it changes the shape of this file.

Everything above describes work nobody is waiting for. But pressing a word in the
dictionary is a person asking for *that* word, now, and watching — so a click is
submitted `urgent=True`, and urgency means six concrete things, each of which was
wrong for it before:

  * **It goes to the front.** The queue is a PriorityQueue rather than a FIFO, so a
    click is served ahead of a warm-start walk that may have three hundred words in
    front of it. Order within a priority is still arrival order.
  * **It interrupts.** Front of the queue is worth nothing while the word in hand
    has a 45-second budget of its own, which is what made a click cost up to
    46.5 seconds before its first HTTP request. A background word checks for an
    urgent arrival between probe rounds, before each transfer, in slices while its
    search runs, and once more on the way out, and abandons itself when it finds
    one; the politeness gap is skipped for the same reason. Every one of those four
    places was measured to matter: checking only between rounds left a click waiting
    41.0 s behind a transfer, and checking only before the search left it waiting
    39.6 s behind the search. With all four, and with a background transfer sliced to
    BACKGROUND_FETCH_SLICE, a click starts within a fifth of a second. An urgent word
    is never abandoned, including by another urgent word.
  * **It does not stand aside for a render.** `BUSY_WAIT` keeps the background
    walk off the network while a translation is fetching. It used to apply to
    clicks too, for five seconds, on the grounds of CPU contention with "the
    worker's ffmpeg trimming" — there is no ffmpeg in this worker and never was.
    A click *is* the request that matters; it waits for nothing.
  * **The cooldown does not apply.** A word that failed everywhere is put away for
    RETRY_AFTER, which is right for a background walk and absurd as an answer to
    someone pressing replay. An urgent submit clears it.
  * **It tries everything, and it tries several at once.** MAX_DIRECT_ATTEMPTS
    exists so one pathological word cannot monopolise a thread nobody is waiting
    on. When somebody *is* waiting, the useful failure is "every source was tried
    and none of them had it", so the urgent caps are wide enough to reach the end
    of the candidate list — and the candidates are probed PROBE_WIDTH at a time
    rather than one at a time, so the list is reached in seconds instead of
    minutes.
  * **It says what happened, while it is happening.** A background failure only has
    to be counted. A click has to come back with which hosts were asked, in order,
    so the UI can say "spreadthesign, aslbricks and startasl do not have this word"
    instead of naming a host that was never contacted — and with what it is doing
    *now*, because a twelve-second wait with a stage on it reads as work and the
    same twelve seconds without one reads as a hang. That is what the per-word job
    records below are for, and they are the only reason this class keeps state it
    does not use itself.
"""

import itertools
import queue
import re
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout

from config.settings import RAW_VIDEO_DIR
from utils.helpers import setup_logger
from arabic_to_sign import source_registry, video_fetcher

logger = setup_logger("AcquireQueue")

# What a word has to look like to be worth looking for. Callers hand this queue
# whatever they failed to sign, and on the Arabic side of the app that includes
# Arabic tokens the gloss processor could not map. Searching "asl sign" for an
# Arabic string finds nothing and costs the worker a full budget to find out, so
# anything that is not a plain English-looking word is dropped here rather than
# guarded at each of the four call sites.
_SEARCHABLE = re.compile(r"^[a-z][a-z0-9 \-']*$")

# A single lexical sign runs about half a second to four seconds. Twelve is
# generous enough for a slow, fingerspelled, or repeated-for-clarity entry and far
# short of any tutorial.
MAX_CLIP_SECONDS = 12.0
MIN_CLIP_SECONDS = 0.4

# Bounds on what one word may cost the worker. Nothing here is urgent, so the
# limits exist to stop a pathological word monopolising the thread, not to make
# it finish quickly.
MAX_DIRECT_ATTEMPTS = 6
PER_WORD_BUDGET = 45.0

# The longest single transfer any word may hold the worker for. Twelve seconds is
# above every successful direct fetch measured (0.9–6.2 s, with two outliers at
# 10.0 s and 12.6 s) so it truncates almost nothing real, and it is here for two
# separate reasons:
#
#   * For a background word it bounds how long a click waits. A click only takes
#     effect between transfers — a socket mid-stream cannot be cancelled cleanly —
#     so this number *is* that worst case. Measured at 41.0 s before the slice
#     existed: a word's whole budget spent on a clip nobody asked for while
#     somebody watched a spinner.
#   * For an urgent word it bounds how much of the budget one URL may take. A probe
#     says a host has a video; it does not promise the host will send it. Without
#     the slice the first host to answer got everything the word had left, so a
#     host that answered `ftyp` and then trickled took the word down with it —
#     measured on `sauce`: 31.7 s on a single signstock URL, one host in `tried`,
#     `failed`, with five untried candidates behind it. Sliced, that same word gets
#     two more rounds instead.
FETCH_SLICE = 12.0
# Kept as a name because the module docstring and the tests both refer to it.
BACKGROUND_FETCH_SLICE = FETCH_SLICE
YOUTUBE_SEARCH_RESULTS = 4

# The search fallback runs inside the word's own budget, not beside it. Below
# YOUTUBE_MIN_SECONDS remaining it is not started at all, and a candidate entry is
# not fetched with less than YOUTUBE_MIN_FETCH_SECONDS left. Both floors exist
# because the fallback is two network operations, not one: without them a word that
# had already spent its budget failing over every direct host went on to search and
# download unbounded — `curtain`, 69.7 s against a 30 s budget, and still failed.
YOUTUBE_MIN_SECONDS = 8.0
YOUTUBE_MIN_FETCH_SECONDS = 4.0
# How often the search's own thread is looked in on. Short enough that a click does
# not wait a noticeable share of a second, long enough that the wait is not a spin.
SEARCH_POLL_SECONDS = 0.25

# The same two bounds for a word somebody clicked. Wide enough to reach the end of
# the candidate list — a word has at most a handful of WLASL instances plus seven
# template URLs — because "we tried everything" is the only failure worth showing
# someone who is watching, and a cap that stops early makes that sentence a lie.
# The budget is far smaller than it was (75 s) because the walk is no longer
# serial: PROBE_WIDTH URLs are asked at once, and reaching the end of an
# eighteen-URL list now costs about five probe rounds rather than eighteen
# timeouts.
MAX_DIRECT_ATTEMPTS_URGENT = 18
PER_WORD_BUDGET_URGENT = 30.0

# How many candidate URLs are asked at once. Four is enough that a word whose
# first-ranked host has gone quiet still lands inside the probe round, and small
# enough not to look like a scrape to hosts that are small free dictionaries. The
# probes are HEAD-shaped — a 2 KB Range request, no clip is transferred — so the
# three that lose cost those hosts almost nothing.
PROBE_WIDTH = 4

# Priorities. Lower is sooner; the tuple's second element is an arrival counter, so
# words at the same priority keep their order and two words never compare by name.
URGENT = 0
BACKGROUND = 1

# How long the worker will stand aside for a translation that is fetching. A
# background word can wait a minute. A clicked one does not wait at all — see the
# module docstring; the CPU contention this used to be about does not exist.
BUSY_WAIT = 60.0

# Per-word records kept for reporting, newest last. Only enough to cover what a
# session might ask about — this is a status surface, not a history.
MAX_JOBS = 80

# Words that failed everywhere are retried after this long. Hosts come back.
RETRY_AFTER = 12 * 60 * 60
# Politeness between words: these are small free dictionaries, and there is no
# deadline on any of this.
GAP_BETWEEN_WORDS = 1.5
QUEUE_LIMIT = 300

# What _acquire returns when it put a word down for a click rather than settling
# it. Distinct from None, which means "tried everything and found nothing" — the
# caller re-queues one and records a failure for the other.
_PREEMPTED = object()


class AcquireQueue:
    """
    One worker thread that turns words into video files on disk.

    Parameters are callbacks rather than objects so this file never imports the
    animator: it is startable in a test process that has neither MediaPipe nor a
    WLASL index.

      known_instances(word) -> list  the WLASL instances for a word, or []
      already_have(word)    -> bool  true if the word is already renderable
      on_acquired(word, entry)       called after a clip lands, on this thread
      is_busy()             -> bool  true while a request is fetching, so the
                                     worker can stay off the network meanwhile
      extract(word, entry)  -> bool  run the landmark pass over the clip that just
                                     landed, so `done` means playable. Called on
                                     this thread and expected to serialise against
                                     the request path's own extraction; omitted in
                                     tests and in any process without MediaPipe,
                                     in which case the pass happens later on the
                                     request thread exactly as it used to.
    """

    def __init__(self, known_instances=None, already_have=None,
                 on_acquired=None, is_busy=None, extract=None):
        self._known = known_instances or (lambda w: [])
        self._have = already_have or (lambda w: False)
        self._on_acquired = on_acquired or (lambda w, e: None)
        self._is_busy = is_busy or (lambda: False)
        self._extract = extract

        self._q = queue.PriorityQueue()
        self._seq = itertools.count()
        self._seen = set()          # queued or in flight, so a word is never doubled
        self._forced = set()        # queued despite already_have — see submit()
        self._urgent = set()        # queued by a person who is waiting — see submit()
        self._failed = {}           # word -> time of last exhaustion
        self._acquired = []         # recent successes, newest last, for reporting
        self._jobs = OrderedDict()  # word -> what happened to it, for the UI
        self._lock = threading.Lock()
        self._current = None
        # Set by submit() when an urgent word is queued and cleared by the worker
        # when it picks one up. The in-flight background word reads it between
        # attempts and stands down. A counter rather than a flag so two clicks
        # arriving together cannot have the first one's pickup clear the second's
        # claim on the worker.
        self._urgent_waiting = 0
        self._stats = {"queued": 0, "acquired": 0, "failed": 0, "skipped": 0,
                       "refused": 0, "forced": 0, "urgent": 0, "preempted": 0}
        self._thread = threading.Thread(target=self._run, name="acquire", daemon=True)
        self._started = False

    # ── Public surface ───────────────────────────────────────────────────────

    def start(self):
        if not self._started:
            self._started = True
            self._thread.start()
        return self

    def submit(self, words, force=False, urgent=False):
        """
        Queue words for acquisition. Returns how many were actually accepted.

        Cheap and non-blocking by design — this is called from the request path,
        which must not pay for the queue's bookkeeping either.

        `force` bypasses the already_have check and nothing else. It exists for one
        caller: a word that *is* renderable but only from a clip it shares with
        several other words, which is a lesson video and not the sign — see
        clip_choice. Every test this queue can apply says that word is done, and
        the render path is the only place that knows better. The cooldown, the
        dedupe and the queue limit still apply, so a forced word cannot become a
        loop: one failure puts it away for RETRY_AFTER like any other.

        `urgent` is the dictionary click: someone is waiting for this one word.
        It skips ahead of the background walk, ignores the RETRY_AFTER cooldown
        (pressing replay has to mean something), and is allowed the wider caps in
        _acquire. A word that is already queued is *promoted* rather than queued
        twice — a second entry at URGENT is put in and the first one to pop does
        the work, because `_seen` is what gates work and the leftover entry finds
        the word gone from it. That is also why the queue limit is not applied to
        an urgent submit: a promotion adds an entry that will be a no-op, and
        refusing a person's click because a background walk filled the queue is
        the wrong answer to a full queue.
        """
        accepted = 0
        now = time.time()
        with self._lock:
            for raw in words or []:
                word = str(raw or "").strip().lower()
                if not word or len(word) > 40 or not _SEARCHABLE.match(word):
                    # Counted, not silently dropped: a caller sending Arabic or
                    # punctuation is a wiring mistake worth being able to see in
                    # the status without turning on debug logging.
                    self._stats["refused"] += 1
                    continue
                queued = word in self._seen
                if queued and not urgent:
                    continue
                if not queued and not urgent and self._q.qsize() >= QUEUE_LIMIT:
                    continue
                last = self._failed.get(word)
                if last is not None and (now - last) < RETRY_AFTER:
                    if not urgent:
                        self._stats["skipped"] += 1
                        continue
                    # Asked for by hand: the host may well be back, and the person
                    # asking has no way to know a cooldown is why nothing happened.
                    self._failed.pop(word, None)
                if self._have(word) and not force and not queued:
                    # Not asked when the word is already in the queue: the entry
                    # sitting there re-checks this itself just before it spends a
                    # budget, and answering "done" here for a word that is still
                    # working would be a report about a different attempt.
                    self._stats["skipped"] += 1
                    self._note_job(word, "done", urgent=urgent, source="on disk")
                    continue
                if force:
                    # Remembered because _run checks already_have a second time,
                    # just before spending a budget on a word that may have been
                    # satisfied while it sat in the queue. That check would undo
                    # this one.
                    self._forced.add(word)
                    self._stats["forced"] += 1
                if urgent:
                    self._urgent.add(word)
                    self._stats["urgent"] += 1
                    # Read by the in-flight background word, which abandons itself
                    # when it sees this. Raised before the queue put so the worker
                    # can never find the entry without the claim.
                    self._urgent_waiting += 1
                self._seen.add(word)
                self._q.put((URGENT if urgent else BACKGROUND, next(self._seq), word))
                self._stats["queued"] += 1
                self._note_job(word, "queued", urgent=urgent)
                accepted += 1
        return accepted

    def status(self):
        with self._lock:
            return {
                "running": self._started and self._thread.is_alive(),
                "pending": self._q.qsize(),
                "current": self._current,
                "recent": list(self._acquired[-12:]),
                "cooling": len(self._failed),
                **self._stats,
            }

    def job(self, word):
        """
        What happened to one word, or None if this queue has never seen it.

        The dictionary polls this while it waits. Returned as a copy — the caller
        is a different thread, and handing out the live dict would let a poll read
        a `tried` list while the worker is appending to it.
        """
        w = str(word or "").strip().lower()
        with self._lock:
            job = self._jobs.get(w)
            return dict(job, tried=list(job["tried"])) if job else None

    def jobs(self):
        """Every tracked word, oldest first. Same copy rule as job()."""
        with self._lock:
            return {w: dict(j, tried=list(j["tried"])) for w, j in self._jobs.items()}

    # ── Job records ──────────────────────────────────────────────────────────
    # Kept for one reason: a failure has to be able to name the hosts that were
    # actually asked. Before this, the dictionary reported the `source` label from
    # its own exported word list — so a word that no host had ever been asked about
    # came back as "signstock did not answer", which is a sentence about a request
    # that was never made.
    #
    # Every one of these runs under `self._lock`; they are called from submit (any
    # thread) and from the worker (one thread), and the reader is a third.

    def _note_job(self, word, state, urgent=None, source=None, reason=None,
                  stage=None):
        job = self._jobs.get(word)
        now = time.time()
        if job is None:
            job = {"word": word, "state": state, "urgent": bool(urgent),
                   "queued_at": now, "started_at": None, "finished_at": None,
                   "tried": [], "source": None, "reason": None, "stage": stage}
            self._jobs[word] = job
        else:
            # A re-submit is a new attempt at the same word: the previous verdict
            # and the hosts it was based on are no longer what is happening.
            if state == "queued" and job["state"] in ("done", "failed"):
                job.update(queued_at=now, started_at=None, finished_at=None,
                           tried=[], source=None, reason=None, stage=None)
            # A promotion arrives as "queued" for a word the worker already has in
            # hand. Reporting it as queued would look, to whoever is polling, like
            # the attempt they are watching went backwards.
            #
            # A preemption is the one case where it genuinely did go backwards: the
            # word was put down mid-attempt for a click and is waiting its turn
            # again. Saying "working" for it would leave a poller watching a word
            # nothing is working on, and leave `stage` naming a step that stopped.
            if reason == "preempted":
                job.update(state="queued", started_at=None, stage=None)
            elif not (state == "queued" and job["state"] == "working"):
                job["state"] = state
            if urgent:
                job["urgent"] = True
        if state == "working" and job["started_at"] is None:
            job["started_at"] = now
        if state in ("done", "failed"):
            job["finished_at"] = now
            # Nothing is in flight any more, and a stale "probing" beside a
            # finished state reads as a job that is still going.
            job["stage"] = None
        elif stage is not None:
            job["stage"] = stage
        if source is not None:
            job["source"] = source
        if reason is not None:
            job["reason"] = reason
        self._jobs.move_to_end(word)
        self._trim_jobs()
        return job

    def _note_attempt(self, word, source, url, ok):
        job = self._jobs.get(word)
        if job is None:
            return
        # Bounded for the same reason the table is: a word with twenty candidates
        # is normal, a word with two hundred is a bug and must not be a leak.
        if len(job["tried"]) < 40:
            job["tried"].append({"source": source, "url": url, "ok": bool(ok)})

    def _trim_jobs(self):
        """Drop the oldest settled records once the table is over its ceiling."""
        if len(self._jobs) <= MAX_JOBS:
            return
        for w in list(self._jobs):
            if len(self._jobs) <= MAX_JOBS:
                break
            if self._jobs[w]["state"] in ("done", "failed"):
                del self._jobs[w]

    # ── Worker ───────────────────────────────────────────────────────────────

    def _run(self):
        while True:
            _priority, _seq, word = self._q.get()
            urgent = False
            # Set when this word stood down for a click. Acted on in `finally`,
            # after `_seen` is cleared: re-queueing before that clears it would put
            # an entry in that the pop sees as a stale promotion and drops, and the
            # word would be silently lost rather than deferred.
            requeue = False
            forced = False
            try:
                with self._lock:
                    # A leftover promotion entry: this word was already worked by
                    # whichever of its entries popped first. `_seen` is what gates
                    # work, so its absence is the whole test — and it costs nothing,
                    # which is why promoting an urgent word is allowed to enqueue a
                    # duplicate rather than reshuffle the queue.
                    stale = word not in self._seen
                    urgent = word in self._urgent
                    forced = word in self._forced
                    if urgent and self._urgent_waiting > 0:
                        # Claimed. Whatever a background word was standing down for
                        # is now in hand, so the claim is spent whether this entry
                        # turns out to be stale or not.
                        self._urgent_waiting -= 1
                if stale:
                    continue
                # Stay off the network while a translation is fetching. The queue
                # exists to keep requests fast; competing with one for bandwidth
                # would defeat the whole point. A clicked word does not wait: it is
                # itself the request that matters, and the person watching would
                # read even a few seconds of standing still as a hang.
                if not urgent:
                    waited = 0.0
                    while self._is_busy() and waited < BUSY_WAIT:
                        time.sleep(0.5)
                        waited += 0.5
                        # A click that arrived while this word was standing aside
                        # should not have to wait out the rest of the minute.
                        if self._preempted(urgent):
                            break
                    if self._preempted(urgent):
                        with self._lock:
                            self._stats["preempted"] += 1
                            self._note_job(word, "queued", reason="preempted")
                        requeue = True
                        continue
                if self._have(word) and not forced:
                    with self._lock:
                        self._stats["skipped"] += 1
                        self._note_job(word, "done", source="on disk")
                    continue
                requeue = self._acquire(word, urgent=urgent) is _PREEMPTED
            except Exception as e:
                logger.debug(f"acquire failed for '{word}': {type(e).__name__}: {e}")
                with self._lock:
                    if self._jobs.get(word, {}).get("state") == "working":
                        self._note_job(word, "failed", reason="error")
            finally:
                with self._lock:
                    self._seen.discard(word)
                    self._forced.discard(word)
                    self._urgent.discard(word)
                    self._current = None
                    if requeue:
                        self._seen.add(word)
                        # A deferred word keeps whatever made it worth doing.
                        # Losing `force` here would let the second attempt take the
                        # already_have shortcut and report "on disk" for the exact
                        # word the render path asked to re-acquire.
                        if forced:
                            self._forced.add(word)
                        self._q.put((BACKGROUND, next(self._seq), word))
                self._q.task_done()
            # Politeness between words — and only between background words. Making a
            # click wait a second and a half before its first request is a second and
            # a half of somebody watching a spinner for no host's benefit.
            with self._lock:
                pending_urgent = self._urgent_waiting > 0
            if not urgent and not pending_urgent:
                time.sleep(GAP_BETWEEN_WORDS)

    def _preempted(self, urgent):
        """
        True when a background word in flight should stand down for a click.

        Checked between attempts rather than acted on asynchronously: an attempt
        already in the air is cheap to finish and impossible to cancel cleanly, and
        the whole cost being avoided here is the *rest* of a 45-second budget.
        Never true for an urgent word — a click abandoning another click would make
        two people wait instead of one.
        """
        if urgent:
            return False
        with self._lock:
            return self._urgent_waiting > 0

    def _stand_down(self, word):
        """
        Put a background word back in the queue for a click, and say so.

        `queued` and not `failed`: nothing is wrong with the word, it lost its turn.
        Recording it as a failure would cool it for the negative TTL and lose it for
        hours over a click that has nothing to do with it.
        """
        with self._lock:
            self._stats["preempted"] += 1
            self._note_job(word, "queued", reason="preempted")
        logger.debug(f"'{word}' stood down for an urgent word")
        return _PREEMPTED

    def _acquire(self, word, urgent=False):
        with self._lock:
            self._current = word
            self._note_job(word, "working", stage="resolving")
        max_attempts = MAX_DIRECT_ATTEMPTS_URGENT if urgent else MAX_DIRECT_ATTEMPTS
        budget = PER_WORD_BUDGET_URGENT if urgent else PER_WORD_BUDGET
        deadline = time.time() + budget

        # Templates and anything already learned, in that order. Both are plain
        # GETs whose payload is checked by container magic bytes, so a host that
        # answers 200 with an HTML stub is rejected rather than cached.
        #
        # The transport is filtered out here rather than carried along: everything
        # below probes and downloads over plain HTTP, and a YouTube candidate has
        # no URL a Range request can ask about. Dropping `how` at this point is what
        # lets a round be a list of instances — see _probe_round.
        candidates = [inst for inst, how
                      in source_registry.candidates_for(word, self._known(word))
                      if how == "direct" and not inst.get("path")]
        tried = 0
        exhausted = True
        cursor = 0
        while cursor < len(candidates):
            if tried >= max_attempts or time.time() >= deadline:
                # Which is a different failure from "no host has it", and the only
                # one of the two that is worth retrying immediately.
                exhausted = False
                break
            if self._preempted(urgent):
                return self._stand_down(word)

            # One round: PROBE_WIDTH URLs asked at once, then the real download
            # spent only on a winner. `round_` is in ranked order and the winner is
            # the best-ranked URL that answered, not the first to reply — the
            # ranking is measured reliability, and letting latency override it
            # would prefer a host that is fast at serving the wrong thing.
            round_ = candidates[cursor:cursor + max(1, PROBE_WIDTH)]
            cursor += len(round_)
            tried += len(round_)
            with self._lock:
                self._note_job(word, "working", stage="probing")
            pool, futures = self._probe_round(round_)
            try:
                # Verdicts read in ranked order, one at a time, so the round costs
                # only as long as the winner's own probe. Waiting for all four
                # instead made a word whose best host answered in a second wait out
                # the slowest host in its round — measured at 1.3s of useful work
                # inside a 7.0s round, for a clip nothing was going to use.
                for inst, fut in zip(round_, futures):
                    if time.time() >= deadline:
                        break
                    try:
                        verdict = fut.result()
                    except Exception:
                        verdict = None
                    if verdict is False:
                        # Answered, and not with a video. Recorded so the UI can
                        # name the host as asked-and-refused rather than untried.
                        with self._lock:
                            self._note_attempt(word, self._label(inst),
                                               inst.get("url") or "", False)
                        continue
                    # `None` — the probe timed out — is followed up rather than
                    # skipped. A slow host is the commonest kind of host here and a
                    # three-second probe is not evidence about a clip's existence.
                    #
                    # Checked here and not only between rounds: a round is a handful
                    # of probes and then a real transfer, and the transfer is where
                    # the seconds are. Measured before this check existed, a click
                    # arriving while a background word was mid-download waited 41.0s
                    # — the word's whole budget — with the stand-down counter at zero,
                    # because the only test for a pending click was one loop out.
                    if self._preempted(urgent):
                        return self._stand_down(word)
                    with self._lock:
                        self._note_job(word, "working", stage="downloading")
                    url = inst.get("url") or ""
                    label = self._label(inst)
                    dest = RAW_VIDEO_DIR / f"{inst.get('video_id') or 'acq'}.mp4"
                    # Never longer than this word has left, and never longer than
                    # one transfer is worth — a probe establishes that a host has the
                    # clip, not that it will send it. See FETCH_SLICE for the two
                    # things that bound.
                    slice_ = min(deadline - time.time(), FETCH_SLICE)
                    path = video_fetcher.fetch(url, dest, "direct",
                                               max_seconds=max(3.0, slice_))
                    with self._lock:
                        self._note_attempt(word, label, url, path is not None)
                    if path is not None:
                        return self._record(word, url, path, label)
            finally:
                # The probes that lost are of no further interest. Not waited on:
                # they are Range requests on a socket that will close itself, and
                # the point of the round is to stop paying for the slowest one.
                for fut in futures:
                    fut.cancel()
                if pool is not None:
                    pool.shutdown(wait=False)

        # A click arriving here is the same stand-down as one arriving mid-round, and
        # has to be recorded as one. Reading it as "tried everything, found nothing"
        # cooled a perfectly good word for RETRY_AFTER over somebody else's click:
        # measured on `curtain`, which was marked `failed / no-source` having never
        # been allowed to run its search at all.
        if self._preempted(urgent):
            return self._stand_down(word)

        if time.time() < deadline:
            with self._lock:
                self._note_job(word, "working", stage="searching")
            hit = self._youtube(word, deadline, urgent)
            # A click can land during the search as easily as during a round, and
            # the search is the longest single step a word has. Checked again on the
            # way out so those seconds are not charged to the word as a failure.
            if hit is None and self._preempted(urgent):
                return self._stand_down(word)
            with self._lock:
                self._note_attempt(word, "youtube", hit[0] if hit else None,
                                   hit is not None)
            if hit is not None:
                return self._record(word, hit[0], hit[1], "youtube")
        else:
            exhausted = False

        with self._lock:
            self._failed[word] = time.time()
            self._stats["failed"] += 1
            self._note_job(word, "failed",
                           reason="no-source" if exhausted else "out-of-time")
        logger.info(f"no source found for '{word}' after {tried} direct attempts")
        return None

    @staticmethod
    def _label(inst):
        return inst.get("source") or video_fetcher.source_label(inst.get("url") or "")

    def _probe_round(self, round_):
        """
        Ask a handful of URLs at once whether they have a video.

        Returns `(pool, futures)`, futures in the order the instances were given, so
        the caller can read verdicts in *ranked* order and stop at the first host
        that answers rather than waiting for the whole round. Each verdict is
        True / False / None — see probe_direct.

        A thread pool per round rather than one for the queue's lifetime: these
        rounds are seconds apart at most and a pool that outlives them would hold
        four idle threads in a process whose whole point is to stay out of the way.
        The caller shuts it down, and does so without waiting.
        """
        if len(round_) == 1:
            # One URL is not worth a thread. Wrapped in a settled future so the
            # caller has one shape to read either way.
            fut = Future()
            fut.set_result(video_fetcher.probe_direct(round_[0].get("url") or ""))
            return None, [fut]
        pool = ThreadPoolExecutor(max_workers=len(round_),
                                  thread_name_prefix="probe")
        return pool, [pool.submit(video_fetcher.probe_direct,
                                  inst.get("url") or "") for inst in round_]

    def _record(self, word, url, path, source):
        entry = source_registry.add_source(word, url, path=path, source=source)
        # The landmark pass, before anyone is told the word is done. It is the
        # difference between "an mp4 is on disk" and "this word plays": without it
        # the extraction happened inside the next translation request, on a
        # different progress channel, after the dictionary's own progress had
        # closed — so a click cost two waits and showed one. Failure here is not
        # failure of the acquisition: the clip is on disk and the request path can
        # still extract it, exactly as it did before.
        if self._extract is not None:
            with self._lock:
                self._note_job(word, "working", stage="extracting")
            try:
                self._extract(word, entry)
            except Exception as e:
                logger.debug(f"extract after acquire failed for '{word}': "
                             f"{type(e).__name__}: {e}")
        with self._lock:
            self._stats["acquired"] += 1
            self._acquired.append({"word": word, "source": source})
            self._failed.pop(word, None)
            self._note_job(word, "done", source=source)
        logger.info(f"acquired '{word}' from {source}")
        try:
            self._on_acquired(word, entry)
        except Exception as e:
            logger.debug(f"on_acquired hook failed for '{word}': {e}")
        return entry

    # ── YouTube, as the last resort ──────────────────────────────────────────

    def _youtube(self, word, deadline, urgent=False):
        """
        Search for a short clip of this sign, inside what is left of `deadline`.

        The search is run on a thread and *abandoned* on timeout rather than waited
        out. That is the only bound available: yt_dlp exposes `socket_timeout`, which
        is per socket operation, and a search that retries a few times over a slow
        route stays under every one of them while taking a minute in total. Measured
        on `curtain` — whose every direct host refused it — the direct phase took
        2.6 s and the search then took 60.6 s of a 27.4 s allowance, so a word that
        was always going to fail failed at 63 s against a 30 s budget.

        Waited on in short slices rather than in one call, so a background word can
        still stand down for a click while its search runs. This is the longest single
        step a word has, and before the slicing it was the one place a click could
        still be made to wait out most of a budget.

        An abandoned thread is left to finish on its own. It holds a socket and
        nothing else: its return value is dropped, and if it does land an mp4 the
        file is in the raw directory for the next attempt at this word to find.
        """
        left = deadline - time.time()
        if left < YOUTUBE_MIN_SECONDS:
            # Not enough left to search *and* download, and a search that finds a
            # clip it has no time to fetch is worse than one never run: it spends
            # the remainder and still reports nothing.
            logger.debug(f"skipping search for '{word}' — {left:.1f}s left")
            return None
        pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="acq-search")
        fut = pool.submit(self._youtube_search, word, deadline)
        try:
            while time.time() < deadline:
                try:
                    return fut.result(SEARCH_POLL_SECONDS)
                except FutureTimeout:
                    if self._preempted(urgent):
                        logger.debug(f"'{word}' stood down mid-search")
                        return None
                except Exception as e:
                    logger.debug(
                        f"search failed for '{word}': {type(e).__name__}: {e}")
                    return None
            logger.info(f"search for '{word}' abandoned after {left:.1f}s")
            return None
        finally:
            pool.shutdown(wait=False)

    def _youtube_search(self, word, deadline):
        """
        The search itself. Returns (url, path) or None. Called only from _youtube,
        which owns the wall clock — see there.

        The length filter is the whole safety story here — see the module
        docstring. A result with no duration reported is refused rather than
        gambled on.
        """
        try:
            import yt_dlp
        except ImportError:
            logger.debug("yt_dlp not installed — no search fallback")
            return None

        left = max(1.0, deadline - time.time())
        query = f"ytsearch{YOUTUBE_SEARCH_RESULTS}:{word} asl sign"
        opts = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "skip_download": True,
            # Flat extraction returns titles and durations without loading each
            # watch page, which is the difference between one request and four.
            "extract_flat": "in_playlist",
            "logger": video_fetcher._SilentYdlLogger(),
            # A share of what is left, so the search cannot eat the download's
            # half of it. Per socket operation, which is why the clamp is low and
            # why _youtube bounds the whole thing on top of this.
            "socket_timeout": max(4.0, min(20.0, left / 3)),
            "retries": 1,
        }
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(query, download=False)
        except Exception as e:
            logger.debug(f"search failed for '{word}': {type(e).__name__}: {e}")
            return None

        for entry in (info or {}).get("entries") or []:
            if deadline - time.time() < YOUTUBE_MIN_FETCH_SECONDS:
                break
            duration = entry.get("duration")
            title = (entry.get("title") or "").lower()
            vid = entry.get("id")
            if not vid or duration is None:
                continue
            if not (MIN_CLIP_SECONDS <= float(duration) <= MAX_CLIP_SECONDS):
                continue
            # The word has to appear in the title. Search relevance alone will
            # happily return a general ASL lesson that is merely short.
            if word.split()[0] not in title:
                continue
            url = f"https://www.youtube.com/watch?v={vid}"
            dest = RAW_VIDEO_DIR / f"yt_{vid}.mp4"
            # Sliced for the same reason a direct fetch is, and it matters more
            # here: this loop has several candidates and the whole point of
            # filtering by duration and title is that any of them might be the
            # sign. Unsliced, the first one got everything the word had left —
            # measured on `curtain`, where one entry spent 29.5 s of a 30 s budget
            # and returned nothing, so the entries behind it were never tried.
            path = video_fetcher.fetch(
                url, dest, "ytdlp",
                max_seconds=min(deadline - time.time(), FETCH_SLICE))
            if path is not None:
                return url, path
        return None
