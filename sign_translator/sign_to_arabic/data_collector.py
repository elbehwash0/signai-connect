# sign_to_arabic/data_collector.py

"""
Record your own sign language training data using webcam.
v5.0 — Real delete/rename/re-clip + on-screen UI

Key features:
  • Choose existing project words (with Arabic)
  • Add NEW custom words with auto-translation
  • Verify Arabic translations online
  • Smart quality checks with retry/redo
  • Camera never freezes — all prompts on-screen
  • Real DELETE / RENAME / RE-CLIP that propagate to:
      - my_data folder
      - vocabulary.json
      - WLASL label remapping (via word_rules.json)
      - retrain pipeline

Usage:
    python sign_to_arabic/data_collector.py
"""

import cv2
import numpy as np
import time
import json
from pathlib import Path
from collections import deque

import sys
sys.path.append(str(Path(__file__).parent.parent))

from config.settings import (
    SEQUENCE_LENGTH,
    FEATURE_DIM,
    PROCESSED_DIR,
    CAMERA_INDEX,
    VOCABULARY_FILE,
)
from data.preprocessing.pose_extractor import PoseExtractor
from utils.helpers import setup_logger, load_vocabulary, english_to_arabic
from sign_to_arabic.word_manager import (
    delete_word as wm_delete_word,
    rename_word as wm_rename_word,
    mark_my_data_only,
    restore_word,
    list_all_words,
    load_rules,
    print_status,
)

# Module-level "dirty flag" — set to True whenever something changes
# that would require retraining (delete, rename, re-clip, new clips).
_PIPELINE_DIRTY = False


def _mark_dirty():
    global _PIPELINE_DIRTY
    _PIPELINE_DIRTY = True


def _offer_retrain(force_prompt=False):
    """
    Ask the user if they want to run retrain now.
    Only prompts if pipeline is dirty (unless force_prompt=True).
    """
    global _PIPELINE_DIRTY

    if not _PIPELINE_DIRTY and not force_prompt:
        return False

    print()
    print("  💡 Pipeline changes detected — model is now out of sync.")
    choice = input("  🔄 Run retrain now? (y/n): ").strip().lower()
    if choice != "y":
        print("  ℹ️  Skipped. Run later: python sign_to_arabic/retrain_with_my_data.py")
        return False

    print()
    print("  🚀 Starting retrain...")
    print()

    try:
        # Build my_data dataset first if any clips exist
        if MY_DATA_DIR.exists() and any(
            d.is_dir() and any(d.glob("*.npy"))
            for d in MY_DATA_DIR.iterdir()
            if d.name != "__pycache__"
        ):
            build_my_dataset()

        # Run the retrain pipeline
        from sign_to_arabic.retrain_with_my_data import merge_datasets
        from train import train

        if merge_datasets():
            print()
            print("  🏋️  Training...")
            train()
            _PIPELINE_DIRTY = False
            print()
            print("  ✅ Retrain complete!")
            return True
        else:
            print("  ❌ Merge failed — retrain skipped.")
            return False

    except Exception as e:
        logger.error(f"Auto-retrain failed: {e}")
        print(f"  ❌ Auto-retrain failed: {e}")
        print("  Run manually: python sign_to_arabic/retrain_with_my_data.py")
        return False

logger = setup_logger("DataCollector")

MY_DATA_DIR = PROCESSED_DIR / "my_data"


# ============================================================
# ON-SCREEN PROMPT (Fixes "Not Responding")
# ============================================================

def cv2_prompt(cap, extractor, title, options, default_key=None, timeout=None):
    """
    Show an on-screen prompt using OpenCV while keeping camera alive.
    """
    start_time = time.time()

    while True:
        ret, frame = cap.read()
        if not ret:
            return default_key or list(options.keys())[0]

        frame = cv2.flip(frame, 1)

        if extractor:
            annotated = extractor.draw_landmarks_only(frame)
        else:
            annotated = frame.copy()

        h, w = annotated.shape[:2]

        # Dark overlay
        overlay = annotated.copy()
        cv2.rectangle(overlay, (0, 0), (w, h), (0, 0, 0), -1)
        cv2.addWeighted(overlay, 0.6, annotated, 0.4, 0, annotated)

        # Title box
        box_x, box_y = w // 2 - 250, h // 2 - 100
        box_w, box_h = 500, 200 + len(options) * 35
        cv2.rectangle(annotated, (box_x, box_y),
                       (box_x + box_w, box_y + box_h), (40, 40, 50), -1)
        cv2.rectangle(annotated, (box_x, box_y),
                       (box_x + box_w, box_y + box_h), (100, 100, 120), 2)

        cv2.putText(annotated, title,
                     (box_x + 20, box_y + 40),
                     cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)

        for i, (key, desc) in enumerate(options.items()):
            y_pos = box_y + 80 + i * 35
            color = (200, 200, 200)
            if key == default_key:
                color = (0, 255, 0)
                desc += " (default)"
            cv2.putText(annotated,
                         f"[{key.upper()}] {desc}",
                         (box_x + 30, y_pos),
                         cv2.FONT_HERSHEY_SIMPLEX, 0.6, color, 1)

        if timeout and default_key:
            elapsed = time.time() - start_time
            remaining = max(0, timeout - elapsed)
            cv2.putText(annotated,
                         f"Auto-select in {remaining:.0f}s...",
                         (box_x + 20, box_y + box_h - 20),
                         cv2.FONT_HERSHEY_SIMPLEX, 0.5, (150, 150, 150), 1)
            if elapsed >= timeout:
                return default_key

        cv2.imshow("Data Collector", annotated)
        key = cv2.waitKey(1) & 0xFF

        if key != 255:
            pressed = chr(key).lower() if key < 128 else ""
            if pressed in options:
                return pressed

        try:
            if cv2.getWindowProperty("Data Collector", cv2.WND_PROP_VISIBLE) < 1:
                return "q"
        except cv2.error:
            return "q"


