# sign_to_arabic/retrain_with_my_data.py

"""
Smart merge of WLASL + your recorded data, then retrain.

Honors all rules from word_rules.json:
  • removed       — words excluded from training
  • renames       — old → new label remapping (chain-resolved)
  • my_data_only  — drop WLASL clips for these words, use only yours

Self-healing:
  • Auto-restores blacklisted words that have my_data clips
  • Drops stale my_data_only flags for words with no clips
  • Removes rename rules pointing to blacklisted targets
  • Aborts cleanly on 0/1-class state instead of producing broken model

Stale-model detection:
  • Saves a dataset signature inside best_model.pth
  • Realtime recognizer compares signatures and warns if mismatched

Usage:
    python sign_to_arabic/retrain_with_my_data.py
"""

import numpy as np
import json
import hashlib
from pathlib import Path

import sys
sys.path.append(str(Path(__file__).parent.parent))

from config.settings import (
    PROCESSED_DIR, MODEL_DIR, VOCABULARY_FILE,
    SEQUENCE_LENGTH, FEATURE_DIM,
)
from utils.helpers import setup_logger, load_vocabulary, english_to_arabic
from sign_to_arabic.word_manager import (
    load_rules, save_rules, resolve_name,
    MY_DATA_DIR,
)

logger = setup_logger("Retrainer")


# ============================================================
# DATASET SIGNATURE (for stale-model detection)
# ============================================================

def compute_dataset_signature(word_list, rules):
    """
    Stable hash of the active vocabulary + rules.
    Stored in checkpoint so realtime can detect stale models.
    """
    payload = {
        "words": sorted(word_list),
        "removed": sorted(w.lower() for w in rules.get("removed", [])),
        "renames": dict(sorted(
            (k.lower(), v.lower()) for k, v in rules.get("renames", {}).items()
        )),
        "my_data_only": sorted(w.lower() for w in rules.get("my_data_only", [])),
    }
    blob = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def save_dataset_signature(signature, num_classes, words):
    """
    Persist signature alongside processed data so train.py can stamp it
    into the checkpoint, and realtime can compare without re-running merge.
    """
    sig_path = PROCESSED_DIR / "dataset_signature.json"
    with open(sig_path, "w", encoding="utf-8") as f:
        json.dump({
            "signature": signature,
            "num_classes": num_classes,
            "words": sorted(words),
        }, f, ensure_ascii=False, indent=2)
    logger.info(f"📌 Dataset signature: {signature} ({num_classes} classes)")


# ============================================================
# DATA LOADING
# ============================================================

def load_my_data():
    """Load your recorded data and its label mapping."""
    my_X_path = MY_DATA_DIR / "X_my_data.npy"
    my_y_path = MY_DATA_DIR / "y_my_data.npy"
    my_mapping_path = MY_DATA_DIR / "my_label_mapping.json"

    if not my_X_path.exists():
        logger.warning("No my_data found.")
        return None, None, None

    my_X = np.load(my_X_path)
    my_y = np.load(my_y_path)

    with open(my_mapping_path, "r", encoding="utf-8") as f:
        my_mapping = json.load(f)
    my_idx_to_word = {int(k): v for k, v in my_mapping["idx_to_word"].items()}

    logger.info(f"my_data: {my_X.shape} ({len(my_idx_to_word)} words)")
    return my_X, my_y, my_idx_to_word


