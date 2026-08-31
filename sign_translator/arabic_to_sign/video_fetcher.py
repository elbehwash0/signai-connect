"""
On-demand clip acquisition for words with no local landmarks.

WLASL ships 21083 instance URLs across 2000 glosses, but the animator only ever
looked at ``instances[0]`` and only ever handed the URL to yt_dlp. Both choices
were wrong for this dataset:

  * ``instances[0]`` is a dead YouTube link for most words. 154 glosses share the
    single removed video id ``jPn0FQxkdBc``, so their first instance can never
    download — while further down the same list sits a plain .mp4 that fetches in
    under a second. Only 383 of 2000 words looked obtainable; in fact all of them
    are, 1612 of them from a direct file link.

  * yt_dlp's generic extractor spends 20 s failing on a direct .mp4 that a plain
    GET with a browser User-Agent serves as HTTP 206 in 0.28 s. yt_dlp is needed
    for exactly six glosses whose only live source is YouTube.

So: rank a word's instances by how likely they are to work, fetch direct files
over HTTP ourselves, and keep yt_dlp for the URLs that genuinely need it.

Two hazards this module exists to handle:

  * Status codes lie. aslsearch.com answers HTTP 200 with a 114-byte text/html
    stub for every missing clip, and aslpro serves a 404 page for its .swf
    links. Content is therefore validated by container magic bytes, never by
    status code or Content-Type.

  * Some hosts present certificate chains that this Python's trust store
    rejects. These are public sign-language clips with no credentials attached
    and the payload is verified by magic bytes either way, so a TLS failure
    falls back to an unverified retry — logged, and only for the retry, and only
    for the hosts in LIVE_HOSTS. That last restriction is about cost: the retry
    used to apply to every URL, which meant one bad certificate on an arbitrary
    template host bought two full timeouts on a word somebody was waiting for.
"""

import json
import os
import time
from pathlib import Path
from urllib.parse import urlparse

import requests
import urllib3

from config.settings import PROCESSED_DIR
from utils.helpers import setup_logger

logger = setup_logger("VideoFetcher")

# Hosts that answer, verified by fetching three real clips from each.
LIVE_HOSTS = (
    "media.spreadthesign.com",
    "elementalaslconcepts.weebly.com",
    "signstock.blob.core.windows.net",
    "media.asldeafined.com",
    "aslsignbank.haskins.yale.edu",
    "s3-us-west-1.amazonaws.com",
    "aslbricks.org",
)

# Hosts to skip without a request. Each was probed three times: signingsavvy
# answers 403 to browser and non-browser agents alike, handspeak 404s its whole
# /word tree, aslsearch returns a ~130-byte text/html stub under HTTP 200, and
# aslpro's .swf files are gone. Trying them costs a round trip per word and can
# only fail — together they account for 8490 of WLASL's 21083 instance URLs.
DEAD_HOSTS = (
    "signingsavvy.com",
    "handspeak.com",
    "aslsearch.com",
    "aslpro.com",
    "aslpro.cc",
)

YTDLP_HOSTS = ("youtube.com", "youtu.be")

VIDEO_SUFFIXES = (".mp4", ".mov", ".webm", ".m4v", ".mkv", ".avi", ".flv")

# Ranking: prefer a direct file we can GET ourselves over anything needing an
# extractor, then order by measured round-trip time. spreadthesign serves small
# clips in ~0.6 s; aslbricks serves multi-megabyte ones in 3-5 s, so it goes last
# among the live hosts even though it was the only one the old code knew about.
HOST_RANK = {
    "media.spreadthesign.com": 0,
    "elementalaslconcepts.weebly.com": 1,
    "signstock.blob.core.windows.net": 2,
    "media.asldeafined.com": 3,
    "aslsignbank.haskins.yale.edu": 4,
    "s3-us-west-1.amazonaws.com": 5,
    "aslbricks.org": 6,
}

