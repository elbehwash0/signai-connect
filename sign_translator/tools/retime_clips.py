"""
Re-extract the clips that were timed against the whole video instead of the sign.

    python tools/retime_clips.py                   # report only, changes nothing
    python tools/retime_clips.py --apply
    python tools/retime_clips.py --apply --words how,happy,please
    python tools/retime_clips.py --apply --fetch   # re-download missing sources

WLASL serves several glosses from one long lesson video, distinguished only by
frame_start/frame_end. data/preprocessing/dataset_builder.py calls
process_video(video_path) with no bounds, so the extractor walked the whole file
and normalize_sequence subsampled it to 30 frames. For a 2400-frame lesson video
that is 30 frames spread across every sign in it: "how" is stored as a thin
sample of the entire lesson rather than as the sign "how".

The live fetch path in sign_animator_v2._extract_clip already passes the bounds,
and already names its cache file {video_id}_{start}_{end}.npy. This tool applies
those same bounds to the files the old builder left behind, using the same frame
convention — 1-based, both ends inclusive, -1 meaning "to the end" — so a retimed
clip is what the live path would have produced.

Three deliberate differences from the live path:

  * True length, not 30 frames. normalize_sequence exists to feed a fixed-shape
    model; the animator's landmark loader only requires (T, 225) with T >= 2. The
    median span here is 53 frames, so keeping true length hands the playback
    interpolator most of a second of real samples instead of 30 of them.
  * mode="quality", frame_skip=0. The live extractor runs "fast" with
    frame_skip=2, which repeats each landmark vector three times — stair-stepped
    motion baked in at extraction time. This runs offline and once, so it pays
    for genuine per-frame samples.
  * One decode pass per source video. Five glosses on one 8000-frame lesson video
    would otherwise mean five sequential walks from frame 1. Here the file is
    walked once, with cv2.grab() for the frames nobody wants and retrieve() plus
    MediaPipe only inside the spans.

Each span is preceded by a short warm-up run of frames that are extracted and
then thrown away. MediaPipe Holistic tracks rather than detects from scratch, and
jumping from frame 527 to frame 1297 leaves it with a 700-frame-stale prior; the
warm-up is what lets it re-lock before the frames that get kept.

A retimed clip replaces the old one only if it has usable hands, judged by the
same is_usable_clip gate the live fetch path uses. The old file is deliberately
not trusted as a quality baseline: the wrong-clip files score near-perfect
precisely because a whole lesson video has hands in nearly every frame. The span
being right is what decides, not the score.

The old file is retired by renaming it to .npy.bak rather than deleted, which is
reversible and still enough — _check_cached_landmarks globs *.npy, so a .bak is
out of the running. Pass --delete-old to remove it instead.

Needs MediaPipe, so it runs where the animator runs. Planning does not:
build_plan and everything above it import nothing heavier than json, which is
what tools/test_retime.py exercises.
"""

import argparse
import json
import sys
import types
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# utils.helpers imports torch at module scope, one of them as a default argument
# value, for helpers nothing here calls. Same shim as tools/check_vocab_drift.py.
try:
    import torch  # noqa: F401
except ImportError:
    _stub = types.ModuleType("torch")
    _stub.float32 = "float32"
    sys.modules["torch"] = _stub

from config.settings import PROCESSED_DIR, RAW_VIDEO_DIR, FEATURE_DIM  # noqa: E402

VIDEO_EXTENSIONS = {".mp4", ".mkv", ".webm", ".avi", ".mov"}
LANDMARK_DIR = PROCESSED_DIR / "landmarks"

# Frames extracted before a span purely to let MediaPipe's tracker re-lock. Half a
# second at 24fps; long enough to find a person, short enough that a span starting
# at frame 24 still gets most of it.
WARMUP_FRAMES = 12

# is_usable_clip's default, restated rather than imported: importing the animator
# to read one number would pull MediaPipe into the planning half too. If that
# default moves, this has to move with it.
MIN_HAND_COVERAGE = 0.2

# ── Planning: pure, and importable without cv2 or MediaPipe ──────────────────


def youtube_id(url):
    """The 11-character id, matching SignAnimator._extract_youtube_id exactly."""
    if "youtube" in url or "youtu.be" in url:
        if "v=" in url:
            return url.split("v=")[-1].split("&")[0]
        if "youtu.be/" in url:
            return url.split("youtu.be/")[-1].split("?")[0]
    return ""