def load_wlasl_data():
    """Load original WLASL data and its label mapping."""
    wlasl_X_path = PROCESSED_DIR / "X_data_original.npy"
    wlasl_y_path = PROCESSED_DIR / "y_data_original.npy"
    wlasl_mapping_path = PROCESSED_DIR / "label_mapping_original.json"

    # First-time merge: backup current as original
    if not wlasl_X_path.exists():
        current_X = PROCESSED_DIR / "X_data.npy"
        current_y = PROCESSED_DIR / "y_data.npy"
        current_mapping = PROCESSED_DIR / "label_mapping.json"

        if current_X.exists():
            logger.info("First merge — backing up WLASL data as 'original'...")
            np.save(wlasl_X_path, np.load(current_X))
            np.save(wlasl_y_path, np.load(current_y))
            if current_mapping.exists():
                with open(current_mapping, "r", encoding="utf-8") as f:
                    mapping = json.load(f)
                with open(wlasl_mapping_path, "w", encoding="utf-8") as f:
                    json.dump(mapping, f, ensure_ascii=False, indent=2)
            logger.info(f"✅ Backed up to {wlasl_X_path}")
        else:
            logger.warning("No WLASL data found. Will use only my_data.")
            return None, None, None

    wlasl_X = np.load(wlasl_X_path)
    wlasl_y = np.load(wlasl_y_path)

    wlasl_idx_to_word = {}
    if wlasl_mapping_path.exists():
        with open(wlasl_mapping_path, "r", encoding="utf-8") as f:
            mapping = json.load(f)
        wlasl_idx_to_word = {int(k): v for k, v in mapping["idx_to_word"].items()}

    logger.info(f"WLASL: {wlasl_X.shape} ({len(wlasl_idx_to_word)} words)")
    return wlasl_X, wlasl_y, wlasl_idx_to_word


# ============================================================
# SELF-HEALING (auto-resolve rule conflicts)
# ============================================================

def auto_resolve_conflicts(rules):
    """
    Detect and fix inconsistencies in word_rules.json.
    Returns (rules, changes_log).
    """
    changes = []

    # --- Conflict 1: word has my_data clips but is blacklisted ---
    if MY_DATA_DIR.exists():
        for d in MY_DATA_DIR.iterdir():
            if d.is_dir() and d.name != "__pycache__":
                if not any(d.glob("*.npy")):
                    continue
                name = d.name.lower()
                blacklisted = [w for w in rules["removed"] if w.lower() == name]
                if blacklisted:
                    rules["removed"] = [
                        w for w in rules["removed"] if w.lower() != name
                    ]
                    changes.append(
                        f"♻️  Auto-restored '{d.name}' "
                        f"(blacklisted but has clips — user clearly wants it)"
                    )

    # --- Conflict 2: rename target is blacklisted ---
    for old, new in list(rules["renames"].items()):
        if any(w.lower() == new.lower() for w in rules["removed"]):
            del rules["renames"][old]
            changes.append(
                f"⚠️  Dropped rename '{old}'→'{new}' (target is blacklisted)"
            )

    # --- Conflict 3: my_data_only flag for word with no clips ---
    valid_my_only = []
    for w in rules["my_data_only"]:
        word_dir = MY_DATA_DIR / w.lower()
        if word_dir.exists() and any(word_dir.glob("*.npy")):
            valid_my_only.append(w)
        else:
            changes.append(
                f"⚠️  Dropped my_data_only['{w}'] (no clips exist)"
            )
    rules["my_data_only"] = valid_my_only

    # --- Conflict 4: rename source equals rename target (no-op) ---
    rules["renames"] = {
        k: v for k, v in rules["renames"].items()
        if k.lower() != v.lower()
    }

    # --- Conflict 5: dedupe blacklist (case-insensitive) ---
    seen_lower = set()
    deduped = []
    for w in rules["removed"]:
        if w.lower() not in seen_lower:
            seen_lower.add(w.lower())
            deduped.append(w.lower())
    rules["removed"] = deduped

    if changes:
        save_rules(rules)

    return rules, changes


# ============================================================
# RULES REPORT
# ============================================================

def print_rules_report(rules):
    """Show the user exactly what rules will be applied."""
    print()
    print("  📜 ACTIVE RULES")
    print(f"  {'─' * 65}")

    if not (rules["removed"] or rules["renames"] or rules["my_data_only"]):
        print("  (no rules — straight merge of WLASL + my_data)")
        print()
        return

    if rules["removed"]:
        print(f"  🚫 Removed ({len(rules['removed'])}):")
        for w in sorted(rules["removed"]):
            print(f"     • {w}")

    if rules["renames"]:
        print(f"  ✏️  Renames ({len(rules['renames'])}):")
        for old, new in sorted(rules["renames"].items()):
            chain = resolve_name(old, rules["renames"])
            arrow = f"{old} → {new}"
            if chain != new:
                arrow += f" → ... → {chain}"
            print(f"     • {arrow}")

    if rules["my_data_only"]:
        print(f"  📌 My-data-only ({len(rules['my_data_only'])}):")
        for w in sorted(rules["my_data_only"]):
            print(f"     • {w}  (WLASL clips dropped, only your recordings used)")

    print()