# Short names for the UI's tier badge. Derived labels read badly here — two live
# hosts begin with "media." and would both come out as "media".
HOST_LABELS = {
    "media.spreadthesign.com": "spreadthesign",
    "elementalaslconcepts.weebly.com": "elementalasl",
    "signstock.blob.core.windows.net": "signstock",
    "media.asldeafined.com": "asldeafined",
    "aslsignbank.haskins.yale.edu": "aslsignbank",
    "s3-us-west-1.amazonaws.com": "s3",
    "aslbricks.org": "aslbricks",
}

BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

MIN_VIDEO_BYTES = 8 * 1024
FETCH_STATE = PROCESSED_DIR / "fetch_state.json"
# A word whose every URL failed is retried after this long, not never: hosts do
# come back, and a user who fixes their network should not be told "unavailable"
# forever by a cache entry.
NEGATIVE_TTL_SECONDS = 6 * 60 * 60

# Two numbers, not one. `requests` takes (connect, read) and the old single
# `timeout=20` applied to both, so a host that never completes a TCP handshake —
# the common failure for these small volunteer dictionaries — cost twenty seconds
# to establish nothing. A host that is up answers the handshake in well under a
# second from anywhere; a host that is going to serve a clip has sent its first
# bytes long before ten. Both were measured against the seven live hosts.
CONNECT_TIMEOUT = 4.0
READ_TIMEOUT = 10.0

# A probe asks whether a URL has a video behind it without downloading the
# video. Tighter than the real fetch on purpose: several of these run at once and
# the point of the whole exercise is to find out which host to spend the real
# timeouts on.
PROBE_TIMEOUT = (3.0, 4.0)
# Enough for the container sniff, which needs 12 bytes, with room for a server
# that ignores Range and starts streaming — the connection is dropped either way.
PROBE_BYTES = 2048


def _host(url):
    try:
        return (urlparse(url).hostname or "").lower().lstrip("www.")
    except Exception:
        return ""


def _matches(host, patterns):
    return any(host == p or host.endswith("." + p) or p in host for p in patterns)


def classify_url(url):
    """
    How (or whether) a URL can be fetched.

    Returns "direct" (plain GET), "ytdlp" (needs the extractor), or "dead"
    (a host known to serve nothing, or a URL that is not a video at all).
    """
    url = (url or "").strip()
    if not url.startswith(("http://", "https://")):
        return "dead"
    host = _host(url)
    if _matches(host, DEAD_HOSTS):
        return "dead"
    if _matches(host, YTDLP_HOSTS):
        return "ytdlp"
    path = urlparse(url).path.lower()
    if path.endswith(VIDEO_SUFFIXES):
        return "direct" if _matches(host, LIVE_HOSTS) else "unknown"
    return "dead"


def source_label(url):
    """Short host label for the tier badge shown in the UI."""
    host = _host(url)
    if _matches(host, YTDLP_HOSTS):
        return "youtube"
    for known, label in HOST_LABELS.items():
        if _matches(host, (known,)):
            return label
    return host or "remote"


def rank_instances(instances):
    """
    Order a gloss's WLASL instances by how likely each is to yield a clip.

    Local files first (nothing to download), then direct-file URLs on known-good
    hosts by measured reliability, then unknown hosts that at least end in a
    video extension, then the ones needing yt_dlp. Dead hosts are dropped.
    """
    scored = []
    for i, inst in enumerate(instances):
        path = inst.get("path")
        if path is not None and Path(path).exists():
            scored.append((0, 0, i, inst, "local"))
            continue
        url = inst.get("url") or ""
        kind = classify_url(url)
        if kind == "dead":
            continue
        if kind == "direct":
            scored.append((1, HOST_RANK.get(_host(url), 9), i, inst, "direct"))
        elif kind == "unknown":
            scored.append((2, 0, i, inst, "direct"))
        else:
            scored.append((3, 0, i, inst, "ytdlp"))
    scored.sort(key=lambda s: (s[0], s[1], s[2]))
    return [(inst, how) for _, _, _, inst, how in scored]


