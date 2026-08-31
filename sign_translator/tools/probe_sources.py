"""
Does a word have a source that actually works?

    python tools/probe_sources.py                       what the sentence needs
    python tools/probe_sources.py --fetch               and whether it downloads
    python tools/probe_sources.py want me come --fetch  named words
    python tools/probe_sources.py --sample 25 --fetch   25 random fetch-tier words

"the multi source doesn't seem to be working" is a claim about the network, and
nothing in the test suite can answer it: every check there stubs the network out
on purpose, so all six suites pass on a machine with no route to the internet.
This is the other half — it runs the real ranking against the real hosts and says,
per word, which URL was tried, what came back, and how long it took.

Reading the output. Every word ends in one of five states:

  ready       landmarks are already on disk; a request signs it instantly and
              nothing here applies
  on disk     the video file is in data/raw/videos but has never been extracted.
              This is the user-visible "downloaded but still treated as
              undownloaded" — no network is needed, only a request
  ok          a URL served a real video, so the word is one extraction away
  no source   every candidate was refused, and the reason for each is printed
  no gloss    the word is not in WLASL at all, so only the template hosts and a
              YouTube search could ever find it

A refusal is worth reading rather than counting. Hosts answer HTTP 200 with an
HTML stub for clips they do not have, so a rejection is usually "the bytes were
not a video", not "the request failed" — which is exactly the case that used to
be cached as a working source and produce an empty animation later.

Nothing here imports MediaPipe or extracts landmarks, so it runs in seconds and
cannot touch the landmark cache. With --fetch it does write: video files land in
data/raw/videos where the animator looks for them, and a URL that worked is
recorded in extra_sources.json so the daemon picks it up. That is the point — a
probe that proved a word works and then forgot it would be wasted bandwidth.
Pass --no-record to leave the registry alone.
"""

import argparse
import json
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from config.settings import PROCESSED_DIR, RAW_VIDEO_DIR       # noqa: E402
from arabic_to_sign import source_registry, video_fetcher       # noqa: E402

# The words in the sentence the user reported as broken. Kept as the default so
# running this with no arguments reproduces that report rather than a synthetic
# case: "hi i am going for shoping wanna come with me?" came back saying 'wanna'
# and 'me' were not in the dataset.
DEFAULT_WORDS = ("hi", "i", "go", "shop", "shopping", "want", "come", "with", "me")

VIDEO_EXTS = (".mp4", ".mov", ".webm", ".m4v", ".mkv", ".avi", ".flv")



def load_wlasl():
    """
    gloss -> instances, shaped exactly as SignAnimator._build_video_mapping does.

    Reproduced here rather than imported because importing the animator pulls in
    MediaPipe, OpenCV and a 2000-word vocabulary build — seconds of startup and a
    hard dependency, to read one JSON file. The shape has to match, though: the
    dicts go straight into source_registry.candidates_for, which ranks them, and a
    probe that ranked differently from the daemon would be measuring itself.
    """
    wlasl = RAW_VIDEO_DIR / "WLASL_v0.3.json"
    if not wlasl.exists():
        print(f"WLASL index not found at {wlasl}")
        return {}

    files = {}
    if RAW_VIDEO_DIR.is_dir():
        for f in RAW_VIDEO_DIR.iterdir():
            if f.suffix.lower() in VIDEO_EXTS:
                files[f.stem] = f

    def youtube_id(url):
        if "youtube" in url or "youtu.be" in url:
            if "v=" in url:
                return url.split("v=")[-1].split("&")[0]
            if "youtu.be/" in url:
                return url.split("youtu.be/")[-1].split("?")[0]
        return ""

    with open(wlasl, "r", encoding="utf-8") as f:
        data = json.load(f)

    out = {}
    for entry in data:
        gloss = (entry.get("gloss") or "").strip().lower()
        bucket = out.setdefault(gloss, [])
        for inst in entry.get("instances", []):
            video_id = str(inst.get("video_id", ""))
            url = inst.get("url", "")
            matched = files.get(video_id)
            if matched is None:
                yt = youtube_id(url)
                if yt:
                    matched = files.get(yt)
            bucket.append({
                "path": matched,
                "url": url,
                "video_id": video_id,
                "start": inst.get("frame_start", 1),
                "end": inst.get("frame_end", -1),
            })
    return out

def landmarks_ready(word):
    """
    Whether a request could sign `word` this second, with no network at all.

    The same three directories _load_raw_landmarks reads, in its order. A word
    that answers here is outside what this tool is for: no ranking runs for it and
    no host is contacted, which is worth printing rather than hiding, because
    "ready" is the state every other word is trying to reach.
    """
    for source in ("sfix_data", "my_data", "landmarks"):
        d = PROCESSED_DIR / source / word
        try:
            if any(f.suffix == ".npy" for f in d.iterdir()):
                return source
        except OSError:
            continue
    return None


def local_file(inst):
    p = inst.get("path")
    if not p:
        return None
    p = Path(p)
    return p if p.exists() else None


