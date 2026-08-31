"""
Filling the vocabulary before anyone asks.

The acquisition queue works, and until now nothing ever fed it. Every call to
``acquirer.submit`` is on a path that has *already failed* to sign a word, so the
first time a sentence uses a word the app has 230 local clips for and 1771 it
does not, that word is captioned rather than signed — by design, but the design
only pays off on the second attempt. The user's report is exactly this shape:
"wanna, me isn't in dataset" for a sentence of otherwise ordinary words. 'me' was
never missing from the vocabulary; it sits at tier ``fetch``, and nothing had ever
downloaded it because nothing had ever asked.

So this walks the fetch tier in the background and asks for all of it, commonest
words first, starting a little after the daemon comes up. Words that are already
renderable are skipped by the queue's own ``already_have`` check, so a second run
costs nothing but a dictionary lookup per word.

**The one number that matters here is how *little* it queues at a time.** The
worker is a single thread and the queue is FIFO, so if this dumped 1771 words in,
a word a real request just failed on would sit behind hundreds of speculative ones
and land hours later — turning a feature that is supposed to make the next attempt
work into one that makes it work tomorrow. It therefore tops the queue up to
LOW_WATER and no further: a request's own word is at worst LOW_WATER places back,
about a minute, and the tier still gets walked at roughly a thousand words an
hour.

Progress is remembered on disk because a word that failed everywhere costs six
HTTP round trips and a YouTube search to fail again, the queue's cooling map is
in memory only, and during development this daemon restarts often. Without the
file, every restart re-probes the same hundreds of dead words before reaching
anything new.
"""

import json
import os
import threading
import time
from pathlib import Path

from config.settings import PROCESSED_DIR
from utils.helpers import setup_logger
from arabic_to_sign import video_fetcher

logger = setup_logger("WarmStart")

STATE_FILE = PROCESSED_DIR / "warm_start.json"

# Long enough that the first translation of a session is never competing with
# this for the network, short enough to be well underway before someone finishes
# reading the page.
INITIAL_DELAY = 25.0

# Top up to this depth, never past it. See the module docstring — this is the
# whole reason the walk cannot delay a word somebody is waiting for.
LOW_WATER = 12
POLL_SECONDS = 4.0

# A word this pass has handed over is not handed over again until this has
# passed, whether it worked or not. Matches acquire_queue.RETRY_AFTER: hosts do
# come back, and a word that failed at 09:00 is worth another look tonight.
RECHECK_AFTER = 12 * 60 * 60

# Order matters more than completeness. A word list ordered by how likely it is to
# appear in something a user types puts the payoff in the first few minutes rather
# than the third hour: function words and everyday verbs first, then the practical
# nouns that carry a sentence about shopping or a doctor's appointment. Anything
# in the fetch tier that is not named here is walked afterwards in alphabetical
# order, so nothing is left out — it just waits.
#
# Written out rather than derived from a corpus because a frequency list is a
# 40 MB dependency to order 2000 words, and because the tail of any corpus list
# ("said", "mr") is worth less here than a hand-picked "hospital".
PRIORITY_WORDS = (
    # The words almost every sentence contains.
    "i you me my your we he she it they them him her his us our their "
    "a an the this that these those and or but not no yes if so because "
    "is am are was were be been do does did have has had will would can "
    "could should may might must go going went come came get got give gave "
    "want need like know think see look make made take took say said tell "
    "told ask asked help work working play played eat ate drink drank "
    "to for with from in on at out up down over under about of by "
    "what who where when why how which "
    # Everyday life, in the order a beginner is taught it.
    "hello goodbye please thank sorry name nice meet fine good bad "
    "man woman boy girl child baby friend family mother father sister "
    "brother son daughter husband wife people person "
    "home house school class teacher student learn read write book paper "
    "pen study test question answer understand remember forget "
    "food water milk bread eat hungry thirsty breakfast lunch dinner "
    "shop store buy sell money pay cheap expensive market bag "
    "car bus train walk run drive road street city town country "
    "doctor hospital sick pain medicine nurse hurt help emergency "
    "happy sad angry tired sleep wake love hate afraid surprise laugh cry "
    "hot cold big small long short new old young fast slow easy hard "
    "day night morning afternoon evening today tomorrow yesterday week "
    "month year hour minute time early late now later before after "
    "one two three four five six seven eight nine ten many few more less "
    "red blue green yellow black white color "
    "phone computer internet email message call text picture video "
    "please wait stop start finish open close again more enough "
    "boy girl please sorry excuse welcome congratulations birthday "
    "work job office boss meeting busy free vacation weekend party "
    "bathroom kitchen bedroom door window table chair bed clean dirty "
    "weather rain sun snow wind cloud warm cool "
    "left right up down here there near far inside outside "
    "true false same different right wrong sure maybe never always "
    "sometimes usually often really very too also only just still"
).split()


