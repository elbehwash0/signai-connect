"""
How far api-server/renderable-words.json has drifted from what is on disk.

    python tools/check_vocab_drift.py            # summary + the drifted words
    python tools/check_vocab_drift.py --quiet    # summary only

renderable-words.json is a snapshot. Extract landmarks for a word after it was
written and the file goes on calling that word "fetch" — sorted below the working
words in the dictionary and badged as a download that will never happen. The
server now corrects this in memory at startup by asking the daemon, so this tool
answers the other question: does the *file* still need regenerating?

Why this reimplements the tier decision instead of calling
``SignAnimator.build_renderable_vocab``: importing SignAnimator pulls in
MediaPipe, which makes the check impossible to run anywhere the animator itself
cannot run, and slow where it can. The logic below is a deliberate mirror of
``build_renderable_vocab`` and has to be kept in step with it — the membership
line in the output is the canary. Membership comes from the same two places in
both (the WLASL index and the learned registry), so if this tool and the exported
file ever disagree about which *words exist*, rather than about their tier, this
mirror has fallen behind.

One part is imported rather than mirrored: whether a clip belongs to the word it
is filed under. ``clip_choice`` decides that for the animator, needs only numpy
and word_cache, and is the reason a word with nothing but a shared lesson video
is now ``fetch`` on both sides. Reimplementing that rule would be a second place
for it to be subtly wrong, and this file exists to catch exactly that kind of
divergence rather than to add to it.

Exits 1 when the file is stale, so it can gate a build.
"""

import json
import sys
import types
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# utils.helpers imports torch at module scope for helpers nothing here calls, one
# of them as a default argument value. Stubbed rather than made lazy so a checkout
# without torch can still run the check; inert where torch is installed.
try:
    import torch  # noqa: F401
except ImportError:
    _stub = types.ModuleType("torch")
    _stub.float32 = "float32"
    sys.modules["torch"] = _stub

from config.settings import PROCESSED_DIR, RAW_VIDEO_DIR      # noqa: E402
from arabic_to_sign import clip_choice, extract_log, source_registry, video_fetcher      # noqa: E402

EXPORT_PATH = ROOT.parent / "api-server" / "renderable-words.json"
VIDEO_EXTENSIONS = {".mp4", ".mkv", ".webm", ".avi", ".mov"}


def _youtube_id(url):
    if "youtube" in url or "youtu.be" in url:
        if "v=" in url:
            return url.split("v=")[-1].split("&")[0]
        if "youtu.be/" in url:
            return url.split("youtu.be/")[-1].split("?")[0]
    return ""


def _json_set(path, key):
    try:
        return set(json.loads(path.read_text(encoding="utf-8")).get(key, []))
    except Exception:
        return set()


def live_tiers():
    """{word: {"tier", "source"}} — the mirror of build_renderable_vocab."""
    tiers = {}

    def mark(word, tier, source):
        word = (word or "").strip().lower()
        if not word:
            return
        if word in tiers and tiers[word]["tier"] == "ready":
            return          # "ready" always wins over "fetch"
        tiers[word] = {"tier": tier, "source": source}

    for word in _json_set(PROCESSED_DIR / "fixed_words.json", "fixed"):
        if any((PROCESSED_DIR / "my_data" / str(word).strip().lower()).glob("*.npy")):
            mark(word, "ready", "fixed")
    for word in _json_set(PROCESSED_DIR / "sfixed_words.json", "sfixed"):
        if any((PROCESSED_DIR / "sfix_data" / str(word).strip().lower()).glob("*.npy")):
            mark(word, "ready", "sfix")

    shared = clip_choice.shared_names()
    for sub in ("landmarks", "my_data", "sfix_data"):
        d = PROCESSED_DIR / sub
        if not d.exists():
            continue
        for child in d.iterdir():
            if not child.is_dir():
                continue
            clips = [c for c in child.glob("*.npy")]
            if not clips:
                continue
            if sub == "landmarks" and not any(
                    clip_choice.is_exclusive(c.name, shared) for c in clips):
                mark(child.name, "fetch", "shared-clip")
                continue
            mark(child.name, "ready", sub)

    for word, entries in (source_registry.load_extra().get("words") or {}).items():
        dead_here = False
        for e in entries:
            p = e.get("path")
            if not (p and Path(p).exists()):
                continue
            if extract_log.is_dead(word, p, e.get("start", 1), e.get("end", -1)):
                dead_here = True
                continue
            mark(word, "ready", "acquired")
            break
        else:
            mark(word, "fetch", "dead-clip" if dead_here else
                 (entries[0].get("source") if entries else "acquired"))

    wlasl = RAW_VIDEO_DIR / "WLASL_v0.3.json"
    if wlasl.exists():
        local = {f.stem: f for f in RAW_VIDEO_DIR.iterdir()
                 if f.suffix.lower() in VIDEO_EXTENSIONS}
        for entry in json.loads(wlasl.read_text(encoding="utf-8")):
            gloss = (entry.get("gloss") or "").strip().lower()
            instances = []
            for inst in entry.get("instances", []):
                url = inst.get("url", "")
                path = local.get(str(inst.get("video_id", "")))
                if path is None:
                    yt = _youtube_id(url)
                    path = local.get(yt) if yt else None
                instances.append({
                    "path": path, "url": url,
                    "video_id": str(inst.get("video_id", "")),
                    "start": inst.get("frame_start", 1),
                    "end": inst.get("frame_end", -1),
                })
            # Rank first: the instance that would actually be tried is the one whose
            # tier and source label the word, not instance 0 (which is a dead
            # YouTube link for most glosses).
            ranked = video_fetcher.rank_instances(instances)
            if not ranked:
                continue
            chosen = ranked[0][0]
            path = chosen.get("path")
            if path and Path(path).exists():
                if extract_log.is_dead(gloss, path, chosen.get("start", 1),
                                       chosen.get("end", -1)):
                    # Here and useless. Not `ready`, for the same reason a shared
                    # lesson clip is not: `_already_have` reads this tier and a
                    # word marked ready is never looked for again.
                    mark(gloss, "fetch", "dead-clip")
                else:
                    mark(gloss, "ready", "local_video")
            else:
                mark(gloss, "fetch", video_fetcher.source_label(chosen.get("url") or ""))

    return tiers


