# data/preprocessing/video_checker.py

"""
Scans raw video directory, checks for corrupted files,
and reports stats about available videos.

Usage:
    python data/preprocessing/video_checker.py
"""

import cv2
from pathlib import Path
from tqdm import tqdm

import sys
sys.path.append(str(Path(__file__).parent.parent.parent))

from config.settings import RAW_VIDEO_DIR
from utils.helpers import setup_logger

logger = setup_logger("VideoChecker")

# All video formats we accept
VIDEO_EXTENSIONS = {".mp4", ".mkv", ".webm", ".avi", ".mov", ".flv", ".wmv"}


def find_all_videos(video_dir):
    """Find all video files in directory (any format)."""

    video_dir = Path(video_dir)
    all_videos = []

    for ext in VIDEO_EXTENSIONS:
        all_videos.extend(video_dir.glob(f"*{ext}"))
        all_videos.extend(video_dir.glob(f"**/*{ext}"))  # subdirectories too

    # Remove duplicates
    all_videos = list(set(all_videos))
    return sorted(all_videos)


def check_video(video_path):
    """
    Check if a video file is valid (can be opened and has frames).

    Returns:
        dict with video info, or None if corrupted
    """

    try:
        cap = cv2.VideoCapture(str(video_path))

        if not cap.isOpened():
            return None

        # Try to read at least one frame
        ret, frame = cap.read()
        if not ret or frame is None:
            cap.release()
            return None

        # Get video info
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        fps = cap.get(cv2.CAP_PROP_FPS)
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

        cap.release()

        # Reject if too few frames or bad dimensions
        if total_frames < 5 or width < 10 or height < 10:
            return None

        return {
            "path": video_path,
            "frames": total_frames,
            "fps": fps,
            "width": width,
            "height": height,
            "format": video_path.suffix,
        }

    except Exception:
        return None


def scan_videos(video_dir):
    """
    Full scan: find all videos, check each one, report stats.
    """

    print("=" * 55)
    print("  Video Directory Scanner")
    print("=" * 55)
    print()

    # Step 1: Find all video files
    all_videos = find_all_videos(video_dir)
    print(f"📁 Directory: {video_dir}")
    print(f"📹 Total video files found: {len(all_videos)}")
    print()

    # Count by format
    format_counts = {}
    for v in all_videos:
        ext = v.suffix.lower()
        format_counts[ext] = format_counts.get(ext, 0) + 1

    print("  Formats:")
    for ext, count in sorted(format_counts.items()):
        print(f"    {ext:8s} : {count}")
    print()

    # Step 2: Check each video
    print("🔍 Checking videos for corruption...")
    good_videos = []
    bad_videos = []

    for video_path in tqdm(all_videos, desc="Checking"):
        info = check_video(video_path)
        if info:
            good_videos.append(info)
        else:
            bad_videos.append(video_path)

    # Step 3: Report
    print()
    print("=" * 55)
    print("  Results")
    print("=" * 55)
    print(f"  ✅ Good videos  : {len(good_videos)}")
    print(f"  ❌ Bad/Corrupt  : {len(bad_videos)}")
    print()

    if good_videos:
        # Stats about good videos
        all_frames = [v["frames"] for v in good_videos]
        all_fps = [v["fps"] for v in good_videos if v["fps"] > 0]

        print(f"  Frame counts:")
        print(f"    Min    : {min(all_frames)}")
        print(f"    Max    : {max(all_frames)}")
        print(f"    Average: {sum(all_frames) / len(all_frames):.0f}")
        print()

        if all_fps:
            print(f"  FPS:")
            print(f"    Min    : {min(all_fps):.1f}")
            print(f"    Max    : {max(all_fps):.1f}")
            print(f"    Average: {sum(all_fps) / len(all_fps):.1f}")
        print()

    if bad_videos:
        print(f"  Corrupted files:")
        for bp in bad_videos[:10]:  # Show first 10
            print(f"    ❌ {bp.name}")
        if len(bad_videos) > 10:
            print(f"    ... and {len(bad_videos) - 10} more")
        print()

    print("=" * 55)

    return good_videos, bad_videos


def delete_corrupted(bad_videos):
    """Optionally delete corrupted video files."""

    if not bad_videos:
        print("No corrupted files to delete!")
        return

    print(f"\n⚠️  Found {len(bad_videos)} corrupted files.")
    answer = input(f"Delete them? (yes/no): ").strip().lower()

    if answer == "yes":
        deleted = 0
        for bp in bad_videos:
            try:
                bp.unlink()
                deleted += 1
            except Exception as e:
                print(f"  Could not delete {bp.name}: {e}")

        print(f"✅ Deleted {deleted} corrupted files")
    else:
        print("Skipped deletion.")


# ============================================================
# MAIN
# ============================================================

if __name__ == "__main__":
    good, bad = scan_videos(RAW_VIDEO_DIR)
    
    if bad:
        delete_corrupted(bad)