def probe_word(word, wlasl, fetch=False, record=True, attempts=6):
    """
    Print every candidate for one word and, with `fetch`, try them in order.

    Stops at the first URL that yields a real video, exactly as the acquirer
    does — the goal is "can this word be obtained", not "how many of its hosts
    are up". Returns the state string used in the summary.
    """
    ready = landmarks_ready(word)
    instances = wlasl.get(word, [])
    ranked = source_registry.candidates_for(word, instances)

    head = f"{word:<14}"
    if ready:
        print(f"{head} ready        landmarks in {ready}/, no fetch needed")
        return "ready"
    if not instances and word not in wlasl:
        note = f"not in WLASL — {len(ranked)} template guesses only"
    else:
        note = f"{len(instances)} WLASL instances, {len(ranked)} candidates"
    print(f"{head} {'fetch':<12} {note}")

    if not ranked:
        print("               nothing to try")
        return "no gloss" if word not in wlasl else "no source"

    # A video already in data/raw/videos needs no network — the word is one
    # extraction away. Printed as its own state because it is the user-visible
    # complaint "some words are downloaded but still treated as undownloaded":
    # the file is there, the landmarks are not, and only a request (or the
    # dataset builder) turns one into the other.
    for inst, how in ranked:
        have = local_file(inst)
        if have:
            print(f"               on disk      {have.name} "
                  f"(frames {inst.get('start')}..{inst.get('end')})")
            return "on disk"

    shown = 0
    tried = 0
    for inst, how in ranked:
        url = inst.get("url") or ""
        label = video_fetcher.source_label(url) or "?"
        guess = " guess" if inst.get("guess") else ""

        if not fetch:
            if shown < 8:
                print(f"               {how:<7} {label:<16}{guess:<6} {url[:74]}")
                shown += 1
            continue

        if how != "direct":
            print(f"               skip    {label:<16}{guess:<6} "
                  f"{how} — needs yt-dlp, left to the background worker")
            continue
        if tried >= attempts:
            print(f"               stop    after {attempts} attempts, "
                  f"{len(ranked) - tried} candidates unexamined")
            break

        tried += 1
        dest = RAW_VIDEO_DIR / f"{inst.get('video_id') or 'unknown'}.mp4"
        t0 = time.time()
        got = video_fetcher.fetch(url, dest, how)
        ms = int((time.time() - t0) * 1000)

        if got:
            size = Path(got).stat().st_size
            print(f"               OK      {label:<16}{guess:<6} "
                  f"{size // 1024}KB in {ms}ms  {url[:52]}")
            if record:
                source_registry.add_source(word, url, path=got,
                                           source=inst.get("source") or "probe",
                                           start=inst.get("start", 1),
                                           end=inst.get("end", -1))
            return "ok"
        # Not "the request failed". A host that does not have the clip answers
        # 200 with an HTML stub, which download_direct rejects on the first
        # chunk — the distinction is the whole reason this prints per candidate.
        print(f"               refused {label:<16}{guess:<6} "
              f"{ms}ms  {url[:52]}")

    if not fetch:
        left = len(ranked) - shown
        if left > 0:
            print(f"               … {left} more candidates")
        return "untested"
    return "no gloss" if word not in wlasl else "no source"

RENDERABLE = ROOT.parent / "api-server" / "renderable-words.json"


def fetch_tier_words():
    """The words export_renderable.py marked as needing a download."""
    try:
        with open(RENDERABLE, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception as e:
        print(f"could not read {RENDERABLE.name}: {e}")
        return []
    return [w.get("english") for w in data.get("words", [])
            if w.get("tier") == "fetch" and w.get("english")]


def main():
    ap = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    ap.add_argument("words", nargs="*", help="words to probe (default: the "
                                            "sentence the user reported)")
    ap.add_argument("--fetch", action="store_true",
                    help="actually download; writes to data/raw/videos")
    ap.add_argument("--no-record", action="store_true",
                    help="do not write a working URL to extra_sources.json")
    ap.add_argument("--sample", type=int, default=0,
                    help="probe N random fetch-tier words instead")
    ap.add_argument("--attempts", type=int, default=6,
                    help="direct URLs to try per word (default 6, as the "
                         "acquirer uses)")
    ap.add_argument("--seed", type=int, default=None, help="fix --sample")
    args = ap.parse_args()

    words = [w.strip().lower() for w in args.words if w.strip()]
    if args.sample:
        pool = fetch_tier_words()
        if not pool:
            return 1
        if args.seed is not None:
            random.seed(args.seed)
        words = random.sample(pool, min(args.sample, len(pool)))
    if not words:
        words = list(DEFAULT_WORDS)

    print(f"\nWLASL index: {RAW_VIDEO_DIR / 'WLASL_v0.3.json'}")
    wlasl = load_wlasl()
    print(f"{len(wlasl)} glosses indexed, {len(words)} words to probe")
    print("network: " + ("ON — this downloads" if args.fetch
                         else "off — pass --fetch to actually try the hosts"))
    if args.fetch:
        print(f"videos -> {RAW_VIDEO_DIR}")
        print("registry: " + ("not written (--no-record)" if args.no_record
                              else str(source_registry.EXTRA_SOURCES)))
    print()

    states = {}
    t0 = time.time()
    for word in words:
        states[word] = probe_word(word, wlasl, fetch=args.fetch,
                                  record=not args.no_record,
                                  attempts=args.attempts)

    print(f"\n{'-' * 68}")
    order = ("ready", "on disk", "ok", "untested", "no source", "no gloss")
    counts = {k: 0 for k in order}
    for state in states.values():
        counts[state] = counts.get(state, 0) + 1
    print("  ".join(f"{k}: {v}" for k, v in counts.items() if v))
    print(f"{len(words)} words in {time.time() - t0:.1f}s")

    stuck = [w for w, s in states.items() if s in ("no source", "no gloss")]
    if stuck:
        print("\nno source found for: " + " ".join(stuck))
        print("A word with no gloss can still be reached by the YouTube search "
              "in acquire_queue.py, which this tool does not run.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
