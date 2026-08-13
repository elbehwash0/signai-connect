# config/generate_vocabulary.py

"""
Run this script ONCE to generate the COMPLETE English→Arabic vocabulary.
It reads all words from WLASL dataset JSON and translates them.

Usage:
    python config/generate_vocabulary.py
"""

import json
import time
from pathlib import Path
from deep_translator import GoogleTranslator

# ============================================================
# PATHS
# ============================================================

CONFIG_DIR = Path(__file__).parent
PROJECT_ROOT = CONFIG_DIR.parent
WLASL_JSON = PROJECT_ROOT / "data" / "raw" / "WLASL_v0.3.json"
VOCABULARY_FILE = CONFIG_DIR / "vocabulary.json"


def load_wlasl_words():
    """Extract ALL unique English words from WLASL dataset."""

    if not WLASL_JSON.exists():
        print(f"❌ WLASL JSON not found at: {WLASL_JSON}")
        print(f"   Download from: https://github.com/dxli94/WLASL")
        return []

    with open(WLASL_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)

    words = []
    for entry in data:
        gloss = entry.get("gloss", "").strip().lower()
        if gloss:
            words.append(gloss)

    # Remove duplicates and sort
    words = sorted(set(words))

    print(f"📖 Found {len(words)} unique words in WLASL dataset")
    return words


def translate_words(words, batch_size=20):
    """
    Translate all English words to Arabic using Google Translate.
    Processes in batches to avoid rate limiting.
    Saves progress after each batch (so you don't lose work if it crashes).
    """

    translator = GoogleTranslator(source="en", target="ar")
    vocabulary = {}

    # Load existing progress if any (resume support)
    if VOCABULARY_FILE.exists():
        with open(VOCABULARY_FILE, "r", encoding="utf-8") as f:
            existing = json.load(f)
            vocabulary = existing.get("en_to_ar", {})
            print(f"📂 Loaded {len(vocabulary)} existing translations (resuming...)")

    # Filter out already translated words
    remaining = [w for w in words if w not in vocabulary]
    print(f"🔄 Need to translate {len(remaining)} remaining words")
    print()

    failed = []
    total = len(remaining)

    for i in range(0, total, batch_size):
        batch = remaining[i:i + batch_size]

        for j, word in enumerate(batch):
            current = i + j + 1
            try:
                arabic = translator.translate(word)
                vocabulary[word] = arabic
                print(f"  [{current}/{total}] {word:20s} → {arabic}")
                time.sleep(0.3)

            except Exception as e:
                print(f"  [{current}/{total}] {word:20s} → ❌ FAILED ({e})")
                failed.append(word)
                time.sleep(1)  # Wait longer after failure

        # Save progress after each batch
        save_vocabulary(vocabulary)
        print(f"  💾 Progress saved ({len(vocabulary)} words)")
        print()

        # Pause between batches to avoid rate limiting
        if i + batch_size < total:
            print(f"  ⏳ Cooling down 3 seconds...")
            time.sleep(3)

    return vocabulary, failed


def save_vocabulary(en_to_ar):
    """Save vocabulary to JSON file."""

    output = {
        "en_to_ar": en_to_ar,
        "ar_to_en": {v: k for k, v in en_to_ar.items()},
        "total_words": len(en_to_ar),
    }

    with open(VOCABULARY_FILE, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)


def main():
    print("=" * 55)
    print("  WLASL → Arabic Vocabulary Generator")
    print("=" * 55)
    print()

    # Step 1: Load all words from WLASL
    words = load_wlasl_words()
    if not words:
        return

    # Step 2: Translate all words
    vocabulary, failed = translate_words(words)

    # Step 3: Final save
    save_vocabulary(vocabulary)

    # Step 4: Summary
    print()
    print("=" * 55)
    print(f"  ✅ DONE! Translated {len(vocabulary)} words")
    print(f"  📁 Saved to: {VOCABULARY_FILE}")

    if failed:
        print(f"  ❌ Failed ({len(failed)}): {failed}")
        print(f"     You can re-run this script to retry failed words")
    
    print("=" * 55)


if __name__ == "__main__":
    main()