def replace_over(tmp, target, attempts=5):
    """
    Move `tmp` onto `target`, allowing for a reader that has `target` open.

    On Windows a plain open() does not grant FILE_SHARE_DELETE, so replacing a
    file while another thread reads it fails with ERROR_ACCESS_DENIED — nothing is
    wrong, the reader is simply mid-read. Both JSON files in this package are
    written by a background worker and read by other threads and, since
    tools/probe_sources.py exists, by other processes, so the two collide: it
    showed up as six `WinError 5` warnings inside a *passing* test_acquire.py run.
    A read of a few kilobytes takes microseconds, so a short retry turns a lost
    write into a slightly later one. The whole ladder is 150ms and it is never
    spent on a request thread. POSIX renames over open files and never sleeps
    here.

    Lives in this module because it is the lowest one in the package's import
    chain — source_registry imports it, not the other way round.
    """
    delay = 0.01
    for attempt in range(attempts):
        try:
            os.replace(tmp, target)
            return
        except OSError:
            if attempt == attempts - 1:
                raise
            time.sleep(delay)
            delay *= 2


def looks_like_video(head):
    """
    Container sniff. The point is to reject the HTML stubs and error pages that
    arrive under HTTP 200, so this asks what the bytes are rather than what the
    server claimed.
    """
    if not head or len(head) < 12:
        return False
    if head[:1] in (b"<", b"{") or head[:5] == b"%PDF-":
        return False
    if head[4:8] in (b"ftyp", b"moov", b"mdat", b"free", b"skip", b"wide", b"pnot"):
        return True          # ISO base media: mp4, mov, m4v
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return True          # Matroska / WebM
    if head[:4] == b"RIFF" and head[8:12] == b"AVI ":
        return True
    if head[:3] == b"FLV":
        return True
    if head[:4] == b"\x00\x00\x01\xba":
        return True          # MPEG program stream
    return False


def _get(url, verify, timeout, extra_headers=None):
    headers = {"User-Agent": BROWSER_UA, "Accept": "*/*"}
    if extra_headers:
        headers.update(extra_headers)
    return requests.get(
        url,
        headers=headers,
        stream=True,
        timeout=timeout,
        verify=verify,
        allow_redirects=True,
    )


def probe_direct(url, timeout=PROBE_TIMEOUT):
    """
    Ask whether this URL has a video behind it. Returns True, False, or None.

    True means the first bytes are a video container. False means they are not, or
    the host said no. None means the question was not answered in time — which is
    not the same answer, because a slow host that does have the clip should not be
    written off on the strength of a three-second probe.

    Why this exists: the candidate list for a word is several URLs on different
    hosts, and walking it serially means the second host is not asked until the
    first has spent its whole timeout. A probe is one Range request that either
    comes back with `ftyp` or does not, so a handful of them can be in flight at
    once and the real download is spent only on a URL already known to be good.
    The verdict comes from looks_like_video, the same sniff download_direct uses,
    so a probe and a fetch can never disagree about what a host is serving.
    """
    try:
        with _get(url, True, timeout,
                  {"Range": f"bytes=0-{PROBE_BYTES - 1}"}) as r:
            if r.status_code >= 400:
                return False
            for chunk in r.iter_content(PROBE_BYTES):
                if chunk:
                    return looks_like_video(chunk[:16])
            return False        # 200 with an empty body
    except requests.exceptions.SSLError:
        # Answerable, just not over a chain we trust. download_direct retries
        # these unverified for the live hosts, so refusing here would hide a
        # source the fetch can actually use.
        return None
    except Exception:
        return None


