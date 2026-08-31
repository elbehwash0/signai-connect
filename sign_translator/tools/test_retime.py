"""
Checks for the clip retimer's bounds logic, without mediapipe.

    python tools/test_retime.py

retime_clips.py re-cuts landmark clips to the frame window WLASL gives for each
gloss. The extraction itself needs mediapipe; deciding *which* frames belong to
which word does not, and that decision is where the damage would be silent — an
off-by-one or a mis-keyed lookup produces a clip that plays perfectly and shows
the wrong sign, which is exactly the failure being repaired.

Three things are pinned here:

  * The frame convention. 1-based, both ends inclusive, -1 meaning "to the end",
    matching PoseExtractor.extract_video_landmarks. A retimed clip has to be what
    the live fetch path would have produced for the same instance, or the two
    halves of the same directory disagree about what "frames 465 to 527" means.
  * The lookup. Instances are indexed by numeric video_id *and* by YouTube id,
    because the collectors named their output both ways. Indexing one way makes
    59 clips look like they have no WLASL instance and leaves them mis-timed.
  * The grouping key. Five glosses cut from one YouTube lesson share one file and
    must decode once. Keying on the WLASL number instead — five numbers, one
    video — silently restores the five-passes-per-file cost the tool exists to
    avoid, while still producing correct output, so nothing would ever fail.

The last group writes a real video with cv2 and walks it with a stand-in for the
extractor that reports the frame index it was handed. That is what turns "the
ranges look right" into "these exact source frames were kept". If no codec is
available it says so and is skipped rather than failing.
"""

import sys
import tempfile
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

try:
    import torch  # noqa: F401
except ImportError:
    stub = types.ModuleType("torch")
    stub.float32 = "float32"
    sys.modules["torch"] = stub

import numpy as np                                          # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import retime_clips as rc                                   # noqa: E402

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

# ── 1. Filenames ─────────────────────────────────────────────────────────────
group("1. a filename says which video, and sometimes which frames")

check("the old builder's bare id parses as bounded by nothing",
      rc.parse_stem("00335") == ("00335", None, None))
check("the live path's name gives up its window",
      rc.parse_stem("02102_1839_1915") == ("02102", 1839, 1915))
check("an open-ended window too",
      rc.parse_stem("00335_1_-1") == ("00335", 1, -1))
check("a youtube id is left whole, hyphens and all",
      rc.parse_stem("2oaCeSdHG-A") == ("2oaCeSdHG-A", None, None))
# 'validated' and '69421' are both really in data/processed/landmarks. Neither is
# a WLASL instance, and the tool has to leave them alone rather than guess.
check("a hand-named file is not mistaken for a window",
      rc.parse_stem("validated") == ("validated", None, None))
check("nor is a bare number from somewhere else",
      rc.parse_stem("69421") == ("69421", None, None))
check("a stem with words but no numbers survives",
      rc.parse_stem("united_states_clip") == ("united_states_clip", None, None))

check("a watch url yields its id", rc.youtube_id("https://youtube.com/watch?v=SiBub8VD5wo&t=3") == "SiBub8VD5wo")
check("so does a short link", rc.youtube_id("https://youtu.be/zHd4YEFzpwE?feature=x") == "zHd4YEFzpwE")
check("a direct mp4 has none", rc.youtube_id("https://aslbricks.org/New/ASL-Videos/how.mp4") == "")


# ── 2. Which instances are mis-timed ─────────────────────────────────────────
group("2. only the instances that name a window inside a longer video")

check("the whole file being the sign is not a defect",
      rc.span_of({"frame_start": 1, "frame_end": -1}) is None)
check("nor is a zero start with no end",
      rc.span_of({"frame_start": 0, "frame_end": -1}) is None)
check("nor is a missing pair", rc.span_of({}) is None)
check("a real window is one", rc.span_of({"frame_start": 465, "frame_end": 527}) == (465, 527))
# 'the sign starts a minute in and runs to the end' is still a window: the frames
# before it are somebody else's sign.
check("so is a late start with no end",
      rc.span_of({"frame_start": 2382, "frame_end": -1}) == (2382, -1))
check("a zero end is read as no end",
      rc.span_of({"frame_start": 100, "frame_end": 0}) == (100, -1))

# ── 3. Read ranges ───────────────────────────────────────────────────────────
group("3. overlapping windows are read once, not once each")

check("windows far apart stay apart",
      rc.merge_ranges([(10, 20), (100, 120)]) == [(10, 20), (100, 120)])
check("touching windows join", rc.merge_ranges([(10, 20), (21, 30)]) == [(10, 30)])
check("overlapping windows join", rc.merge_ranges([(10, 25), (20, 30)]) == [(10, 30)])
check("a window inside another disappears into it",
      rc.merge_ranges([(10, 90), (20, 30)]) == [(10, 90)])