def cv2_message(cap, extractor, message, duration=1.5, color=(0, 255, 0)):
    """Show a brief on-screen message while keeping camera alive."""
    start_time = time.time()
    while time.time() - start_time < duration:
        ret, frame = cap.read()
        if not ret:
            break
        frame = cv2.flip(frame, 1)
        annotated = extractor.draw_landmarks_only(frame) if extractor else frame.copy()
        h, w = annotated.shape[:2]

        cv2.rectangle(annotated, (w // 2 - 250, h // 2 - 30),
                       (w // 2 + 250, h // 2 + 30), (0, 0, 0), -1)
        cv2.rectangle(annotated, (w // 2 - 250, h // 2 - 30),
                       (w // 2 + 250, h // 2 + 30), color, 2)

        text_size = cv2.getTextSize(message, cv2.FONT_HERSHEY_SIMPLEX, 0.8, 2)[0]
        text_x = w // 2 - text_size[0] // 2
        cv2.putText(annotated, message,
                     (text_x, h // 2 + 8),
                     cv2.FONT_HERSHEY_SIMPLEX, 0.8, color, 2)

        cv2.imshow("Data Collector", annotated)
        cv2.waitKey(1)


def cv2_transition(cap, extractor, word_info, word_num, total_words, duration=2.0):
    """Show a transition screen between words while keeping camera alive."""
    word = word_info["english"]
    arabic = word_info["arabic"]
    start_time = time.time()

    while time.time() - start_time < duration:
        ret, frame = cap.read()
        if not ret:
            break
        frame = cv2.flip(frame, 1)
        annotated = extractor.draw_landmarks_only(frame) if extractor else frame.copy()
        h, w = annotated.shape[:2]

        overlay = annotated.copy()
        cv2.rectangle(overlay, (0, 0), (w, h), (0, 0, 0), -1)
        cv2.addWeighted(overlay, 0.5, annotated, 0.5, 0, annotated)

        cv2.putText(annotated, "NEXT WORD",
                     (w // 2 - 80, h // 2 - 60),
                     cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 255, 255), 2)
        cv2.putText(annotated, f"{word_num}/{total_words}: {word}",
                     (w // 2 - 120, h // 2 - 10),
                     cv2.FONT_HERSHEY_SIMPLEX, 1.0, (255, 255, 255), 2)
        cv2.putText(annotated, arabic,
                     (w // 2 - 60, h // 2 + 40),
                     cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 200, 255), 2)

        remaining = max(0, duration - (time.time() - start_time))
        cv2.putText(annotated, f"Starting in {remaining:.0f}s...",
                     (w // 2 - 90, h // 2 + 80),
                     cv2.FONT_HERSHEY_SIMPLEX, 0.6, (150, 150, 150), 1)

        cv2.imshow("Data Collector", annotated)
        key = cv2.waitKey(1) & 0xFF
        if key != 255:
            break


# ============================================================
# ONLINE TRANSLATION
# ============================================================

_translator = None
_online_available = None


def check_internet():
    global _online_available
    if _online_available is not None:
        return _online_available
    try:
        import socket
        socket.setdefaulttimeout(3)
        socket.socket(socket.AF_INET, socket.SOCK_STREAM).connect(("8.8.8.8", 53))
        _online_available = True
        return True
    except (socket.error, OSError):
        _online_available = False
        return False


def get_translator():
    global _translator
    if _translator is not None:
        return _translator
    try:
        from deep_translator import GoogleTranslator
        _translator = GoogleTranslator(source="en", target="ar")
        _translator.translate("hello")
        logger.info("✅ Google Translate connected!")
        return _translator
    except ImportError:
        try:
            from googletrans import Translator
            _translator = Translator()
            _translator.translate("hello", dest="ar")
            logger.info("✅ googletrans connected!")
            return _translator
        except ImportError:
            logger.warning("No translation library. pip install deep-translator")
            return None
    except Exception as e:
        logger.warning(f"Translation unavailable: {e}")
        return None


def translate_online(english_word, direction="en_to_ar"):
    if not check_internet():
        return None
    translator = get_translator()
    if translator is None:
        return None
    try:
        if hasattr(translator, 'source'):
            from deep_translator import GoogleTranslator
            src, tgt = ("en", "ar") if direction == "en_to_ar" else ("ar", "en")
            return GoogleTranslator(source=src, target=tgt).translate(english_word)
        else:
            dest = "ar" if direction == "en_to_ar" else "en"
            result = translator.translate(english_word, dest=dest)
            return result.text if result else None
    except Exception as e:
        logger.warning(f"Translation failed for '{english_word}': {e}")
        return None


def auto_translate_word(english_word):
    if VOCABULARY_FILE.exists():
        vocab = load_vocabulary(VOCABULARY_FILE)
        local = english_to_arabic(english_word, vocab)
        if local:
            return local, "vocabulary"
    if check_internet():
        print(f"  🌐 Translating '{english_word}'...")
        online = translate_online(english_word, "en_to_ar")
        if online:
            print(f"  🌐 Result: {english_word} → {online}")
            return online, "google"
    print(f"  ⚠️  No translation for '{english_word}'")
    arabic = input(f"  ✍️  Type Arabic: ").strip()
    return (arabic, "manual") if arabic else (english_word, "none")


# ============================================================
# WORD DISCOVERY
# ============================================================

def get_existing_words():
    """Build the list of all known words across sources, applying rules."""
    rules = load_rules()
    removed_lower = {w.lower() for w in rules["removed"]}

    words = []
    seen = set()

    # Trained words
    mapping_path = PROCESSED_DIR / "label_mapping.json"
    trained_words = []
    if mapping_path.exists():
        with open(mapping_path, "r", encoding="utf-8") as f:
            mapping = json.load(f)
        trained_words = list(mapping["word_to_idx"].keys())

    # Recorded clips
    recorded_words = []
    if MY_DATA_DIR.exists():
        for word_dir in MY_DATA_DIR.iterdir():
            if word_dir.is_dir() and word_dir.name != "__pycache__":
                clips = list(word_dir.glob("*.npy"))
                if clips:
                    recorded_words.append((word_dir.name, len(clips)))

    vocab = load_vocabulary(VOCABULARY_FILE) if VOCABULARY_FILE.exists() else None

    for w in trained_words:
        if w.lower() in removed_lower:
            continue
        arabic = (english_to_arabic(w, vocab) if vocab else "") or ""
        words.append({
            "english": w, "arabic": arabic, "source": "trained",
            "recorded_clips": 0,
        })
        seen.add(w.lower())

    recorded_dict = {n.lower(): c for n, c in recorded_words}
    for entry in words:
        entry["recorded_clips"] = recorded_dict.get(entry["english"].lower(), 0)

    for name, count in recorded_words:
        if name.lower() in seen or name.lower() in removed_lower:
            continue
        arabic = (english_to_arabic(name, vocab) if vocab else "") or ""
        words.append({
            "english": name, "arabic": arabic, "source": "recorded_only",
            "recorded_clips": count,
        })
        seen.add(name.lower())

    return words, vocab


def display_word_menu(existing_words):
    rules = load_rules()
    my_only = {w.lower() for w in rules["my_data_only"]}

    print()
    print("=" * 78)
    print("  📋 AVAILABLE WORDS")
    print("=" * 78)
    print()
    print(f"  {'#':>4}  {'English':<15} {'Arabic':<15} {'Status':<22} {'Clips':>6} {'Flags':<12}")
    print(f"  {'─'*4}  {'─'*15} {'─'*15} {'─'*22} {'─'*6} {'─'*12}")

    for i, word in enumerate(existing_words):
        status = "✅ Trained" if word["source"] == "trained" else "📹 Recorded"
        clips_str = str(word["recorded_clips"]) if word["recorded_clips"] > 0 else "-"
        arabic = word["arabic"] if word["arabic"] else "—"
        flags = "📌 my-only" if word["english"].lower() in my_only else ""
        print(f"  {i+1:>4}. {word['english']:<15} {arabic:<15} "
              f"{status:<22} {clips_str:>6} {flags:<12}")

    print(f"\n  Total: {len(existing_words)} words | "
          f"{'🌐 Online' if check_internet() else '📴 Offline'}")
    print()


def parse_number_selection(text, max_num):
    indices = set()
    try:
        for part in text.replace(" ", "").split(","):
            if "-" in part:
                s, e = part.split("-", 1)
                for i in range(int(s), int(e) + 1):
                    if 1 <= i <= max_num:
                        indices.add(i - 1)
            else:
                n = int(part)
                if 1 <= n <= max_num:
                    indices.add(n - 1)
        return sorted(indices) if indices else None
    except (ValueError, TypeError):
        return None


def ask_clip_count():
    print("\n  Clips per word? [5]Quick [10]Normal [15]Recommended⭐ [20]Extra")
    choice = input("  (default 15): ").strip()
    if not choice:
        return 15
    try:
        num = int(choice)
        if num < 1:
            return None
        if num > 50:
            if input(f"  {num} clips, sure? (y/n): ").strip().lower() != "y":
                return None
        return num
    except ValueError:
        return None


def add_new_word(existing_words, vocab):
    print("\n  ── Add New Word ──\n")
    english = input("  English word: ").strip().lower()
    if not english:
        return None

    # Check if this word is in blacklist — auto-restore
    from sign_to_arabic.word_manager import auto_restore_if_blacklisted, load_rules
    rules = load_rules()
    was_blacklisted = any(w.lower() == english for w in rules["removed"])

    # Auto-restore if previously deleted (moved BEFORE duplicate check)
    if was_blacklisted:
        auto_restore_if_blacklisted(english)
        print(f"  ♻️  '{english}' was previously deleted — auto-restored.")

    if english in [w["english"].lower() for w in existing_words]:
        print(f"  ⚠️  '{english}' already exists!")
        return None

    arabic, source = auto_translate_word(english)

    if source in ("vocabulary", "google"):
        print(f"\n  Found ({source}): {english} → {arabic}")
        print(f"    [Y] Accept | [N] Type own | [C] Cancel")
        c = input("  Choice: ").strip().lower()
        if c == "n":
            custom = input("  Arabic: ").strip()
            if custom:
                arabic = custom
        elif c == "c":
            return None

    print(f"\n  📝 {english} → {arabic}")
    if input("  Confirm? (y/n): ").strip().lower() != "y":
        return None

    clips = ask_clip_count() or 15
    return {
        "english": english,
        "arabic": arabic,
        "clips_to_record": clips,
        "existing_clips": 0,
        "is_new": True
    }


# ============================================================
# MANAGE WORDS MENU (delete / rename / re-clip)
# ============================================================

def manage_words_menu():
    """
    Real delete / rename / re-clip menu.
    Operations are applied to disk through word_manager.
    Supports bulk operations (e.g. 'D 1,3,5' or 'D 1-5' or 'D all').
    """
    while True:
        info = list_all_words()
        rules = load_rules()
        removed_lower = {w.lower() for w in rules["removed"]}
        my_only_lower = {w.lower() for w in rules["my_data_only"]}

        words = sorted(info.keys())

        print()
        print("=" * 78)
        print("  🛠️  MANAGE WORDS  (changes apply to disk immediately)")
        print("=" * 78)
        print(f"  {'#':>3} {'Word':<18} {'Trained':>8} {'WLASL':>7} {'MyClips':>8}  {'Flags':<25}")
        print(f"  {'─'*3} {'─'*18} {'─'*8} {'─'*7} {'─'*8}  {'─'*25}")

        for i, w in enumerate(words):
            e = info[w]
            t = "✓" if e.get("trained") else ""
            wl = "✓" if e.get("in_wlasl") else ""
            mc = e.get("my_clips", "") or ""
            flags = []
            if w.lower() in removed_lower:
                flags.append("🚫 REMOVED")
            if w.lower() in my_only_lower:
                flags.append("📌 my-only")
            if e.get("renamed_to"):
                flags.append(f"→ {e['renamed_to']}")
            print(f"  {i+1:>3} {w:<18} {t:>8} {wl:>7} {str(mc):>8}  {' '.join(flags):<25}")

        print()
        print("  Commands (use #, comma list, range, or 'all'):")
        print("    D <#>     Delete word(s)        e.g.  D 3   |  D 1,3,5  |  D 1-5  |  D all")
        print("    O <#>     Toggle my_data_only   e.g.  O 1,2,3")
        print("    C <#>     Clear my recorded clips")
        print("    U <#>     Un-remove (restore from blacklist)")
        print("    E <#>     Edit / rename a word  (single word only)")
        print("    L         List status table again")
        print("    B         Back to main menu")
        print()

        cmd = input("  > ").strip()
        if not cmd:
            continue

        parts = cmd.split(maxsplit=1)
        action = parts[0].upper()

        if action == "B":
            # Offer retrain on the way out if changes were made
            _offer_retrain()
            return
        if action == "L":
            continue

        if action not in ("D", "E", "O", "C", "U"):
            print("  ⚠️  Unknown command")
            continue

        if len(parts) < 2:
            print("  ⚠️  Need a number or 'all', e.g. 'D 3' or 'D all'")
            continue

        # ---- Resolve target list ----
        arg = parts[1].strip().lower()

        if arg == "all":
            targets = list(words)
        else:
            indices = parse_number_selection(arg, len(words))
            if not indices:
                print("  ⚠️  Invalid selection")
                continue
            targets = [words[i] for i in indices]

        if not targets:
            print("  ⚠️  No words matched")
            continue

        # ---- Rename: only allow single target ----
        if action == "E" and len(targets) > 1:
            print("  ⚠️  Rename works on a single word only.")
            continue

        # ---- DELETE (bulk supported) ----
        if action == "D":
            if "all" in arg or len(targets) > 5:
                    # Check for clips not yet in trained model
                    trained_words = set()
                    mapping_path = PROCESSED_DIR / "label_mapping.json"
                    if mapping_path.exists():
                        with open(mapping_path, "r", encoding="utf-8") as f:
                            trained_words = set(json.load(f).get("word_to_idx", {}).keys())
                    
                    unsaved = []
                    for t in targets:
                        word_dir = MY_DATA_DIR / t
                        if word_dir.exists() and any(word_dir.glob("*.npy")):
                            if t not in trained_words:
                                unsaved.append(t)
                    
                    if unsaved:
                        print()
                        print(f"  ⚠️  WARNING: {len(unsaved)} word(s) have RECORDED CLIPS "
                            f"that were never trained:")
                        for u in unsaved:
                            print(f"     • {u}")
                        print(f"  These clips will be PERMANENTLY DELETED.")
                        proceed = input("  Continue anyway? (yes/no): ").strip().lower()
                        if proceed != "yes":
                            print("  Cancelled.")
                            continue
            print(f"\n  ⚠️  About to delete {len(targets)} word(s):")
            for t in targets:
                print(f"     • {t}")
            print()
            if len(targets) == 1:
                confirm = input(f"  Type '{targets[0]}' to confirm: ").strip().lower()
                ok = (confirm == targets[0].lower())
            else:
                confirm = input(f"  Type 'DELETE {len(targets)}' to confirm: ").strip()
                ok = (confirm == f"DELETE {len(targets)}")

            if not ok:
                print("  Cancelled.")
                continue

            total_clips = 0
            for t in targets:
                report = wm_delete_word(t)
                total_clips += report["clips_deleted"]
                print(f"  ✅ Deleted '{t}' "
                      f"({report['clips_deleted']} clips, "
                      f"vocab={report['vocab_removed']})")
            print(f"\n  🗑️  Total: {len(targets)} words, {total_clips} clips removed.")
            _mark_dirty()

        # ---- RENAME (single target) ----
        elif action == "E":
            target = targets[0]
            new = input(f"  Rename '{target}' → ").strip().lower()
            if not new or new == target.lower():
                print("  Cancelled.")
                continue
            wm_rename_word(target, new)
            print(f"  ✅ Renamed '{target}' → '{new}'")
            _mark_dirty()

        # ---- TOGGLE MY-DATA-ONLY (bulk supported) ----
        elif action == "O":
            for t in targets:
                now_on = t.lower() not in my_only_lower
                mark_my_data_only(t, enabled=now_on)
                state = "ENABLED" if now_on else "DISABLED"
                print(f"  ✅ my_data_only[{t}] = {state}")
            _mark_dirty()

        # ---- CLEAR MY CLIPS (bulk supported) ----
        elif action == "C":
            confirm = input(f"  ⚠️  Delete YOUR clips for {len(targets)} word(s)? (yes/no): ").strip().lower()
            if confirm != "yes":
                print("  Cancelled.")
                continue
            total = 0
            for t in targets:
                word_dir = MY_DATA_DIR / t
                if not word_dir.exists():
                    continue
                clips = list(word_dir.glob("*.npy"))
                for f in clips:
                    f.unlink()
                try:
                    word_dir.rmdir()
                except OSError:
                    pass
                total += len(clips)
                print(f"  ✅ Removed {len(clips)} clips for '{t}'")
                if t.lower() in my_only_lower:
                    mark_my_data_only(t, enabled=False)
            print(f"\n  🗑️  Total: {total} clips removed.")
            _mark_dirty()

        # ---- UN-REMOVE (bulk supported) ----
        elif action == "U":
            for t in targets:
                restore_word(t)
                print(f"  ✅ '{t}' un-removed")
            _mark_dirty()

        # ---- After any successful op, offer immediate retrain ----
        # (Only if 3+ changes accumulate or user pauses — done on [B] back)


# ============================================================
# WORD SELECTION FOR RECORDING
# ============================================================

def select_words(existing_words, vocab):
    selected = []
    while True:
        print("=" * 78)
        print("  🎯 WORD SELECTION")
        print("=" * 78)
        print("  [numbers] Select | [A] All | [N] New word")
        print("  [V] View selection | [L] List again | [R] Remove from selection")
        print("  [M] Manage words (real delete/rename/re-clip)")
        print("  [D] Done & start | [Q] Quit")
        if selected:
            names = [s['english'] for s in selected]
            print(f"\n  Selected ({len(selected)}): {', '.join(names)}")
        print()

        choice = input("  Choice: ").strip()
        if not choice:
            continue

        upper = choice.upper()

        if upper == "Q":
            return None
        if upper == "D":
            if not selected:
                print("  ⚠️  Select at least one word!")
                continue
            return selected
        if upper == "L":
            display_word_menu(existing_words)
            continue
        if upper == "V":
            if selected:
                for i, s in enumerate(selected):
                    tag = " 🆕" if s.get("is_new") else ""
                    reclip = " 🔁 RE-CLIP" if s.get("reclip") else ""
                    print(f"    {i+1}. {s['english']} → {s['arabic'] or '—'} "
                          f"({s['clips_to_record']} clips){tag}{reclip}")
            else:
                print("  Empty.")
            continue
        if upper == "R":
            if not selected:
                continue
            for i, s in enumerate(selected):
                print(f"    {i+1}. {s['english']}")
            rm = input("  Remove # (or 'all'): ").strip()
            if rm.lower() == "all":
                selected = []
            else:
                try:
                    idx = int(rm) - 1
                    if 0 <= idx < len(selected):
                        selected.pop(idx)
                except ValueError:
                    pass
            continue
        if upper == "M":
            manage_words_menu()
            # Refresh list (deletes/renames may have happened)
            existing_words, _ = get_existing_words()
            display_word_menu(existing_words)
            # Drop any selected words that no longer exist
            valid_names = {w["english"].lower() for w in existing_words}
            selected = [s for s in selected
                        if s["english"].lower() in valid_names or s.get("is_new")]
            continue
        if upper == "A":
            clips = ask_clip_count()
            if clips is None:
                continue
            selected = [{
                "english": w["english"], "arabic": w["arabic"],
                "clips_to_record": clips, "existing_clips": w["recorded_clips"],
            } for w in existing_words]
            print(f"  ✅ All {len(selected)} words selected")
            continue
        if upper == "N":
            nw = add_new_word(existing_words, vocab)
            if nw:
                selected.append(nw)
                print(f"  ✅ Added: {nw['english']} → {nw['arabic']}")
            continue

        # Number selection
        indices = parse_number_selection(choice, len(existing_words))
        if indices:
            clips = ask_clip_count()
            if clips is None:
                continue

            # Ask whether this is a re-clip session for these words
            reclip = input("  🔁 Treat as RE-CLIP? "
                           "(deletes old clips, marks word as my-data-only) (y/n): "
                           ).strip().lower() == "y"

            added = 0
            for idx in indices:
                w = existing_words[idx]
                if any(s["english"].lower() == w["english"].lower() for s in selected):
                    continue
                arabic = w["arabic"]
                if not arabic:
                    arabic, _ = auto_translate_word(w["english"])
                selected.append({
                    "english": w["english"], "arabic": arabic,
                    "clips_to_record": clips,
                    "existing_clips": w["recorded_clips"],
                    "reclip": reclip,
                })
                added += 1
            print(f"  ✅ Added {added} words" + (" (RE-CLIP mode)" if reclip else ""))
        else:
            print("  ❌ Invalid input")


# ============================================================
# QUALITY CHECKER
# ============================================================

class ClipQualityChecker:
    @staticmethod
    def check(clip_data, word=""):
        issues = []
        score = 100.0
        details = {}

        hand_data = clip_data[:, 99:]
        frames_with_hands = np.sum(np.any(hand_data != 0, axis=1))
        hand_ratio = frames_with_hands / len(clip_data)
        details["hand_detection_ratio"] = hand_ratio

        if hand_ratio < 0.3:
            issues.append(f"Hands in only {hand_ratio:.0%} frames (need >30%)")
            score -= 40
        elif hand_ratio < 0.6:
            issues.append(f"Hands in {hand_ratio:.0%} frames (low)")
            score -= 15

        if frames_with_hands > 1:
            hand_frames = hand_data[np.any(hand_data != 0, axis=1)]
            if len(hand_frames) > 1:
                movement = np.mean(np.abs(np.diff(hand_frames, axis=0)))
                details["hand_movement"] = movement
                if movement < 0.0005:
                    issues.append("No hand movement detected")
                    score -= 30
                elif movement < 0.002:
                    issues.append("Very little movement")
                    score -= 10

        pose_data = clip_data[:, :99]
        frames_with_pose = np.sum(np.any(pose_data != 0, axis=1))
        pose_ratio = frames_with_pose / len(clip_data)
        details["pose_detection_ratio"] = pose_ratio
        if pose_ratio < 0.5:
            issues.append(f"Body in only {pose_ratio:.0%} frames")
            score -= 10

        if np.any(np.isnan(clip_data)):
            issues.append("NaN values detected!")
            score -= 50
        if np.any(np.abs(clip_data) > 10):
            issues.append("Extreme values detected")
            score -= 10

        left_hand = clip_data[:, 99:162]
        right_hand = clip_data[:, 162:225]
        left_active = np.mean(np.abs(left_hand)) > 0.001
        right_active = np.mean(np.abs(right_hand)) > 0.001
        if left_active and right_active:
            details["hands_used"] = "both"
        elif right_active:
            details["hands_used"] = "right"
        elif left_active:
            details["hands_used"] = "left"
        else:
            details["hands_used"] = "none"

        score = max(0, min(100, score))
        passed = score >= 40 and hand_ratio >= 0.2

        return {"passed": passed, "issues": issues,
                "score": score, "details": details}


def draw_quality_result(frame, quality, clip_num, total_clips, word):
    h, w = frame.shape[:2]
    score = quality["score"]
    passed = quality["passed"]
    details = quality["details"]

    if score >= 80:
        color = (0, 255, 0); label = "EXCELLENT"
    elif score >= 60:
        color = (0, 200, 100); label = "GOOD"
    elif passed:
        color = (0, 200, 255); label = "ACCEPTABLE"
    else:
        color = (0, 0, 255); label = "POOR - RETRY"

    cv2.rectangle(frame, (0, 0), (w - 1, h - 1), color, 6)
    cv2.rectangle(frame, (60, 100), (w - 60, 380), (0, 0, 0), -1)
    cv2.rectangle(frame, (60, 100), (w - 60, 380), color, 2)

    cv2.putText(frame, f"Quality: {label}",
                (80, 140), cv2.FONT_HERSHEY_SIMPLEX, 0.9, color, 2)
    cv2.putText(frame, f"Score: {score:.0f}/100",
                (80, 175), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (200, 200, 200), 1)
    bar_w = int(400 * score / 100)
    cv2.rectangle(frame, (80, 185), (480, 205), (50, 50, 50), -1)
    cv2.rectangle(frame, (80, 185), (80 + bar_w, 205), color, -1)

    hand_ratio = details.get("hand_detection_ratio", 0)
    hands_used = details.get("hands_used", "?")
    cv2.putText(frame, f"Hands: {hand_ratio:.0%} detected | Using: {hands_used}",
                (80, 235), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (180, 180, 180), 1)

    y_pos = 265
    for issue in quality["issues"][:3]:
        clean = issue.encode('ascii', 'ignore').decode('ascii').strip()
        cv2.putText(frame, f"! {clean}",
                    (80, y_pos), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (100, 100, 255), 1)
        y_pos += 22

    cv2.putText(frame, f"Clip {clip_num}/{total_clips} for '{word}'",
                (80, 360), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (150, 150, 150), 1)

    return frame


# ============================================================
# RECORDING
# ============================================================

def record_word(word_info, extractor, cap):
    word = word_info["english"]
    arabic = word_info["arabic"]
    num_clips = word_info["clips_to_record"]
    existing = word_info.get("existing_clips", 0)

    quality_checker = ClipQualityChecker()
    clips = []
    clip_num = 0
    consecutive_fails = 0
    MAX_FAILS = 5
    COUNTDOWN = 3

    while clip_num < num_clips:

        if consecutive_fails >= MAX_FAILS:
            choice = cv2_prompt(
                cap, extractor,
                f"{consecutive_fails} failed attempts for '{word}'!",
                {"r": "Retry (keep trying)", "s": "Skip this word", "q": "Quit recording"},
                default_key="r", timeout=10
            )
            if choice == "s":
                return clips
            elif choice == "q":
                return None
            consecutive_fails = 0

        # ---- Wait for ready ----
        waiting = True
        while waiting:
            ret, frame = cap.read()
            if not ret:
                return clips
            frame = cv2.flip(frame, 1)
            annotated, landmarks = extractor.draw_landmarks(frame)
            h, w = annotated.shape[:2]

            cv2.rectangle(annotated, (0, 0), (w, 130), (0, 0, 0), -1)
            cv2.putText(annotated, f"Word: {word}",
                        (15, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 255, 255), 2)
            cv2.putText(annotated, f"({arabic})",
                        (15, 60), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 200, 255), 2)
            cv2.putText(annotated,
                        f"Clip {clip_num + 1}/{num_clips} | Total saved: {existing + clip_num}",
                        (15, 88), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (180, 180, 180), 1)
            cv2.putText(annotated,
                        "SPACE=Record | S=Skip | R=Redo last | Q=Quit",
                        (15, 115), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (130, 130, 130), 1)

            has_hands = np.any(landmarks[99:] != 0)
            hand_color = (0, 255, 0) if has_hands else (0, 0, 255)
            hand_text = "HANDS: READY" if has_hands else "HANDS: NOT DETECTED"
            cv2.rectangle(annotated, (0, h - 40), (w, h), (0, 0, 0), -1)
            cv2.circle(annotated, (20, h - 20), 8, hand_color, -1)
            cv2.putText(annotated, hand_text,
                        (38, h - 14), cv2.FONT_HERSHEY_SIMPLEX, 0.55, hand_color, 2)

            if consecutive_fails > 0:
                cv2.putText(annotated, f"Fails: {consecutive_fails}",
                            (w - 130, h - 14),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 255), 1)

            cv2.imshow("Data Collector", annotated)
            key = cv2.waitKey(1) & 0xFF

            if key == ord(" "):
                if not has_hands:
                    cv2_message(cap, extractor,
                                "No hands! Show hands to camera.", 1.0, (0, 0, 255))
                waiting = False
            elif key == ord("s"):
                cv2_message(cap, extractor, f"Skipped '{word}'", 0.8, (0, 200, 255))
                return clips
            elif key == ord("r"):
                if clips:
                    clips.pop()
                    clip_num -= 1
                    cv2_message(cap, extractor,
                                f"Removed last. Back to clip {clip_num + 1}", 0.8,
                                (0, 200, 255))
                else:
                    cv2_message(cap, extractor, "Nothing to redo!", 0.8, (0, 0, 255))
            elif key == ord("q"):
                return None

            try:
                if cv2.getWindowProperty("Data Collector", cv2.WND_PROP_VISIBLE) < 1:
                    return None
            except cv2.error:
                return None

        # ---- Countdown ----
        for sec in range(COUNTDOWN, 0, -1):
            start = time.time()
            while time.time() - start < 1.0:
                ret, frame = cap.read()
                if not ret:
                    return clips
                frame = cv2.flip(frame, 1)
                annotated = extractor.draw_landmarks_only(frame)
                h, w = annotated.shape[:2]

                cv2.rectangle(annotated, (0, 0), (w - 1, h - 1), (0, 255, 255), 4)
                text = str(sec)
                ts = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 4.0, 5)[0]
                cv2.putText(annotated, text,
                            (w // 2 - ts[0] // 2, h // 2 + ts[1] // 2),
                            cv2.FONT_HERSHEY_SIMPLEX, 4.0, (0, 255, 255), 5)
                cv2.rectangle(annotated, (0, 0), (w, 40), (0, 0, 0), -1)
                cv2.putText(annotated, f"Get ready: '{word}' ({arabic})",
                            (15, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
                cv2.imshow("Data Collector", annotated)
                cv2.waitKey(1)

        # ---- Record ----
        frame_landmarks = []
        for f_idx in range(SEQUENCE_LENGTH):
            ret, frame = cap.read()
            if not ret:
                break
            frame = cv2.flip(frame, 1)
            annotated, landmarks = extractor.draw_landmarks(frame)
            frame_landmarks.append(landmarks)

            h, w = annotated.shape[:2]
            progress = (f_idx + 1) / SEQUENCE_LENGTH

            cv2.rectangle(annotated, (0, 0), (w - 1, h - 1), (0, 0, 255), 4)
            cv2.rectangle(annotated, (0, 0), (w, 50), (0, 0, 0), -1)
            if int(time.time() * 4) % 2 == 0:
                cv2.circle(annotated, (20, 25), 8, (0, 0, 255), -1)
            cv2.putText(annotated,
                        f"REC '{word}' - Clip {clip_num + 1}/{num_clips}",
                        (38, 32), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 0, 255), 2)

            bar_x, bar_y = 15, 42
            bar_w_max = w - 30
            cv2.rectangle(annotated, (bar_x, bar_y),
                          (bar_x + bar_w_max, bar_y + 6), (50, 50, 50), -1)
            cv2.rectangle(annotated, (bar_x, bar_y),
                          (bar_x + int(bar_w_max * progress), bar_y + 6),
                          (0, 0, 255), -1)

            cv2.imshow("Data Collector", annotated)
            cv2.waitKey(1)

        # ---- Quality check ----
        if len(frame_landmarks) != SEQUENCE_LENGTH:
            cv2_message(cap, extractor, "Not enough frames! Retrying...",
                        1.0, (0, 0, 255))
            consecutive_fails += 1
            continue

        clip_data = np.array(frame_landmarks)
        quality = quality_checker.check(clip_data, word)

        if quality["passed"]:
            consecutive_fails = 0
            accept_start = time.time()
            AUTO_ACCEPT_TIME = 4.0
            accepted = None

            while accepted is None:
                ret, frame = cap.read()
                if not ret:
                    accepted = True
                    break
                frame = cv2.flip(frame, 1)
                annotated = extractor.draw_landmarks_only(frame)
                annotated = draw_quality_result(
                    annotated, quality, clip_num + 1, num_clips, word
                )
                h, w = annotated.shape[:2]
                elapsed = time.time() - accept_start
                remaining = max(0, AUTO_ACCEPT_TIME - elapsed)

                cv2.rectangle(annotated, (60, h - 60), (w - 60, h - 20),
                              (0, 0, 0), -1)
                cv2.putText(annotated,
                            f"[A/SPACE] Accept | [R] Redo | Auto-accept: {remaining:.0f}s",
                            (75, h - 35),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.5, (200, 200, 200), 1)
                cv2.imshow("Data Collector", annotated)
                key = cv2.waitKey(1) & 0xFF
                if key == ord("a") or key == ord(" "):
                    accepted = True
                elif key == ord("r"):
                    accepted = False
                elif key == ord("q"):
                    return None
                if elapsed >= AUTO_ACCEPT_TIME:
                    accepted = True

            if accepted:
                clips.append(clip_data)
                clip_num += 1
                cv2_message(cap, extractor,
                            f"SAVED! Clip {clip_num}/{num_clips}",
                            0.6, (0, 255, 0))
                logger.info(f"  Clip {clip_num}/{num_clips} for '{word}' "
                            f"(score: {quality['score']:.0f})")
            else:
                cv2_message(cap, extractor, "Redoing clip...", 0.5, (0, 200, 255))

        else:
            consecutive_fails += 1
            fail_start = time.time()
            while time.time() - fail_start < 1.5:
                ret, frame = cap.read()
                if not ret:
                    break
                frame = cv2.flip(frame, 1)
                annotated = extractor.draw_landmarks_only(frame)
                annotated = draw_quality_result(
                    annotated, quality, clip_num + 1, num_clips, word
                )
                h, w = annotated.shape[:2]
                cv2.rectangle(annotated, (60, h - 60), (w - 60, h - 20),
                              (0, 0, 0), -1)
                cv2.putText(annotated, "Retrying automatically...",
                            (w // 2 - 120, h - 35),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 200, 255), 2)
                cv2.imshow("Data Collector", annotated)
                cv2.waitKey(1)

            logger.info(f"  Failed quality for '{word}' (score: {quality['score']:.0f})")

    return clips


# ============================================================
# VOCABULARY UPDATER
# ============================================================

def update_vocabulary(new_words):
    if not VOCABULARY_FILE.exists():
        vocab = {"en_to_ar": {}, "ar_to_en": {}, "total_words": 0}
    else:
        with open(VOCABULARY_FILE, "r", encoding="utf-8") as f:
            vocab = json.load(f)

    added = 0
    updated = 0

    for word in new_words:
        en = word["english"].lower().strip()
        ar = word["arabic"].strip()
        if not en or not ar or ar == en:
            continue

        if en not in vocab["en_to_ar"]:
            vocab["en_to_ar"][en] = ar
            vocab["ar_to_en"][ar] = en
            added += 1
        elif vocab["en_to_ar"][en] != ar:
            old_ar = vocab["en_to_ar"][en]
            if old_ar in vocab["ar_to_en"]:
                del vocab["ar_to_en"][old_ar]
            vocab["en_to_ar"][en] = ar
            vocab["ar_to_en"][ar] = en
            updated += 1

    vocab["total_words"] = len(vocab["en_to_ar"])

    with open(VOCABULARY_FILE, "w", encoding="utf-8") as f:
        json.dump(vocab, f, ensure_ascii=False, indent=2)

    logger.info(f"Vocabulary: +{added} new, ~{updated} updated "
                f"(total: {vocab['total_words']})")
    return added, updated


# ============================================================
# BUILD MY DATASET
# ============================================================

def build_my_dataset():
    if not MY_DATA_DIR.exists():
        logger.error("my_data directory not found!")
        return

    all_X, all_y, words = [], [], []

    for word_dir in sorted(MY_DATA_DIR.iterdir()):
        if not word_dir.is_dir() or word_dir.name == "__pycache__":
            continue
        clips = sorted(word_dir.glob("*.npy"))
        if not clips:
            continue

        word = word_dir.name
        words.append(word)
        word_idx = len(words) - 1

        for clip_path in clips:
            data = np.load(clip_path)
            if data.shape == (SEQUENCE_LENGTH, FEATURE_DIM):
                all_X.append(data)
                all_y.append(word_idx)

    if not all_X:
        logger.warning("No valid clips!")
        return

    X_data = np.array(all_X)
    y_data = np.array(all_y)

    np.save(MY_DATA_DIR / "X_my_data.npy", X_data)
    np.save(MY_DATA_DIR / "y_my_data.npy", y_data)

    word_to_idx = {w: i for i, w in enumerate(words)}
    idx_to_word = {i: w for i, w in enumerate(words)}

    vocab = load_vocabulary(VOCABULARY_FILE) if VOCABULARY_FILE.exists() else None
    word_translations = {}
    for w in words:
        ar = english_to_arabic(w, vocab) if vocab else ""
        word_translations[w] = ar or ""

    mapping = {
        "word_to_idx": word_to_idx,
        "idx_to_word": {str(k): v for k, v in idx_to_word.items()},
        "num_classes": len(words),
        "word_translations": word_translations,
    }

    with open(MY_DATA_DIR / "my_label_mapping.json", "w", encoding="utf-8") as f:
        json.dump(mapping, f, ensure_ascii=False, indent=2)

    logger.info(f"Built dataset: {X_data.shape} | {len(words)} words: {words}")


# ============================================================
# MAIN COLLECTION FUNCTION
# ============================================================

def collect_data():
    print()
    print("=" * 78)
    print("  🎥 Sign Language Data Collector v5.0")
    print("=" * 78)
    print()
    print("  • Choose existing words OR add new ones")
    print("  • Auto-translates via Google Translate")
    print("  • Quality checks every clip")
    print("  • Camera never freezes (all prompts on-screen)")
    print("  • Real DELETE / RENAME / RE-CLIP via [M] menu")
    print()

    if check_internet():
        print("  🌐 Internet: Connected")
    else:
        print("  📴 Internet: Offline")
    print()

    # ---- Step 1: Word selection (terminal, BEFORE camera) ----
    existing_words, vocab = get_existing_words()
    if existing_words:
        display_word_menu(existing_words)
    else:
        print("  No existing words. Add new ones!")
        print()

    selected_words = select_words(existing_words, vocab)
    if not selected_words:
        print("  No words selected. Exiting.")
        return

    # ---- Apply re-clip pre-processing ----
    reclip_count = 0
    for w in selected_words:
        if w.get("reclip"):
            word_name = w["english"].lower()
            word_dir = MY_DATA_DIR / word_name
            if word_dir.exists():
                old_clips = list(word_dir.glob("*.npy"))
                for f in old_clips:
                    f.unlink()
                logger.info(f"🔁 RE-CLIP: removed {len(old_clips)} old clips for '{word_name}'")
            mark_my_data_only(word_name, enabled=True)
            w["existing_clips"] = 0
            reclip_count += 1

    if reclip_count > 0:
        _mark_dirty()
        print(f"\n  🔁 {reclip_count} word(s) marked for re-clipping (old clips wiped, "
              f"my_data_only flag enabled)")
        
    # ---- Summary ----
    print()
    print("=" * 78)
    print("  📋 RECORDING PLAN")
    print("=" * 78)
    print()
    print(f"  {'Word':<15} {'Arabic':<15} {'Clips':>6}  {'Mode':<12}")
    print(f"  {'─'*15} {'─'*15} {'─'*6}  {'─'*12}")

    total_clips = 0
    for w in selected_words:
        if w.get("is_new"):
            mode = "🆕 NEW"
        elif w.get("reclip"):
            mode = "🔁 RE-CLIP"
        else:
            mode = "➕ ADD"
        ar = w["arabic"] or "—"
        print(f"  {w['english']:<15} {ar:<15} {w['clips_to_record']:>6}  {mode:<12}")
        total_clips += w["clips_to_record"]

    est_time = total_clips * 5
    print(f"\n  Total: {total_clips} clips | ~{est_time // 60}m {est_time % 60}s")
    print()

    confirm = input("  Start recording? (y/n): ").strip().lower()
    if confirm != "y":
        print("  Cancelled.")
        return

    # ---- Step 2: Open camera ----
    print()
    print("  Opening camera...")

    extractor = PoseExtractor(mode="quality")
    extractor.start()

    cap = cv2.VideoCapture(CAMERA_INDEX)
    if not cap.isOpened():
        logger.error("Cannot open webcam!")
        extractor.stop()
        return

    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    cap.set(cv2.CAP_PROP_FPS, 30)

    cv2.namedWindow("Data Collector", cv2.WINDOW_NORMAL)
    cv2.resizeWindow("Data Collector", 800, 600)

    MY_DATA_DIR.mkdir(parents=True, exist_ok=True)

    # ---- Step 3: Record each word ----
    all_recorded = []
    new_vocab_entries = []
    updated_vocab_entries = []
    quit_early = False

    for i, word_info in enumerate(selected_words):
        if quit_early:
            break

        word = word_info["english"]
        
    # 🛡️ Auto-restore patch goes HERE
        from sign_to_arabic.word_manager import auto_restore_if_blacklisted
        if auto_restore_if_blacklisted(word):
            cv2_message(cap, extractor,
                        f"Auto-restored '{word}' from blacklist", 1.5,
                        (0, 200, 255))

        cv2_transition(cap, extractor, word_info, i + 1, len(selected_words),
                        duration=2.5)

        word_dir = MY_DATA_DIR / word
        existing_clips = list(word_dir.glob("*.npy")) if word_dir.exists() else []
        word_info["existing_clips"] = len(existing_clips)

        # Already enough clips? Ask on-screen (skip this prompt for re-clip mode)
        if (len(existing_clips) >= word_info["clips_to_record"]
                and not word_info.get("reclip")):
            choice = cv2_prompt(
                cap, extractor,
                f"'{word}' already has {len(existing_clips)} clips",
                {
                    "s": "Skip (keep existing)",
                    "a": "Add more clips",
                    "o": "Overwrite (delete old)",
                    "q": "Quit recording",
                },
                default_key="s", timeout=8
            )
            if choice == "s":
                all_recorded.append({
                    "word": word, "arabic": word_info["arabic"],
                    "new_clips": 0, "total_clips": len(existing_clips)
                })
                continue
            elif choice == "o":
                for f in existing_clips:
                    f.unlink()
                existing_clips = []
                word_info["existing_clips"] = 0
                cv2_message(cap, extractor, f"Cleared '{word}' clips", 0.8,
                            (0, 200, 255))
            elif choice == "q":
                quit_early = True
                break

        # ---- Record ----
        clips = record_word(word_info, extractor, cap)

        if clips is None:
            quit_early = True
            cv2_message(cap, extractor, "Saving progress...", 1.0, (0, 200, 255))
            break

        if clips:
            word_dir.mkdir(parents=True, exist_ok=True)
            start_idx = len(existing_clips)
            for j, clip in enumerate(clips):
                np.save(word_dir / f"clip_{start_idx + j:03d}.npy", clip)

            all_recorded.append({
                "word": word, "arabic": word_info["arabic"],
                "new_clips": len(clips),
                "total_clips": len(existing_clips) + len(clips),
            })

            if word_info.get("is_new"):
                new_vocab_entries.append(
                    {"english": word, "arabic": word_info["arabic"]})
            elif word_info.get("arabic"):
                updated_vocab_entries.append(
                    {"english": word, "arabic": word_info["arabic"]})

            cv2_message(cap, extractor,
                        f"Done! {len(clips)} clips for '{word}'",
                        1.0, (0, 255, 0))

    # ---- Cleanup camera ----
    cap.release()
    cv2.destroyAllWindows()
    extractor.stop()

    # ---- Step 4: Update vocabulary ----
    all_vocab = new_vocab_entries + updated_vocab_entries
    if all_vocab:
        print("\n  📖 Updating vocabulary...")
        added, updated = update_vocabulary(all_vocab)
        print(f"  ✅ +{added} new, ~{updated} updated")

    # ---- Step 5: Build dataset ----
    print("\n  📦 Building dataset...")
    build_my_dataset()

    # ---- Step 6: Summary ----
    print()
    print("=" * 78)
    print("  ✅ DATA COLLECTION COMPLETE")
    print("=" * 78)
    print()

    if all_recorded:
        print(f"  {'Word':<15} {'Arabic':<15} {'New':>5} {'Total':>6}")
        print(f"  {'─'*15} {'─'*15} {'─'*5} {'─'*6}")
        for r in all_recorded:
            print(f"  {r['word']:<15} {r['arabic']:<15} "
                  f"{r['new_clips']:>5} {r['total_clips']:>6}")

    # Show active rules
    rules = load_rules()
    if rules["removed"] or rules["renames"] or rules["my_data_only"]:
        print()
        print("  📜 Active word rules (will be applied by retrain):")
        if rules["removed"]:
            print(f"     🚫 Removed: {', '.join(rules['removed'])}")
        if rules["renames"]:
            for old, new in rules["renames"].items():
                print(f"     ✏️  {old} → {new}")
        if rules["my_data_only"]:
            print(f"     📌 My-data-only: {', '.join(rules['my_data_only'])}")

    print(f"\n  📁 Saved to: {MY_DATA_DIR}")
    print()

    # Mark dirty if anything was actually recorded or any rules changed
    if all_recorded or new_vocab_entries:
        _mark_dirty()

    # Auto-retrain offer
    if _PIPELINE_DIRTY:
        _offer_retrain()
    else:
        print("  ℹ️  No changes — retrain not needed.")
        print()


# ============================================================
# MAIN
# ============================================================

if __name__ == "__main__":
    collect_data()