def download_direct(url, dest, timeout=None, max_seconds=None):
    """
    Fetch a direct video URL to `dest`. Returns the path, or None.

    Writes to a .part file and only renames once the content has been sniffed,
    so a rejected download can never be mistaken for a cached clip later.

    `max_seconds` bounds the whole transfer, which the socket timeouts do not: they
    are per-read, so a host trickling a 200 MB lesson compilation sixty kilobytes at
    a time can hold the thread for minutes without any single read being slow. It
    also clamps those timeouts and covers both attempts, because a host that stalls
    before sending anything spends the bound without reaching the streaming check.
    A caller with somebody waiting on it passes what it has left; the offline tools
    pass nothing and stream for as long as it takes.
    """
    if timeout is None:
        timeout = (CONNECT_TIMEOUT, READ_TIMEOUT)
    part = dest.with_suffix(dest.suffix + ".part")
    dest.parent.mkdir(parents=True, exist_ok=True)
    # One deadline for the whole call, not one per attempt. Set inside the loop it
    # gave the unverified retry a fresh full allowance, so a 12 s bound bought
    # 28.5 s — and the socket timeouts alone can spend that without a single chunk
    # arriving, which is the case the streaming check below cannot see.
    deadline = None if max_seconds is None else time.time() + max_seconds
    # One attempt for an arbitrary host, two for a host we have verified serves
    # real clips. See the module docstring: the second attempt is worth a second
    # timeout only where there is known to be a clip on the other end.
    attempts = (True, False) if _matches(_host(url), LIVE_HOSTS) else (True,)
    for verify in attempts:
        try:
            if not verify:
                urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
            if deadline is not None:
                left = deadline - time.time()
                if left <= 0.5:
                    logger.debug(f"no time left to try {url}")
                    return None
                # Clamped so a host that never completes a handshake cannot spend
                # more than the caller allowed. Both halves: a stalled read is as
                # expensive as a stalled connect and neither reaches iter_content.
                timeout = (min(timeout[0], left), min(timeout[1], left))
            with _get(url, verify, timeout) as r:
                if r.status_code >= 400:
                    logger.debug(f"HTTP {r.status_code} for {url}")
                    return None
                head = b""
                written = 0
                rejected = False
                overran = False
                with open(part, "wb") as f:
                    for chunk in r.iter_content(64 * 1024):
                        if not chunk:
                            continue
                        if deadline is not None and time.time() >= deadline:
                            overran = True
                            break
                        if len(head) < 16:
                            head += chunk[:16]
                            # Bail on the first chunk rather than downloading a
                            # whole HTML error page to disk before sniffing it.
                            if len(head) >= 16 and not looks_like_video(head):
                                rejected = True
                                break
                        f.write(chunk)
                        written += len(chunk)
            if overran:
                part.unlink(missing_ok=True)
                logger.debug(f"gave up on {url} after {written}B — out of time")
                return None
            if rejected or written < MIN_VIDEO_BYTES or not looks_like_video(head):
                part.unlink(missing_ok=True)
                logger.debug(f"rejected {written}B from {url}")
                return None
            part.replace(dest)
            return dest
        except requests.exceptions.SSLError as e:
            part.unlink(missing_ok=True)
            if verify and len(attempts) > 1:
                logger.info(f"TLS chain rejected for {_host(url)}; retrying unverified")
                continue
            logger.debug(f"SSL failure for {url}: {e}")
            return None
        except Exception as e:
            part.unlink(missing_ok=True)
            logger.debug(f"fetch failed for {url}: {type(e).__name__}: {e}")
            return None
    return None


class _SilentYdlLogger:
    """
    yt_dlp writes its progress bar and errors to stdout even under quiet=True.
    The animator runs as a daemon whose stdout is a newline-delimited JSON
    protocol, so a stray "[download] 3.9% of 25.78KiB" corrupts the response the
    server is parsing. Everything is routed to our own logger instead.
    """
    def debug(self, msg):
        pass

    def info(self, msg):
        pass

    def warning(self, msg):
        logger.debug(f"yt_dlp: {msg}")

    def error(self, msg):
        logger.debug(f"yt_dlp: {msg}")


class _Overran(Exception):
    """Raised out of a progress hook to abort a transfer that is out of time."""


