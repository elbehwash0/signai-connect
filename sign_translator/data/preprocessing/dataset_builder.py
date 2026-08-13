# data/preprocessing/dataset_builder.py

"""
Reads the WLASL dataset JSON, processes videos, and builds
training-ready numpy arrays using the PoseExtractor.

Matches videos using BOTH:
  - video_id (numeric WLASL IDs)
  - YouTube IDs extracted from URLs

Usage:
    python data/preprocessing/dataset_builder.py
"""

import json
import numpy as np
from pathlib import Path
from tqdm import tqdm

import sys
sys.path.append(str(Path(__file__).parent.parent.parent))

from config.settings import (
    RAW_VIDEO_DIR,
    PROCESSED_DIR,
    SEQUENCE_LENGTH,
    FEATURE_DIM,
    INITIAL_VOCAB_SIZE,
)
from data.preprocessing.pose_extractor import PoseExtractor
from utils.helpers import (
    setup_logger,
    create_label_mapping,
    save_label_mapping,
)

logger = setup_logger("DatasetBuilder")

VIDEO_EXTENSIONS = {".mp4", ".mkv", ".webm", ".avi", ".mov", ".flv", ".wmv"}


class DatasetBuilder:
    """Builds the training dataset from WLASL videos."""

    def __init__(self, wlasl_json_path, video_dir, output_dir, vocab_size=INITIAL_VOCAB_SIZE):
        self.wlasl_json_path = Path(wlasl_json_path)
        self.video_dir = Path(video_dir)
        self.output_dir = Path(output_dir)
        self.vocab_size = vocab_size

        self.output_dir.mkdir(parents=True, exist_ok=True)

        self.extractor = PoseExtractor()
        self.data = None
        self.selected_words = []

    def load_wlasl_json(self):
        """Load the WLASL annotation file."""
        with open(self.wlasl_json_path, "r", encoding="utf-8") as f:
            self.data = json.load(f)
        logger.info(f"Loaded {len(self.data)} glosses from WLASL")
        return self.data

    def _extract_youtube_id(self, url):
        """Extract YouTube video ID from a URL."""
        yt_id = ""
        if "youtube" in url or "youtu.be" in url:
            if "v=" in url:
                yt_id = url.split("v=")[-1].split("&")[0]
            elif "youtu.be/" in url:
                yt_id = url.split("youtu.be/")[-1].split("?")[0]
        return yt_id

    def find_available_videos(self):
        """
        Scan video directory and match to WLASL entries.
        Uses DUAL matching:
          1. Match by video_id (numeric)
          2. Match by YouTube ID from URL

        Returns:
            dict: {gloss: [list of video info dicts]}
        """

        # Step 1: Build lookup of all files by stem name
        file_lookup = {}
        for f in self.video_dir.iterdir():
            if f.suffix.lower() in VIDEO_EXTENSIONS:
                file_lookup[f.stem] = f

        # Also check subdirectories
        for subdir in self.video_dir.iterdir():
            if subdir.is_dir() and subdir.name != "processed":
                for f in subdir.iterdir():
                    if f.suffix.lower() in VIDEO_EXTENSIONS:
                        file_lookup[f.stem] = f

        logger.info(f"Found {len(file_lookup)} video files in folder")

        # Step 2: Match WLASL entries to files (dual matching)
        available = {}
        total_matched = 0

        for entry in self.data:
            gloss = entry.get("gloss", "").strip().lower()
            instances = entry.get("instances", [])
            matched_videos = []

            for inst in instances:
                video_id = str(inst.get("video_id", ""))
                url = inst.get("url", "")
                matched_file = None

                # Method 1: Match by video_id
                if video_id in file_lookup:
                    matched_file = file_lookup[video_id]

                # Method 2: Match by YouTube ID from URL
                if matched_file is None:
                    yt_id = self._extract_youtube_id(url)
                    if yt_id and yt_id in file_lookup:
                        matched_file = file_lookup[yt_id]

                if matched_file is not None:
                    matched_videos.append({
                        "video_id": matched_file.stem,
                        "path": matched_file,
                    })

            if matched_videos:
                available[gloss] = matched_videos
                total_matched += len(matched_videos)

        logger.info(f"Matched {total_matched} videos across {len(available)} words")

        # Show top 10
        top = sorted(available.items(), key=lambda x: len(x[1]), reverse=True)[:10]
        logger.info("Top 10 words by video count:")
        for word, vids in top:
            logger.info(f"  {word:15s} : {len(vids)} videos")

        return available

    def select_vocabulary(self, available_videos, min_samples=3):
        """Select top words with enough video samples."""

        priority_words = [
            "hello", "goodbye", "thank you", "please", "sorry",
            "yes", "no", "help", "want", "need",
            "eat", "drink", "water", "food", "good",
            "bad", "happy", "sad", "pain", "doctor",
            "bathroom", "family", "friend", "name", "what",
            "where", "when", "how", "stop", "go",
            "love", "like", "school", "home", "work",
            "book", "write", "read", "sleep", "walk",
            "sit", "stand", "open", "close", "big",
            "small", "hot", "cold", "new", "old",
        ]

        selected = []

        # First: priority words
        for word in priority_words:
            if word in available_videos:
                if len(available_videos[word]) >= min_samples:
                    selected.append(word)
                    if len(selected) >= self.vocab_size:
                        break

        # Fill remaining with most-sampled words
        if len(selected) < self.vocab_size:
            sorted_by_count = sorted(
                available_videos.items(),
                key=lambda x: len(x[1]),
                reverse=True,
            )
            for word, videos in sorted_by_count:
                if word not in selected and len(videos) >= min_samples:
                    selected.append(word)
                    if len(selected) >= self.vocab_size:
                        break

        self.selected_words = selected
        logger.info(f"Selected {len(selected)} words:")
        for w in selected:
            count = len(available_videos.get(w, []))
            logger.info(f"  {w:15s} : {count} videos")
        return selected

    def process_videos(self, available_videos):
        """
        Process all videos for selected words.
        Has resume support — skips already processed videos.
        """

        # Create label mapping
        word_to_idx, idx_to_word = create_label_mapping(self.selected_words)
        mapping_path = self.output_dir / "label_mapping.json"
        save_label_mapping(word_to_idx, idx_to_word, mapping_path)
        logger.info(f"Label mapping saved: {mapping_path}")

        # Start MediaPipe
        self.extractor.start()

        all_X = []
        all_y = []
        success_count = 0
        fail_count = 0
        skip_count = 0

        total_videos = sum(
            len(available_videos[w])
            for w in self.selected_words
            if w in available_videos
        )

        logger.info(f"Processing {total_videos} videos for {len(self.selected_words)} words...")
        print()

        progress = tqdm(total=total_videos, desc="Extracting landmarks")

        for word in self.selected_words:
            if word not in available_videos:
                continue

            word_dir = self.output_dir / "landmarks" / word
            word_dir.mkdir(parents=True, exist_ok=True)

            label_idx = word_to_idx[word]
            word_success = 0

            for video_info in available_videos[word]:
                video_path = video_info["path"]
                video_id = video_info["video_id"]
                npy_path = word_dir / f"{video_id}.npy"

                # Resume support: skip already processed
                if npy_path.exists():
                    try:
                        landmarks = np.load(npy_path)
                        if landmarks.shape == (SEQUENCE_LENGTH, FEATURE_DIM):
                            all_X.append(landmarks)
                            all_y.append(label_idx)
                            word_success += 1
                            success_count += 1
                            skip_count += 1
                            progress.update(1)
                            continue
                    except Exception:
                        pass

                # Process new video
                try:
                    landmarks = self.extractor.process_video(video_path)

                    if landmarks is not None:
                        np.save(npy_path, landmarks)
                        all_X.append(landmarks)
                        all_y.append(label_idx)
                        word_success += 1
                        success_count += 1
                    else:
                        fail_count += 1

                except Exception as e:
                    fail_count += 1
                    logger.debug(f"Failed: {video_id} - {e}")

                progress.update(1)

            logger.info(f"  {word:15s} : {word_success} OK")

        progress.close()
        self.extractor.stop()

        # Save combined dataset
        if len(all_X) == 0:
            logger.error("No videos were processed successfully!")
            return None

        X_data = np.array(all_X)
        y_data = np.array(all_y)

        np.save(self.output_dir / "X_data.npy", X_data)
        np.save(self.output_dir / "y_data.npy", y_data)

        print()
        logger.info(f"{'=' * 45}")
        logger.info(f"✅ Dataset built successfully!")
        logger.info(f"   Processed    : {success_count}")
        logger.info(f"   Skipped(cache): {skip_count}")
        logger.info(f"   Failed       : {fail_count}")
        logger.info(f"   X_data shape : {X_data.shape}")
        logger.info(f"   y_data shape : {y_data.shape}")
        logger.info(f"   Saved to     : {self.output_dir}")
        logger.info(f"{'=' * 45}")

        return X_data, y_data

    def get_dataset_stats(self):
        """Print dataset statistics."""

        X_path = self.output_dir / "X_data.npy"
        y_path = self.output_dir / "y_data.npy"
        mapping_path = self.output_dir / "label_mapping.json"

        if not X_path.exists():
            print("❌ Dataset not built yet!")
            return

        X = np.load(X_path)
        y = np.load(y_path)

        with open(mapping_path, "r") as f:
            mapping = json.load(f)

        idx_to_word = {int(k): v for k, v in mapping["idx_to_word"].items()}

        print()
        print("=" * 55)
        print("  Dataset Statistics")
        print("=" * 55)
        print(f"  Total samples : {len(X)}")
        print(f"  Feature shape : {X.shape}")
        print(f"  Num classes   : {mapping['num_classes']}")
        print()
        print("  Samples per word:")
        print("  " + "-" * 40)

        unique, counts = np.unique(y, return_counts=True)
        for idx, count in zip(unique, counts):
            word = idx_to_word.get(idx, "???")
            bar = "█" * min(count, 30)
            print(f"  {word:15s} : {count:4d} {bar}")

        print()
        print(f"  Min samples/word : {min(counts)}")
        print(f"  Max samples/word : {max(counts)}")
        print(f"  Avg samples/word : {np.mean(counts):.1f}")
        print("=" * 55)

    def build(self):
        """Run the complete pipeline."""

        print("=" * 55)
        print("  Building Sign Language Dataset")
        print("=" * 55)
        print()

        self.load_wlasl_json()
        available = self.find_available_videos()

        if not available:
            logger.error(f"No videos found in: {self.video_dir}")
            return

        self.select_vocabulary(available)

        if not self.selected_words:
            logger.error("No words with enough video samples!")
            return

        result = self.process_videos(available)

        if result is not None:
            self.get_dataset_stats()


# ============================================================
# MAIN
# ============================================================

if __name__ == "__main__":
    builder = DatasetBuilder(
        wlasl_json_path=RAW_VIDEO_DIR / "WLASL_v0.3.json",
        video_dir=RAW_VIDEO_DIR,
        output_dir=PROCESSED_DIR,
        vocab_size=INITIAL_VOCAB_SIZE,
    )

    builder.build()