# ============================================================
# MERGE
# ============================================================

def merge_datasets():
    """Smart merge that honors all word rules. Returns True on success."""

    print()
    print("=" * 70)
    print("  🔀 MERGING DATASETS")
    print("=" * 70)
    print()

    # ---- Load rules + self-heal ----
    rules = load_rules()
    rules, healing_log = auto_resolve_conflicts(rules)

    if healing_log:
        print("  🔧 Self-healed inconsistencies:")
        for msg in healing_log:
            print(f"     {msg}")
        print()

    print_rules_report(rules)

    removed_lower = {w.lower() for w in rules["removed"]}
    my_only_lower = {w.lower() for w in rules["my_data_only"]}

    # ---- Load both datasets ----
    my_X, my_y, my_idx_to_word = load_my_data()
    wlasl_X, wlasl_y, wlasl_idx_to_word = load_wlasl_data()

    if my_X is None and wlasl_X is None:
        logger.error("❌ No data sources found. Cannot train.")
        return False

    # ---- Apply renames to label mappings ----
    def remap_labels(idx_to_word):
        if not idx_to_word:
            return {}
        return {k: resolve_name(v, rules["renames"]) for k, v in idx_to_word.items()}

    wlasl_idx_to_word_resolved = remap_labels(wlasl_idx_to_word) if wlasl_idx_to_word else {}
    my_idx_to_word_resolved = remap_labels(my_idx_to_word) if my_idx_to_word else {}

    # ---- Build unified vocabulary ----
    all_words = set()
    if wlasl_idx_to_word_resolved:
        for w in wlasl_idx_to_word_resolved.values():
            if w.lower() not in removed_lower:
                all_words.add(w)
    if my_idx_to_word_resolved:
        for w in my_idx_to_word_resolved.values():
            if w.lower() not in removed_lower:
                all_words.add(w)

    all_words_sorted = sorted(all_words)
    unified_word_to_idx = {w: i for i, w in enumerate(all_words_sorted)}
    num_classes = len(all_words_sorted)

    # ---- Safety: 0/1 class abort ----
    if num_classes == 0:
        print()
        print("=" * 70)
        print("  ❌ ABORT: 0 classes after applying rules!")
        print("=" * 70)
        print()
        print("  The merge would produce an empty dataset. Possible causes:")
        print("    • All words are blacklisted")
        print("    • my_data is empty AND no WLASL backup exists")
        print()
        print("  Fixes:")
        print("    • Restore some words: `[M] → [U] <#>` in data_collector")
        print("    • Record new clips:   python sign_to_arabic/data_collector.py")
        print()
        return False

    if num_classes < 2:
        print()
        print("=" * 70)
        print(f"  ❌ ABORT: Only {num_classes} class(es) — need at least 2 to train.")
        print("=" * 70)
        print()
        return False

    logger.info(f"Unified vocabulary: {num_classes} words")
    logger.info(f"Words: {all_words_sorted}")

    merged_X_list = []
    merged_y_list = []

    # ---- Remap WLASL samples ----
    wlasl_kept, wlasl_dropped_removed, wlasl_dropped_my_only = 0, 0, 0
    if wlasl_X is not None and wlasl_idx_to_word:
        wlasl_y_remapped = np.full(len(wlasl_y), -1, dtype=np.int64)
        for i in range(len(wlasl_X)):
            old_label = int(wlasl_y[i])
            raw_word = wlasl_idx_to_word.get(old_label)
            if not raw_word:
                continue
            word = resolve_name(raw_word, rules["renames"])
            wl = word.lower()
            if wl in removed_lower:
                wlasl_dropped_removed += 1
                continue
            if wl in my_only_lower:
                wlasl_dropped_my_only += 1
                continue
            if word in unified_word_to_idx:
                wlasl_y_remapped[i] = unified_word_to_idx[word]

        valid = wlasl_y_remapped >= 0
        if valid.any():
            merged_X_list.append(wlasl_X[valid])
            merged_y_list.append(wlasl_y_remapped[valid])
        wlasl_kept = int(valid.sum())

    # ---- Remap my_data samples ----
    my_kept, my_dropped = 0, 0
    if my_X is not None and my_idx_to_word:
        my_y_remapped = np.full(len(my_y), -1, dtype=np.int64)
        for i in range(len(my_X)):
            old_label = int(my_y[i])
            raw_word = my_idx_to_word.get(old_label)
            if not raw_word:
                continue
            word = resolve_name(raw_word, rules["renames"])
            wl = word.lower()
            if wl in removed_lower:
                my_dropped += 1
                continue
            if word in unified_word_to_idx:
                my_y_remapped[i] = unified_word_to_idx[word]

        valid = my_y_remapped >= 0
        if valid.any():
            merged_X_list.append(my_X[valid])
            merged_y_list.append(my_y_remapped[valid])
        my_kept = int(valid.sum())

    if not merged_X_list:
        logger.error("❌ Merge produced 0 samples!")
        return False

    merged_X = np.concatenate(merged_X_list, axis=0)
    merged_y = np.concatenate(merged_y_list, axis=0)

    # ---- Shape sanity ----
    expected_shape = (SEQUENCE_LENGTH, FEATURE_DIM)
    if merged_X.shape[1:] != expected_shape:
        logger.error(
            f"❌ Shape mismatch: got {merged_X.shape[1:]}, expected {expected_shape}"
        )
        return False

    logger.info(
        f"WLASL: kept {wlasl_kept}, dropped {wlasl_dropped_removed} (removed) "
        f"+ {wlasl_dropped_my_only} (my_data_only)"
    )
    logger.info(f"my_data: kept {my_kept}, dropped {my_dropped} (removed)")
    logger.info(f"Merged dataset: {merged_X.shape}")

    # ---- Class balance check ----
    unique, counts = np.unique(merged_y, return_counts=True)
    tiny_classes = []
    for cls_idx, cnt in zip(unique, counts):
        if cnt < 5:
            tiny_classes.append((all_words_sorted[cls_idx], cnt))

    if tiny_classes:
        print()
        print(f"  ⚠️  WARNING: {len(tiny_classes)} class(es) have <5 samples:")
        for w, c in tiny_classes:
            print(f"     • {w}: {c} samples")
        print(f"     These will be hard to learn. Consider recording more clips.")
        print()

    # ---- Save merged data ----
    np.save(PROCESSED_DIR / "X_data.npy", merged_X)
    np.save(PROCESSED_DIR / "y_data.npy", merged_y)

    # ---- Build + save unified mapping ----
    vocab = load_vocabulary(VOCABULARY_FILE) if VOCABULARY_FILE.exists() else None
    word_translations = {}
    for w in all_words_sorted:
        ar = ""
        if vocab:
            ar = english_to_arabic(w, vocab) or ""
        word_translations[w] = ar

    mapping = {
        "word_to_idx": unified_word_to_idx,
        "idx_to_word": {str(i): w for w, i in unified_word_to_idx.items()},
        "num_classes": num_classes,
        "word_translations": word_translations,
    }
    with open(PROCESSED_DIR / "label_mapping.json", "w", encoding="utf-8") as f:
        json.dump(mapping, f, ensure_ascii=False, indent=2)

    # ---- Save dataset signature ----
    signature = compute_dataset_signature(all_words_sorted, rules)
    save_dataset_signature(signature, num_classes, all_words_sorted)

    # ---- Summary ----
    print()
    print("  📊 MERGE SUMMARY")
    print(f"  {'─' * 65}")
    print(f"  Total samples  : {merged_X.shape[0]}")
    print(f"  Total words    : {num_classes}")
    print(f"  Data shape     : {merged_X.shape}")
    print(f"  Signature      : {signature}")
    print()
    print(f"  {'Word':<18} {'Arabic':<15} {'Samples':>8} {'Source':<15}")
    print(f"  {'─'*18} {'─'*15} {'─'*8} {'─'*15}")

    for word in all_words_sorted:
        idx = unified_word_to_idx[word]
        count = int(np.sum(merged_y == idx))
        ar = word_translations.get(word, "—") or "—"
        if word.lower() in my_only_lower:
            src = "my_data only"
        elif my_idx_to_word_resolved and word in my_idx_to_word_resolved.values():
            if wlasl_idx_to_word_resolved and word in wlasl_idx_to_word_resolved.values():
                src = "WLASL + mine"
            else:
                src = "my_data"
        else:
            src = "WLASL"
        print(f"  {word:<18} {ar:<15} {count:>8} {src:<15}")

    print()
    return True