check("order of input does not matter",
      rc.merge_ranges([(100, 120), (10, 20), (15, 30)]) == [(10, 30), (100, 120)])
check("an open end swallows everything after it",
      rc.merge_ranges([(10, -1), (100, 120)]) == [(10, -1)])
check("an open end reached later still opens the range",
      rc.merge_ranges([(10, 20), (15, -1)]) == [(10, -1)])
check("nothing in, nothing out", rc.merge_ranges([]) == [])
# The five spans on SiBub8VD5wo, with the warm-up already applied. 'hello' ends at
# 1343 and 'help' warms from 1375, so they must not merge — merging them would run
# mediapipe over 30 frames of nothing between two signs.
warmed = [(465 - 12, 527), (1297 - 12, 1343), (1387 - 12, 1433),
          (1867 - 12, 1906), (2382 - 12, 2418)]
check("the real lesson-video spans stay five reads",
      len(rc.merge_ranges(warmed)) == 5, str(rc.merge_ranges(warmed)))


# ── 4. The plan ──────────────────────────────────────────────────────────────
group("4. every stored clip is matched to the instance that timed it")

WLASL = [
    {"gloss": "happy", "instances": [
        {"video_id": "00100", "url": "https://youtube.com/watch?v=SHARED",
         "frame_start": 465, "frame_end": 527}]},
    {"gloss": "how", "instances": [
        {"video_id": "00200", "url": "https://youtube.com/watch?v=SHARED",
         "frame_start": 2382, "frame_end": 2418}]},
    {"gloss": "alone", "instances": [
        {"video_id": "02102", "url": "https://aslbricks.org/x/alone.mp4",
         "frame_start": 1839, "frame_end": 1915}]},
    {"gloss": "book", "instances": [
        {"video_id": "00300", "url": "https://aslbricks.org/x/book.mp4",
         "frame_start": 1, "frame_end": -1}]},
]

stored = [("happy", "SHARED"), ("how", "SHARED"), ("alone", "02102_1839_1915"),
          ("book", "00300"), ("nine", "69421")]
repairs, unmatched, whole = rc.build_plan(WLASL, stored, local_stems=set())
by_word = {r["word"]: r for r in repairs}

check("a clip named after the youtube video still finds its instance",
      set(by_word) == {"happy", "how", "alone"}, str(sorted(by_word)))
check("and gets that gloss's window, not the other gloss's",
      by_word["happy"]["start"] == 465 and by_word["how"]["start"] == 2382)
check("a whole-video instance is set aside, not repaired",
      whole == [("book", "00300")])
check("a file with no instance anywhere is reported",
      unmatched == [("nine", "69421")])
check("an already-correctly-named file is recognised as such",
      by_word["alone"]["already_named"] is True)
check("and a bare-id one is not", by_word["happy"]["already_named"] is False)

# The grouping key: happy and how are two WLASL numbers on one physical video.
check("two glosses on one lesson video share one source key",
      by_word["happy"]["source"] == by_word["how"]["source"] == "SHARED")
check("a gloss with its own file keys on its own id",
      by_word["alone"]["source"] == "02102")
check("nothing claims a source while the disk is empty",
      not any(r["have_source"] for r in repairs))

on_disk = rc.build_plan(WLASL, stored, local_stems={"SHARED", "02102"})[0]
found = {r["word"]: r for r in on_disk}
check("with the videos present, all three are retimeable now",
      all(r["have_source"] for r in on_disk), str([r["word"] for r in on_disk if not r["have_source"]]))
# If only the WLASL-numbered copy is on disk, that is the file to open — but the
# shared identity is still preferred when both exist, so one decode serves both.
numbered = {r["word"]: r for r in rc.build_plan(WLASL, stored, local_stems={"00100"})[0]}
check("a numbered copy on disk is used when the shared one is absent",
      numbered["happy"]["source"] == "00100" and numbered["happy"]["have_source"])
check("while the gloss without a copy still waits for a fetch",
      numbered["how"]["have_source"] is False)
both = {r["word"]: r for r in rc.build_plan(WLASL, stored, local_stems={"00100", "SHARED"})[0]}
check("and when both are on disk the shared one wins, so it decodes once",
      both["happy"]["source"] == both["how"]["source"] == "SHARED")

# ── 5. When a retimed clip is allowed to replace the old one ─────────────────
group("5. a span with no hands in it does not replace anything")

full = np.ones((40, rc.FEATURE_DIM), dtype=np.float32)
empty = np.zeros((40, rc.FEATURE_DIM), dtype=np.float32)
half = np.zeros((40, rc.FEATURE_DIM), dtype=np.float32)
half[:20, 99:] = 0.5