def download_ytdlp(url, dest, timeout=60, max_seconds=None):
    """
    Fetch via yt_dlp. Only worth calling for real YouTube URLs.

    `max_seconds` bounds the whole transfer, the same guarantee download_direct
    gives. yt_dlp has no wall clock of its own — `socket_timeout` is per socket
    operation, so a YouTube fragment stream that never stalls can run for minutes
    inside a word whose budget was thirty seconds. The bound is enforced from a
    progress hook, which is the only place yt_dlp hands control back mid-download.
    """
    try:
        import yt_dlp
    except ImportError:
        logger.warning("yt_dlp not installed — cannot fetch YouTube sources")
        return None
    dest.parent.mkdir(parents=True, exist_ok=True)
    deadline = None if max_seconds is None else time.time() + max_seconds
    # The hook below only fires once bytes are moving, and yt_dlp does a round of
    # metadata and format resolution first. With socket_timeout left at 60 that
    # prelude alone outran a 12 s bound by 16 s, on a word that then failed anyway.
    if max_seconds is not None:
        timeout = min(timeout, max(2.0, max_seconds / 2))

    def _guard(status):
        if deadline is not None and time.time() >= deadline:
            raise _Overran(url)

    opts = {
        "format": "worstvideo[ext=mp4]/worstvideo/worst",
        "outtmpl": str(dest),
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "noprogress": True,
        "nocheckcertificate": True,
        "socket_timeout": timeout,
        "retries": 1,
        "logger": _SilentYdlLogger(),
        "progress_hooks": [_guard],
        "http_headers": {"User-Agent": BROWSER_UA},
    }
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([url])
    except _Overran:
        logger.debug(f"gave up on {url} — out of time")
        for leftover in dest.parent.glob(dest.stem + ".*part"):
            leftover.unlink(missing_ok=True)
        return None
    except Exception as e:
        logger.debug(f"yt_dlp failed for {url}: {type(e).__name__}: {e}")
        return None
    if dest.exists() and dest.stat().st_size >= MIN_VIDEO_BYTES:
        return dest
    # yt_dlp may have chosen a different extension than outtmpl asked for.
    for sibling in dest.parent.glob(dest.stem + ".*"):
        if sibling.suffix.lower() in VIDEO_SUFFIXES and \
                sibling.stat().st_size >= MIN_VIDEO_BYTES:
            return sibling
    return None


def fetch(url, dest, how="direct", max_seconds=None):
    """
    Fetch one instance URL to `dest`. Returns the path on disk, or None.

    `max_seconds` bounds the transfer for a caller with somebody waiting — see
    download_direct and download_ytdlp. Both paths honour it; neither socket
    timeout does, because socket timeouts are per-read.
    """
    if dest.exists() and dest.stat().st_size >= MIN_VIDEO_BYTES:
        return dest
    if how == "direct":
        return download_direct(url, dest, max_seconds=max_seconds)
    return download_ytdlp(url, dest, max_seconds=max_seconds)


# ── Fetch bookkeeping ────────────────────────────────────────────────────────
# Which URL worked for a word, and which words have exhausted every URL. Without
# the negative half, a word with 30 dead instances re-probes all 30 on every
# click, and the request queue is serial — one such word stalls the whole app.

def load_state():
    try:
        with open(FETCH_STATE, "r", encoding="utf-8") as f:
            state = json.load(f)
    except Exception:
        state = {}
    state.setdefault("ok", {})
    state.setdefault("failed", {})
    return state


def save_state(state):
    try:
        FETCH_STATE.parent.mkdir(parents=True, exist_ok=True)
        # The pid is in the name because probe_sources.py can be fetching in
        # another process while the daemon's worker writes here; a shared temp
        # name would let one process move the other's half-written file into
        # place.
        tmp = FETCH_STATE.with_suffix(f".json.{os.getpid()}.tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f, indent=1, ensure_ascii=False)
        replace_over(tmp, FETCH_STATE)
    except Exception as e:
        logger.debug(f"could not persist fetch state: {e}")
        try:
            os.unlink(tmp)
        except (OSError, NameError, UnboundLocalError):
            pass


def recently_failed(state, word, now=None):
    entry = state["failed"].get(word)
    if not entry:
        return False
    now = time.time() if now is None else now
    return (now - entry.get("at", 0)) < NEGATIVE_TTL_SECONDS


def record_success(state, word, url, video_id):
    state["ok"][word] = {"url": url, "video_id": video_id, "at": time.time()}
    state["failed"].pop(word, None)
    save_state(state)


def record_failure(state, word, tried, reason):
    state["failed"][word] = {"at": time.time(), "tried": tried, "reason": reason}
    save_state(state)