# ============================================================
# AUTO TRAIN / EVALUATE
# ============================================================

def auto_retrain(skip_prompt=False):
    """Run training. Returns True on success."""
    print()
    print("=" * 70)
    print("  🏋️  TRAINING")
    print("=" * 70)
    print()

    if not skip_prompt:
        retrain = input("  Start training now? (y/n): ").strip().lower()
        if retrain != "y":
            print()
            print("  Skipped. Run later: python train.py")
            print()
            return False

    print()
    print("  Starting training...")
    print()

    try:
        from train import train
        train()
        return True
    except Exception as e:
        logger.error(f"Training failed: {e}")
        print()
        print(f"  ❌ Training failed: {e}")
        print("  Try manually: python train.py")
        return False


def auto_evaluate(skip_prompt=False):
    """Run evaluation."""
    print()
    if not skip_prompt:
        eval_now = input("  Run evaluation? (y/n): ").strip().lower()
        if eval_now != "y":
            print()
            print("  Skipped. Run later: python evaluate.py")
            print()
            return False

    try:
        from evaluate import evaluate
        evaluate()
        return True
    except Exception as e:
        logger.error(f"Evaluation failed: {e}")
        print(f"  ❌ Evaluation failed: {e}")
        print("  Try manually: python evaluate.py")
        return False