check("hands in every frame reads as full coverage", rc.hand_coverage(full) == 1.0)
# The pose block alone is not a sign — the avatar stands there moving its arms.
pose_only = np.zeros((40, rc.FEATURE_DIM), dtype=np.float32)
pose_only[:, :99] = 0.7
check("a tracked body with no hands reads as none", rc.hand_coverage(pose_only) == 0.0)
check("hands in half the frames read as half", rc.hand_coverage(half) == 0.5)
check("an empty clip reads as none", rc.hand_coverage(empty) == 0.0)
check("the wrong shape reads as none, rather than raising",
      rc.hand_coverage(np.zeros((40, 12))) == 0.0)
check("the threshold is is_usable_clip's, so both halves agree",
      rc.MIN_HAND_COVERAGE == 0.2)
check("half a span of hands clears it, an empty one does not",
      rc.hand_coverage(half) >= rc.MIN_HAND_COVERAGE
      and rc.hand_coverage(empty) < rc.MIN_HAND_COVERAGE)


# ── 6. Walking a real file ───────────────────────────────────────────────────
group("6. the frames kept are the frames WLASL named")


class FakeExtractor:
    """Reports the frame index it was handed, and remembers being handed it."""

    def __init__(self):
        self.seen = []

    def extract_frame_landmarks(self, frame):
        index = int(round(float(np.mean(frame[:, :, 0])) / 4.0))
        vec = np.zeros(rc.FEATURE_DIM, dtype=np.float32)
        vec[0] = index
        vec[99:] = 0.5          # hands present, so nothing is rejected as unusable
        self.seen.append(index)
        return vec


def write_video(path, frames=60):
    import cv2
    for fourcc in ("FFV1", "MJPG", "XVID", "mp4v"):
        writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*fourcc), 10, (64, 48))
        if not writer.isOpened():
            writer.release()
            continue
        for i in range(1, frames + 1):
            frame = np.zeros((48, 64, 3), np.uint8)
            frame[:, :, 0] = i * 4          # the frame index, readable back out
            writer.write(frame)
        writer.release()
        return fourcc
    return None

with tempfile.TemporaryDirectory() as tmp:
    video = Path(tmp) / "lesson.avi"
    codec = write_video(video, frames=60)
    if codec is None:
        print("  SKIP  no cv2 codec available to write a test video")
    else:
        fake = FakeExtractor()
        spans = [("a", 5, 8), ("b", 20, 25), ("c", 50, -1)]
        out = rc.extract_spans(video, spans, fake, warmup=3)

        check("every span came back", out is not None and set(out) == {"a", "b", "c"})
        # Both ends inclusive, 1-based — the convention extract_video_landmarks
        # uses, so a retimed clip is what the live fetch path would have written.
        check("a closed window keeps exactly its frames",
              list(out["a"][:, 0].astype(int)) == [5, 6, 7, 8],
              str(out["a"][:, 0]))
        check("and so does the next one",
              list(out["b"][:, 0].astype(int)) == [20, 21, 22, 23, 24, 25],
              str(out["b"][:, 0]))
        check("an open end runs to the last frame in the file",
              list(out["c"][:, 0].astype(int)) == list(range(50, 61)),
              str(out["c"][:, 0]))
        check("each frame is a full landmark vector",
              all(v.shape[1] == rc.FEATURE_DIM for v in out.values()))

        # The warm-up: extracted so MediaPipe's tracker has re-locked by the time
        # the kept frames arrive, then dropped.
        check("frames before each window were extracted as warm-up",
              {2, 3, 4, 17, 18, 19, 47, 48, 49} <= set(fake.seen), str(sorted(set(fake.seen))))
        check("but none of them was kept",
              not any(4 in v[:, 0].astype(int) for v in out.values()))
        check("frames between the windows were never handed to the extractor",
              not ({9, 10, 15, 30, 40} & set(fake.seen)), str(sorted(set(fake.seen))))
        check("so the extractor ran on 30 of the 60 frames, not all of them",
              len(fake.seen) == 30, str(len(fake.seen)))

        # Nothing open-ended: the walk has to stop, not read to the end of a
        # 9000-frame lesson video for the sake of a window that ends at frame 8.
        early = FakeExtractor()
        rc.extract_spans(video, [("a", 5, 8)], early, warmup=3)
        check("with no open window the walk stops at the last one",
              max(early.seen) == 8 and len(early.seen) == 7, str(early.seen))

        missing = rc.extract_spans(Path(tmp) / "nope.avi", [("a", 1, 5)], FakeExtractor())
        check("an unopenable file reports itself rather than raising",
              missing is None)
        past = rc.extract_spans(video, [("z", 500, 520)], FakeExtractor(), warmup=3)
        check("a window past the end of the file yields nothing, quietly",
              past is not None and past["z"] is None)