def _load_seen():
    """
    word -> when it was last handed to the queue, minus anything now expired.

    Unreadable or reshaped reads as empty, which costs a redundant pass and
    breaks nothing. The opposite default — refusing to run because a cache file
    is malformed — would leave the vocabulary permanently unwarmed.
    """
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        raw = data.get("seen") or {}
    except Exception:
        return {}
    cutoff = time.time() - RECHECK_AFTER
    return {str(w): float(t) for w, t in raw.items()
            if isinstance(t, (int, float)) and float(t) > cutoff}


def _save_seen(seen):
    try:
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = STATE_FILE.with_name(f".{STATE_FILE.name}.{os.getpid()}.tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"at": time.time(), "seen": seen}, f, indent=1)
        video_fetcher.replace_over(tmp, STATE_FILE)
    except Exception as e:
        logger.debug(f"could not persist warm-start progress: {e}")


def order_words(words):
    """
    The fetch tier, commonest first, then everything else alphabetically.

    PRIORITY_WORDS is written by hand and repeats itself in places — 'please' and
    'eat' each appear twice, because the lists it is stitched from overlap. The
    dedupe is here rather than in the constant so the constant stays editable
    without anyone having to check it against itself.
    """
    pool = {str(w).strip().lower() for w in words if str(w or "").strip()}
    out = []
    placed = set()
    for w in PRIORITY_WORDS:
        if w in pool and w not in placed:
            out.append(w)
            placed.add(w)
    out.extend(sorted(pool - placed))
    return out


class WarmStart:
    """
    Feeds an AcquireQueue the whole fetch tier, slowly, in priority order.

    Takes the queue rather than importing one, and takes the word list rather
    than reading the vocabulary, so this file needs neither MediaPipe nor a WLASL
    index and can be driven by a check with a fake queue.

      queue     anything with .submit(words) -> int and .status() -> {"pending"}
      words     the fetch-tier vocabulary, in any order
      on_done   optional callback, once, when the list is exhausted
    """

    def __init__(self, queue, words, on_done=None, delay=INITIAL_DELAY,
                 low_water=LOW_WATER, poll=POLL_SECONDS):
        self._queue = queue
        self._words = order_words(words)
        self._on_done = on_done
        self._delay = delay
        self._low_water = max(1, int(low_water))
        self._poll = poll

        self._seen = _load_seen()
        self._cursor = 0
        self._submitted = 0
        self._dirty = False
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._thread = threading.Thread(target=self._run, name="warm-start",
                                        daemon=True)
        self._started = False

    # ── Public surface ───────────────────────────────────────────────────────

    def start(self):
        if not self._started and self._words:
            self._started = True
            self._thread.start()
        return self

    def stop(self):
        """Ask the thread to finish and flush progress. Safe to call twice."""
        self._stop.set()
        if self._dirty:
            with self._lock:
                _save_seen(self._seen)
                self._dirty = False

    def status(self):
        with self._lock:
            return {
                "running": self._started and self._thread.is_alive(),
                "total": len(self._words),
                "cursor": self._cursor,
                "submitted": self._submitted,
                "remembered": len(self._seen),
                "done": self._cursor >= len(self._words),
            }

    # ── Worker ───────────────────────────────────────────────────────────────

    def _pending(self):
        try:
            return int(self._queue.status().get("pending", 0))
        except Exception:
            # A queue that cannot report its depth gets the conservative answer:
            # assume it is full, so a broken status method throttles this to a
            # stop instead of flooding it.
            return self._low_water

    def _next_batch(self, room):
        """Up to `room` unseen words from the cursor, advancing it past them."""
        batch = []
        now = time.time()
        with self._lock:
            while self._cursor < len(self._words) and len(batch) < room:
                word = self._words[self._cursor]
                self._cursor += 1
                last = self._seen.get(word)
                if last is not None and (now - last) < RECHECK_AFTER:
                    continue
                self._seen[word] = now
                self._dirty = True
                batch.append(word)
        return batch

    def _run(self):
        # Nothing here is urgent, and the first seconds after startup belong to
        # whatever the user is about to type.
        if self._stop.wait(self._delay):
            return
        logger.info(f"warming {len(self._words)} fetch-tier words, "
                    f"{len(self._seen)} skipped from a previous run")
        last_flush = time.time()

        while not self._stop.is_set():
            room = self._low_water - self._pending()
            if room > 0:
                batch = self._next_batch(room)
                if not batch:
                    if self._cursor >= len(self._words):
                        break
                    continue
                accepted = self._queue.submit(batch)
                with self._lock:
                    self._submitted += accepted
            # Progress is flushed on a timer rather than per batch: the file is
            # only an optimisation, and a write every four seconds for two hours
            # is a lot of disk churn to save a few HTTP requests.
            if self._dirty and (time.time() - last_flush) > 30.0:
                with self._lock:
                    _save_seen(dict(self._seen))
                    self._dirty = False
                last_flush = time.time()
            if self._stop.wait(self._poll):
                break

        if self._dirty:
            with self._lock:
                _save_seen(dict(self._seen))
                self._dirty = False
        if self._cursor >= len(self._words):
            logger.info(f"warm start walked the whole fetch tier "
                        f"({self._submitted} words queued)")
            if self._on_done:
                try:
                    self._on_done()
                except Exception as e:
                    logger.debug(f"warm-start on_done failed: {e}")