def parse_stem(stem):
    """
    Split a landmark filename into (video_id, start, end).

    Two naming eras live in the same directory. dataset_builder wrote the bare
    video id; _extract_clip writes {id}_{start}_{end}. Returning the bounds it
    finds is what lets an already-correctly-named file be recognised as such
    instead of retimed onto a second copy of itself.
    """
    parts = stem.rsplit("_", 2)
    if len(parts) == 3:
        try:
            return parts[0], int(parts[1]), int(parts[2])
        except ValueError:
            pass
    return stem, None, None


def span_of(instance):
    """
    (start, end) for a WLASL instance, or None when it spans the whole video.

    "The whole video" is start <= 1 with end -1, and it is not a defect — most
    WLASL entries are single-sign clips where the untrimmed file *is* the sign.
    Those are the 311 stored clips this tool leaves alone.
    """
    start = instance.get("frame_start", 1)
    end = instance.get("frame_end", -1)
    start = 1 if start in (None, 0) else int(start)
    end = -1 if end in (None, 0) else int(end)
    if start <= 1 and end == -1:
        return None
    return start, end


def merge_ranges(ranges):
    """
    Collapse overlapping (start, end) pairs, end -1 meaning "to the end".

    Two spans 40 frames apart become one read range once the warm-up is added,
    and decoding that overlap twice would mean running MediaPipe twice on the same
    frames — with different tracker state each time, so not even the same answer.
    """
    if not ranges:
        return []
    ordered = sorted(ranges, key=lambda r: (r[0], -1 if r[1] == -1 else r[1]))
    merged = [list(ordered[0])]
    for start, end in ordered[1:]:
        last = merged[-1]
        if last[1] == -1:
            break                       # already open-ended; nothing extends it
        if start <= last[1] + 1:
            last[1] = -1 if end == -1 else max(last[1], end)
        else:
            merged.append([start, end])
    return [tuple(m) for m in merged]

def build_plan(wlasl_entries, stored, local_stems):
    """
    Work out which stored clips are mis-timed, and against which source video.

      wlasl_entries — the parsed WLASL_v0.3.json list
      stored        — [(word, npy_stem)] found under data/processed/landmarks
      local_stems   — {stem} of the video files present in RAW_VIDEO_DIR

    Returns (repairs, unmatched, whole_video). A repair is a dict; `source` is the
    stem the video would be found under, and `have_source` says whether it is.

    Instances are indexed under both the numeric video_id and the YouTube id,
    because the two eras of collector named their output differently: the WLASL
    id for the files it downloaded by number, the YouTube id for the ones it
    pulled from a link. Indexing only one way is what made 59 of these clips look
    like they had no WLASL instance at all.
    """
    index = defaultdict(dict)
    for entry in wlasl_entries:
        gloss = (entry.get("gloss") or "").strip().lower()
        for inst in entry.get("instances", []):
            url = inst.get("url", "") or ""
            record = {
                "video_id": str(inst.get("video_id", "")),
                "url": url,
                "span": span_of(inst),
            }
            if record["video_id"]:
                index[gloss][record["video_id"]] = record
            yt = youtube_id(url)
            if yt:
                index[gloss][yt] = record

    repairs, unmatched, whole_video = [], [], []
    for word, stem in stored:
        base, named_start, named_end = parse_stem(stem)
        record = index.get(word, {}).get(stem) or index.get(word, {}).get(base)
        if record is None:
            unmatched.append((word, stem))
            continue
        if record["span"] is None:
            whole_video.append((word, stem))
            continue
        start, end = record["span"]
        # Key on the id that names one physical file. A YouTube lesson video
        # carries several glosses under several WLASL numbers, so keying on the
        # number would decode — and with --fetch download — the same file once per
        # gloss. The YouTube id goes first for that reason; for the direct-file
        # hosts there is no YouTube id and each gloss really is its own file.
        yt = youtube_id(record["url"])
        candidates = [c for c in (yt, record["video_id"], base) if c]
        source = next((c for c in candidates if c in local_stems), None)
        repairs.append({
            "word": word,
            "stem": stem,
            "video_id": record["video_id"] or base,
            "url": record["url"],
            "start": start,
            "end": end,
            "source": source or candidates[0],
            "have_source": source is not None,
            "already_named": (named_start, named_end) == (start, end),
        })
    return repairs, unmatched, whole_video

# ── Reading the disk ─────────────────────────────────────────────────────────