# ── 7. Replacing the file on disk ────────────────────────────────────────────
group("7. the old clip is retired, not destroyed, and only when earned")


def clip(frames, hands=True):
    arr = np.zeros((frames, rc.FEATURE_DIM), dtype=np.float32)
    arr[:, :99] = 0.6
    if hands:
        arr[:, 99:] = 0.4
    return arr


def setup(tmp, word="happy", stem="SHARED", frames=30):
    rc.LANDMARK_DIR = Path(tmp)
    (Path(tmp) / word).mkdir(parents=True, exist_ok=True)
    np.save(Path(tmp) / word / f"{stem}.npy", clip(frames))
    return {"word": word, "stem": stem, "video_id": "00100", "url": "",
            "start": 465, "end": 527, "source": "SHARED", "have_source": True,
            "already_named": stem == "00100_465_527"}


real_dir = rc.LANDMARK_DIR
try:
    with tempfile.TemporaryDirectory() as tmp:
        repair = setup(tmp)
        row = rc._write_one(repair, clip(63), delete_old=False, np=np)
        d = Path(tmp) / "happy"
        check("a usable span is written under the name that records its window",
              (d / "00100_465_527.npy").exists() and row["action"] == "retimed")
        check("at the length the span really was, not 30",
              int(np.load(d / "00100_465_527.npy").shape[0]) == 63)
        check("stored as float32, like every other clip",
              np.load(d / "00100_465_527.npy").dtype == np.float32)
        # _check_cached_landmarks globs *.npy, so a .bak is out of the scoring —
        # which is the point: the whole-lesson clip scores near-perfect and would
        # otherwise keep winning.
        check("the superseded clip stops being a candidate",
              not (d / "SHARED.npy").exists() and (d / "SHARED.npy.bak").exists())
        check("and the report says where it went", "SHARED.npy.bak" in row["note"])
        check("the old numbers were read before the write",
              row["old_len"] == 30 and row["new_len"] == 63)

    with tempfile.TemporaryDirectory() as tmp:
        repair = setup(tmp)
        row = rc._write_one(repair, clip(63, hands=False), delete_old=False, np=np)
        d = Path(tmp) / "happy"
        # The gate the live fetch path uses. A span with no hands is not a worse
        # sign, it is no sign — and the clip already on disk at least plays.
        check("a span with no hands changes nothing",
              row["action"] == "kept" and (d / "SHARED.npy").exists()
              and not (d / "00100_465_527.npy").exists())
        check("and says why", "hands in only 0%" in row["note"], row["note"])

    with tempfile.TemporaryDirectory() as tmp:
        repair = setup(tmp)
        row = rc._write_one(repair, None, delete_old=False, np=np)
        check("a span that yielded no frames changes nothing",
              row["action"] == "kept" and (Path(tmp) / "happy" / "SHARED.npy").exists())
        check("and says that", "no frames" in row["note"], row["note"])
        row = rc._write_one(repair, clip(1), delete_old=False, np=np)
        check("a single frame is not a sign either", row["action"] == "kept")

    with tempfile.TemporaryDirectory() as tmp:
        repair = setup(tmp)
        row = rc._write_one(repair, clip(63), delete_old=True, np=np)
        d = Path(tmp) / "happy"
        check("--delete-old leaves no backup",
              not (d / "SHARED.npy.bak").exists() and not (d / "SHARED.npy").exists()
              and (d / "00100_465_527.npy").exists())

    with tempfile.TemporaryDirectory() as tmp:
        # The one file already named for its window: 'alone', in the real data.
        repair = setup(tmp, stem="00100_465_527", frames=30)
        row = rc._write_one(repair, clip(77), delete_old=False, np=np)
        d = Path(tmp) / "happy"
        check("a file already named for its window is replaced in place",
              row["action"] == "retimed" and row["note"] == "replaced in place")
        check("with no stray backup and no second copy",
              sorted(p.name for p in d.iterdir()) == ["00100_465_527.npy"])
        check("and the longer extraction is what is on disk now",
              int(np.load(d / "00100_465_527.npy").shape[0]) == 77)

    with tempfile.TemporaryDirectory() as tmp:
        repair = setup(tmp)
        d = Path(tmp) / "happy"
        np.save(d / "SHARED.npy.bak", clip(9))     # a backup from an earlier run
        rc._write_one(repair, clip(63), delete_old=False, np=np)
        check("a second run replaces its own backup instead of failing",
              int(np.load(d / "SHARED.npy.bak").shape[0]) == 30)
finally:
    rc.LANDMARK_DIR = real_dir


print(f"\n{passed} passed, {len(failures)} failed")
if failures:
    for f in failures:
        print(f"  - {f}")
    sys.exit(1)
print("ALL RETIME CHECKS PASSED")
