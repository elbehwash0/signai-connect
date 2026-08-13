# sign_to_arabic/word_manager.py

"""
Single source of truth for word management across the pipeline.

Manages three kinds of rules in `processed_data/word_rules.json`:

  • removed       — words excluded from training entirely
  • renames       — {old_name: new_name} mapping (chain-resolved)
  • my_data_only  — words where my_data replaces WLASL clips
                    (use this after re-recording a word with better quality)

All rules are applied automatically by retrain_with_my_data.py.
"""

import json
import shutil
from pathlib import Path

import sys
sys.path.append(str(Path(__file__).parent.parent))

from config.settings import PROCESSED_DIR, VOCABULARY_FILE
from utils.helpers import setup_logger

logger = setup_logger("WordManager")

RULES_FILE = PROCESSED_DIR / "word_rules.json"
MY_DATA_DIR = PROCESSED_DIR / "my_data"


# ============================================================
# RULES I/O
# ============================================================
def auto_restore_if_blacklisted(word):
    """
    If a word is in the blacklist, remove it.
    Called automatically when user recreates/records a word — 
    clear user intent that they want this word back.
    Returns True if a restore happened.
    """
    word = word.lower().strip()
    rules = load_rules()
    if any(w.lower() == word for w in rules["removed"]):
        rules["removed"] = [w for w in rules["removed"] if w.lower() != word]
        save_rules(rules)
        logger.info(f"♻️  Auto-restored '{word}' from blacklist (user is recording it)")
        return True
    return False


def _default_rules():
    return {"removed": [], "renames": {}, "my_data_only": []}