def read_stored():
    """[(word, npy_stem)] for every extracted clip, sorted."""
    if not LANDMARK_DIR.exists():
        return []
    out = []
    for word_dir in sorted(LANDMARK_DIR.iterdir()):
        if not word_dir.is_dir():
            continue
        for npy in sorted(word_dir.glob("*.npy")):
            out.append((word_dir.name, npy.stem))
    return out


def local_videos():
    """{stem: path} for the raw videos on disk."""
    if not RAW_VIDEO_DIR.exists():
        return {}
    return {f.stem: f for f in RAW_VIDEO_DIR.iterdir()
            if f.suffix.lower() in VIDEO_EXTENSIONS}


# ── Applying: needs cv2, and MediaPipe by way of PoseExtractor ───────────────


def hand_coverage(arr):
    """Share of frames with either hand tracked — the is_usable_clip measure."""
    import numpy as np
    arr = np.asarray(arr)
    if arr.ndim != 2 or arr.shape[1] != FEATURE_DIM or len(arr) < 1:
        return 0.0
    return float(np.mean(np.any(arr[:, 99:] != 0, axis=1)))


def extract_spans(video_path, spans, extractor, warmup=WARMUP_FRAMES):
    """
    One walk through `video_path`, returning {key: (T, 225) array} for each span.

      spans — [(key, start, end)], 1-based, both ends inclusive, -1 for EOF.

    Frames outside every read range are consumed with grab(), which advances the
    decoder without paying for the conversion into a numpy array. Frames inside a
    range go through retrieve() and MediaPipe; only those inside a span proper are
    kept, the rest being warm-up.
    """
    import cv2
    import numpy as np

    read_ranges = merge_ranges([(max(1, start - warmup), end)
                                for _key, start, end in spans])
    open_ended = any(end == -1 for _s, end in read_ranges)
    last_wanted = max((end for _s, end in read_ranges), default=0)

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None

    def wanted(n):
        return any(s <= n and (e == -1 or n <= e) for s, e in read_ranges)

    by_frame = {}
    frame_no = 0
    try:
        while True:
            if not open_ended and frame_no >= last_wanted:
                break
            if not cap.grab():
                break
            frame_no += 1
            if not wanted(frame_no):
                continue
            ok, frame = cap.retrieve()
            if not ok:
                continue
            vec = extractor.extract_frame_landmarks(frame)
            # Warm-up frames are extracted for the tracker's benefit and dropped.
            if any(s <= frame_no and (e == -1 or frame_no <= e)
                   for _k, s, e in spans):
                by_frame[frame_no] = vec.copy()
    finally:
        cap.release()

    out = {}
    for key, start, end in spans:
        stop = frame_no if end == -1 else end
        seq = [by_frame[n] for n in range(start, stop + 1) if n in by_frame]
        out[key] = np.array(seq) if seq else None
    return out

def fetch_missing(repairs):
    """
    Download the source videos the plan needs and does not have. Opt-in.

    Keyed on `source`, not on video_id: five glosses cut from one YouTube lesson
    have five WLASL numbers and one video, and downloading it five times would be
    five times the wait for the same bytes.
    """
    from arabic_to_sign import video_fetcher

    wanted = {}
    for r in repairs:
        if not r["have_source"] and r["url"]:
            wanted.setdefault(r["source"], r["url"])

    got = {}
    for source, url in sorted(wanted.items()):
        how = video_fetcher.classify_url(url)
        if how == "dead":
            print(f"  {source}: no fetchable URL")
            continue
        dest = RAW_VIDEO_DIR / f"{source}.mp4"
        print(f"  {source}: fetching via {how} … ", end="", flush=True)
        path = video_fetcher.fetch(url, dest, "ytdlp" if how == "ytdlp" else "direct")
        print("ok" if path else "failed")
        if path:
            got[source] = Path(path)
    return got