# ============================================================
# MAIN
# ============================================================

def main(auto=False):
    """
    Full retrain pipeline: merge → train → evaluate.

    Args:
        auto: if True, skip confirmation prompts (used by data_collector
              auto-retrain flow).
    """
    print()
    print("=" * 70)
    print("  🔄 RETRAIN WITH YOUR DATA")
    print("=" * 70)
    print()
    print("  Pipeline:")
    print("    1. Apply word rules (delete / rename / my_data_only)")
    print("    2. Self-heal inconsistencies")
    print("    3. Merge WLASL + my_data")
    print("    4. Compute dataset signature (for stale-model detection)")
    print("    5. Train model")
    print("    6. Evaluate")
    print()

    # ---- Show what we have ----
    my_mapping_path = MY_DATA_DIR / "my_label_mapping.json"
    if my_mapping_path.exists():
        with open(my_mapping_path, "r", encoding="utf-8") as f:
            my_mapping = json.load(f)
        my_words = list(my_mapping["word_to_idx"].keys())
        if my_words:
            print(f"  Your recorded words ({len(my_words)}):")
            for w in my_words:
                ar = my_mapping.get("word_translations", {}).get(w, "—") or "—"
                print(f"    • {w} → {ar}")
            print()

    if not auto:
        confirm = input("  Continue? (y/n): ").strip().lower()
        if confirm != "y":
            print("  Cancelled.")
            return False

    # ---- Step 1-4: Merge ----
    if not merge_datasets():
        print("  ❌ Merge failed — aborting.")
        return False

    # ---- Step 5: Train ----
    if not auto_retrain(skip_prompt=auto):
        return False

    # ---- Step 6: Evaluate ----
    auto_evaluate(skip_prompt=auto)

    # ---- Done ----
    print()
    print("=" * 70)
    print("  ✅ ALL DONE!")
    print("=" * 70)
    print()
    print("  Test it:  python sign_to_arabic/realtime_recognizer.py")
    print()
    return True


if __name__ == "__main__":
    main(auto=False)