def load_rules():
    """Load all word management rules."""
    if not RULES_FILE.exists():
        return _default_rules()
    try:
        with open(RULES_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        # Ensure all keys exist
        for k, v in _default_rules().items():
            data.setdefault(k, v)
        return data
    except Exception as e:
        logger.warning(f"Could not load rules ({e}), using defaults")
        return _default_rules()


def save_rules(rules):
    """Persist rules to disk."""
    RULES_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(RULES_FILE, "w", encoding="utf-8") as f:
        json.dump(rules, f, ensure_ascii=False, indent=2)


# ============================================================
# RULE HELPERS
# ============================================================

def resolve_name(word, renames=None):
    """Follow rename chain. Handles A→B→C correctly."""
    if renames is None:
        renames = load_rules()["renames"]
    seen = set()
    word = word.lower().strip()
    while word in renames and word not in seen:
        seen.add(word)
        word = renames[word].lower().strip()
    return word


def is_removed(word, rules=None):
    if rules is None:
        rules = load_rules()
    return word.lower().strip() in {w.lower() for w in rules["removed"]}


def is_my_data_only(word, rules=None):
    if rules is None:
        rules = load_rules()
    return word.lower().strip() in {w.lower() for w in rules["my_data_only"]}


# ============================================================
# OPERATIONS — these touch DISK
# ============================================================

def delete_word(word):
    """
    Permanently remove a word from EVERYWHERE.

    1. Deletes my_data/<word>/  (recorded clips)
    2. Removes from vocabulary.json
    3. Adds to blacklist (so retrain drops it from WLASL too)
    4. Cleans up any rename rules pointing to/from it
    """
    word = word.lower().strip()
    report = {
        "word": word,
        "clips_deleted": 0,
        "vocab_removed": False,
        "blacklisted": False,
    }

    # 1. Delete recorded clips folder
    word_dir = MY_DATA_DIR / word
    if word_dir.exists():
        report["clips_deleted"] = len(list(word_dir.glob("*.npy")))
        shutil.rmtree(word_dir)

    # 2. Remove from vocabulary
    if VOCABULARY_FILE.exists():
        try:
            with open(VOCABULARY_FILE, "r", encoding="utf-8") as f:
                vocab = json.load(f)
            if word in vocab.get("en_to_ar", {}):
                ar = vocab["en_to_ar"].pop(word)
                vocab.get("ar_to_en", {}).pop(ar, None)
                vocab["total_words"] = len(vocab["en_to_ar"])
                with open(VOCABULARY_FILE, "w", encoding="utf-8") as f:
                    json.dump(vocab, f, ensure_ascii=False, indent=2)
                report["vocab_removed"] = True
        except Exception as e:
            logger.warning(f"Vocab update failed: {e}")

    # 3. Add to blacklist
    rules = load_rules()
    removed_lower = {w.lower() for w in rules["removed"]}
    if word not in removed_lower:
        rules["removed"].append(word)
    report["blacklisted"] = True

    # 4. Clean up renames involving this word
    rules["renames"] = {
        k: v for k, v in rules["renames"].items()
        if k.lower() != word and v.lower() != word
    }
    # Also strip from my_data_only
    rules["my_data_only"] = [
        w for w in rules["my_data_only"] if w.lower() != word
    ]

    save_rules(rules)
    logger.info(f"🗑️  Deleted '{word}': {report}")
    return report


def rename_word(old_name, new_name):
    """
    Rename a word everywhere:
      1. Renames my_data/<old>/ → my_data/<new>/  (merges if new exists)
      2. Updates vocabulary.json
      3. Records rename rule (so retrain remaps WLASL labels)
      4. Removes <new> from blacklist if it was there
    """
    old = old_name.lower().strip()
    new = new_name.lower().strip()
    if not old or not new or old == new:
        return False

    # 1. Move folder
    old_dir = MY_DATA_DIR / old
    new_dir = MY_DATA_DIR / new
    if old_dir.exists():
        if new_dir.exists():
            existing = len(list(new_dir.glob("*.npy")))
            for i, clip in enumerate(sorted(old_dir.glob("*.npy"))):
                clip.rename(new_dir / f"clip_{existing + i:03d}.npy")
            shutil.rmtree(old_dir)
        else:
            old_dir.rename(new_dir)

    # 2. Vocabulary
    if VOCABULARY_FILE.exists():
        try:
            with open(VOCABULARY_FILE, "r", encoding="utf-8") as f:
                vocab = json.load(f)
            if old in vocab.get("en_to_ar", {}):
                ar = vocab["en_to_ar"].pop(old)
                vocab["en_to_ar"][new] = ar
                vocab.setdefault("ar_to_en", {})[ar] = new
                with open(VOCABULARY_FILE, "w", encoding="utf-8") as f:
                    json.dump(vocab, f, ensure_ascii=False, indent=2)
        except Exception as e:
            logger.warning(f"Vocab rename failed: {e}")

    # 3. Update rename rules (compress chains)
    rules = load_rules()
    for k in list(rules["renames"].keys()):
        if rules["renames"][k].lower() == old:
            rules["renames"][k] = new
    rules["renames"][old] = new

    # 4. Cleanup blacklist + my_data_only
    rules["removed"] = [w for w in rules["removed"] if w.lower() != new]
    rules["my_data_only"] = list({
        (new if w.lower() == old else w) for w in rules["my_data_only"]
    })

    save_rules(rules)
    logger.info(f"✏️  Renamed '{old}' → '{new}'")
    return True


def mark_my_data_only(word, enabled=True):
    """
    Tell retrain: 'for this word, use ONLY my recorded clips, drop WLASL'.
    Use this after you re-record a word with fresh quality clips.
    """
    word = word.lower().strip()
    rules = load_rules()
    current = {w.lower() for w in rules["my_data_only"]}

    if enabled and word not in current:
        rules["my_data_only"].append(word)
    elif not enabled:
        rules["my_data_only"] = [w for w in rules["my_data_only"] if w.lower() != word]

    save_rules(rules)
    logger.info(f"📌 my_data_only[{word}] = {enabled}")
    return True


def restore_word(word):
    """Un-remove a word (clear from blacklist)."""
    word = word.lower().strip()
    rules = load_rules()
    rules["removed"] = [w for w in rules["removed"] if w.lower() != word]
    save_rules(rules)
    logger.info(f"♻️  Restored '{word}'")
    return True


# ============================================================
# INTROSPECTION
# ============================================================

def list_all_words():
    """
    Aggregate view of every word across all sources.
    Returns: {word: {trained, in_wlasl, my_clips, removed, my_data_only, renamed_to}}
    """
    info = {}

    # Trained (current label_mapping)
    mapping_path = PROCESSED_DIR / "label_mapping.json"
    if mapping_path.exists():
        try:
            with open(mapping_path, "r", encoding="utf-8") as f:
                m = json.load(f)
            for w in m.get("word_to_idx", {}):
                info.setdefault(w, {})["trained"] = True
        except Exception:
            pass

    # WLASL backup
    wlasl_path = PROCESSED_DIR / "label_mapping_original.json"
    if wlasl_path.exists():
        try:
            with open(wlasl_path, "r", encoding="utf-8") as f:
                m = json.load(f)
            for w in m.get("word_to_idx", {}):
                info.setdefault(w, {})["in_wlasl"] = True
        except Exception:
            pass

    # my_data clips
    if MY_DATA_DIR.exists():
        for d in MY_DATA_DIR.iterdir():
            if d.is_dir() and d.name != "__pycache__":
                clips = len(list(d.glob("*.npy")))
                if clips:
                    info.setdefault(d.name, {})["my_clips"] = clips

    # Rules overlay
    rules = load_rules()
    for w in rules["removed"]:
        info.setdefault(w, {})["removed"] = True
    for w in rules["my_data_only"]:
        info.setdefault(w, {})["my_data_only"] = True
    for old, new in rules["renames"].items():
        info.setdefault(old, {})["renamed_to"] = new

    return info


def print_status():
    """Pretty-print current state of all words and rules."""
    info = list_all_words()
    rules = load_rules()

    print()
    print("=" * 78)
    print("  📚 WORD STATUS")
    print("=" * 78)
    print(f"  {'Word':<18} {'Trained':>8} {'WLASL':>7} {'MyClips':>8} {'Flags':<25}")
    print(f"  {'─'*18} {'─'*8} {'─'*7} {'─'*8} {'─'*25}")

    for w in sorted(info.keys()):
        e = info[w]
        flags = []
        if e.get("removed"):
            flags.append("🚫 REMOVED")
        if e.get("my_data_only"):
            flags.append("📌 my_data only")
        if e.get("renamed_to"):
            flags.append(f"→ {e['renamed_to']}")
        print(f"  {w:<18} "
              f"{'✓' if e.get('trained') else '':>8} "
              f"{'✓' if e.get('in_wlasl') else '':>7} "
              f"{e.get('my_clips', '') or '':>8} "
              f"{' '.join(flags):<25}")

    print()
    print(f"  Removed: {len(rules['removed'])} | "
          f"Renames: {len(rules['renames'])} | "
          f"My-data-only: {len(rules['my_data_only'])}")
    print("=" * 78)


# ============================================================
# CLI (for quick manual use)
# ============================================================

if __name__ == "__main__":
    print_status()