def apply_plan(repairs, videos, delete_old=False, warmup=WARMUP_FRAMES):
    """
    Retime every repair whose source video is on disk, one decode pass per video.

    Returns (results, errors) where each result records what happened to one clip
    so the report can be printed from data rather than as a side effect.
    """
    import numpy as np
    from data.preprocessing.pose_extractor import PoseExtractor

    by_source = defaultdict(list)
    for r in repairs:
        if r["have_source"] or r["source"] in videos:
            by_source[r["source"]].append(r)

    extractor = PoseExtractor(mode="quality", frame_skip=0)
    extractor.start()
    results, errors = [], []
    try:
        for source, group in sorted(by_source.items()):
            video = videos.get(source)
            if video is None:
                errors.append(f"{source}: video vanished between plan and apply")
                continue
            spans = [((r["word"], r["stem"]), r["start"], r["end"]) for r in group]
            print(f"{video.name}  {len(spans)} span(s): "
                  + ", ".join(f"{r['word']} {r['start']}-{r['end']}" for r in group))
            extracted = extract_spans(video, spans, extractor, warmup)
            if extracted is None:
                errors.append(f"{source}: cannot open {video}")
                continue
            for r in group:
                results.append(_write_one(r, extracted.get((r["word"], r["stem"])),
                                          delete_old, np))
    finally:
        extractor.stop()
    return results, errors

def _write_one(repair, new_arr, delete_old, np):
    """Decide and record what happens to one clip. Nothing else touches the disk."""
    word, stem = repair["word"], repair["stem"]
    old_path = LANDMARK_DIR / word / f"{stem}.npy"
    new_stem = f"{repair['video_id']}_{repair['start']}_{repair['end']}"
    new_path = LANDMARK_DIR / word / f"{new_stem}.npy"

    try:
        # Read before anything is written: an already-correctly-named clip is
        # overwritten in place, and then the old numbers are gone.
        old = np.load(old_path)
        old_len, old_cov = int(old.shape[0]), hand_coverage(old)
    except Exception:
        old_len, old_cov = 0, 0.0

    row = {"word": word, "stem": stem, "span": (repair["start"], repair["end"]),
           "old_len": old_len, "old_cov": old_cov, "new_len": 0, "new_cov": 0.0,
           "action": "", "note": ""}

    if new_arr is None or len(new_arr) < 2:
        row["action"] = "kept"
        row["note"] = "span yielded no frames"
        return row

    row["new_len"] = int(len(new_arr))
    row["new_cov"] = hand_coverage(new_arr)
    if row["new_cov"] < MIN_HAND_COVERAGE:
        # Same gate the live fetch path applies before caching a download. The old
        # file stays: a clip with no hands is not a worse sign, it is no sign.
        row["action"] = "kept"
        row["note"] = f"hands in only {row['new_cov']:.0%} of the span"
        return row

    new_path.parent.mkdir(parents=True, exist_ok=True)
    np.save(new_path, new_arr.astype("float32"))
    if new_path.resolve() != old_path.resolve():
        # Retired, not deleted. _check_cached_landmarks globs *.npy, so a .bak is
        # already out of the scoring, and the old extraction stays recoverable.
        try:
            if delete_old:
                old_path.unlink()
                row["note"] = "old file deleted"
            else:
                backup = old_path.with_name(old_path.name + ".bak")
                if backup.exists():
                    backup.unlink()
                old_path.rename(backup)
                row["note"] = f"old file kept as {backup.name}"
        except Exception as e:
            row["note"] = f"NEW FILE WRITTEN BUT OLD ONE REMAINS ({e})"
    else:
        row["note"] = "replaced in place"
    row["action"] = "retimed"
    return row

# ── CLI ──────────────────────────────────────────────────────────────────────


def _report_plan(repairs, unmatched, whole_video, quiet):
    local = [r for r in repairs if r["have_source"]]
    remote = [r for r in repairs if not r["have_source"]]
    print(f"stored clips           {len(repairs) + len(unmatched) + len(whole_video)}")
    print(f"  whole-video instance {len(whole_video):5d}  correct as they are")
    print(f"  no WLASL instance    {len(unmatched):5d}  left alone"
          + (f"  {unmatched[:4]}" if unmatched and not quiet else ""))
    print(f"  mis-timed            {len(repairs):5d}  "
          f"({len({r['word'] for r in repairs})} words)")
    print(f"    source on disk     {len(local):5d}  retimeable now")
    print(f"    source missing     {len(remote):5d}  needs --fetch first")

    if quiet:
        return
    shared = defaultdict(list)
    for r in repairs:
        shared[r["source"]].append(r)
    multi = {k: v for k, v in shared.items() if len(v) > 1}
    if multi:
        print(f"\n{len(multi)} source video(s) carry more than one sign — "
              "each is decoded once:")
        for source, group in sorted(multi.items(), key=lambda kv: -len(kv[1]))[:12]:
            marker = "" if group[0]["have_source"] else "  (not on disk)"
            print(f"  {source}: " + ", ".join(
                f"{r['word']} {r['start']}-{r['end']}"
                for r in sorted(group, key=lambda r: r["start"])) + marker)

    if remote:
        # Worth saying out loud before anyone runs --fetch: these are the long
        # lesson videos, and re-cutting one means downloading all of it. A
        # dedicated single-sign clip from one of the registry's template hosts
        # would be better data for less traffic — but the acquisition queue will
        # never go looking, because a word with a .npy file already counts as
        # ready, whatever is inside it.
        biggest = max((r["end"] for r in remote if r["end"] > 0), default=0)
        print(f"\n{len(remote)} clip(s) need their source re-downloaded, "
              f"the longest reaching frame {biggest}.")
        print("  --fetch pulls the whole lesson video to cut ~50 frames out of it.")
        print("  A per-word clip from a dictionary host is usually better data;")
        print("  the acquisition queue skips these words because a file exists.")