def main():
    quiet = "--quiet" in sys.argv
    live = live_tiers()
    live_ready = sum(1 for v in live.values() if v["tier"] == "ready")

    if not EXPORT_PATH.exists():
        print(f"no export at {EXPORT_PATH}\non disk: {len(live)} words, "
              f"{live_ready} ready\nRun: python tools/export_renderable.py")
        return 1

    exported = json.loads(EXPORT_PATH.read_text(encoding="utf-8"))
    filed = {w["english"]: w for w in exported.get("words", [])}

    upgraded = sorted(w for w, v in live.items()
                      if w in filed and filed[w]["tier"] == "fetch" and v["tier"] == "ready")
    downgraded = sorted(w for w, v in live.items()
                        if w in filed and filed[w]["tier"] == "ready" and v["tier"] == "fetch")
    only_live = sorted(w for w in live if w not in filed)
    only_filed = sorted(w for w in filed if w not in live)

    print(f"exported {EXPORT_PATH.name} ({exported.get('generatedAt', '?')})")
    print(f"  file    total {len(filed):5d}   ready {exported.get('counts', {}).get('ready', '?')}")
    print(f"  on disk total {len(live):5d}   ready {live_ready}")
    print()
    print(f"  downloaded, still marked fetch   {len(upgraded)}")
    print(f"  marked ready, no longer on disk  {len(downgraded)}")
    print(f"  on disk, missing from the file   {len(only_live)}")
    print(f"  in the file, not on disk at all  {len(only_filed)}")

    if not quiet:
        for label, words in (("downloaded, still marked fetch", upgraded),
                             ("marked ready, no longer on disk", downgraded),
                             ("on disk, missing from the file", only_live),
                             ("in the file, not on disk at all", only_filed)):
            if not words:
                continue
            print(f"\n{label} ({len(words)}):")
            print("  " + ", ".join(words[:80]) + ("…" if len(words) > 80 else ""))
            if label == "downloaded, still marked fetch":
                by = Counter(live[w]["source"] for w in words)
                print(f"  where they came from: {dict(by)}")

    # Downloaded and useless, which is neither of the two states this report was
    # built to compare. A word here has had its clip fetched and the extractor got
    # nothing out of it, so it will never sign from what is on disk and the only
    # thing that can help is a different source. Printed because until extract_log
    # existed this was invisible: the word read as `ready` from the raw video, so
    # nothing looked for it again and every request re-ran the same extraction.
    dead = sorted(w for w, v in live.items() if v["source"] == "dead-clip")
    verdicts = extract_log.dead_words()
    print(f"\n  downloaded but unextractable     {len(dead)}")
    if dead and not quiet:
        print("  " + ", ".join(f"{w}({verdicts.get(w, 0)})" for w in dead[:60])
              + ("…" if len(dead) > 60 else ""))
        print(f"  {sum(verdicts.values())} failed extraction(s) recorded in total")

    stale = bool(upgraded or downgraded or only_live or only_filed)
    print("\n" + ("STALE — run: python tools/export_renderable.py"
                  if stale else "up to date"))
    return 1 if stale else 0


if __name__ == "__main__":
    sys.exit(main())