def _report_results(results, errors):
    retimed = [r for r in results if r["action"] == "retimed"]
    kept = [r for r in results if r["action"] == "kept"]
    print(f"\n{'word':<18}{'span':>14}{'frames':>14}{'hands':>16}   note")
    for r in sorted(results, key=lambda r: (r["action"] != "retimed", r["word"])):
        span = f"{r['span'][0]}-{r['span'][1]}"
        frames = f"{r['old_len']}→{r['new_len']}" if r["new_len"] else f"{r['old_len']}→—"
        hands = f"{r['old_cov']:.0%}→{r['new_cov']:.0%}"
        print(f"{r['word']:<18}{span:>14}{frames:>14}{hands:>16}   {r['note']}")
    print(f"\nretimed {len(retimed)}, kept {len(kept)}")
    for e in errors:
        print(f"  error: {e}")
    if retimed:
        print("\nThe clips changed on disk. Two caches still hold the old frames:")
        print("  1. the daemon's in-memory landmark cache — restart the API server")
        print("  2. rendered animations under api-server/public/animations —")
        print("     POST /api/clear-cache, or delete the anim_* directories")
        print("Then: python tools/export_renderable.py")

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("--apply", action="store_true",
                    help="write the retimed clips (default is to report only)")
    ap.add_argument("--words", default="",
                    help="comma-separated words to limit the run to")
    ap.add_argument("--fetch", action="store_true",
                    help="download source videos that are not on disk")
    ap.add_argument("--delete-old", action="store_true",
                    help="remove the superseded file instead of renaming it .bak")
    ap.add_argument("--warmup", type=int, default=WARMUP_FRAMES,
                    help=f"frames extracted before each span to let the tracker "
                         f"re-lock (default {WARMUP_FRAMES})")
    ap.add_argument("--limit", type=int, default=0,
                    help="stop after this many clips, for a trial run")
    ap.add_argument("--quiet", action="store_true", help="summary only")
    args = ap.parse_args(argv)

    wlasl_path = RAW_VIDEO_DIR / "WLASL_v0.3.json"
    if not wlasl_path.exists():
        print(f"WLASL index not found at {wlasl_path}")
        return 2

    wlasl = json.loads(wlasl_path.read_text(encoding="utf-8"))
    videos = local_videos()
    repairs, unmatched, whole_video = build_plan(wlasl, read_stored(), set(videos))

    only = {w.strip().lower() for w in args.words.split(",") if w.strip()}
    if only:
        repairs = [r for r in repairs if r["word"] in only]
        unmatched = [u for u in unmatched if u[0] in only]
        whole_video = [w for w in whole_video if w[0] in only]

    _report_plan(repairs, unmatched, whole_video, args.quiet)

    if not args.apply:
        print("\nreport only — pass --apply to write the retimed clips")
        return 0
    if not repairs:
        print("\nnothing to do")
        return 0

    if args.fetch:
        print("\nfetching missing sources:")
        for source, path in fetch_missing(repairs).items():
            videos[source] = path
            for r in repairs:
                if r["source"] == source:
                    r["have_source"] = True

    todo = [r for r in repairs if r["have_source"]]
    if args.limit:
        todo = todo[:args.limit]
    if not todo:
        print("\nno source videos on disk — run again with --fetch")
        return 1

    print(f"\nretiming {len(todo)} clip(s) from "
          f"{len({r['source'] for r in todo})} video(s)\n")
    results, errors = apply_plan(todo, videos, args.delete_old, args.warmup)
    _report_results(results, errors)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
