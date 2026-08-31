"""
Export the renderable vocabulary to a static JSON file the Node server loads at
startup, so no HTTP request ever has to spawn a Python process.

    python tools/export_renderable.py

Writes api-server/renderable-words.json:

    {
      "generatedAt": "...",
      "counts": {"ready": 220, "fetch": 163, "total": 383},
      "words": [
        {"english": "hello", "tier": "ready", "source": "fixed",
         "arabic": ["مرحبا", "اهلا"], "gloss": "Hello"}
      ]
    }

tier is "ready" when landmarks are already on disk and "fetch" when the clip has
to be downloaded first. The dictionary UI shows both, badged, instead of
advertising 2000 words of which only a fraction can play.

Re-run this after adding recordings to my_data/, sfix_data/, or landmarks/. The
server no longer depends on it being fresh — it asks the daemon for the live list
at startup and corrects the tiers it holds in memory, because this file had drifted
to the point of calling 56 already-extracted words "needs fetching". Re-running is
how that correction stops being re-done on every boot.
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

OUT_PATH = ROOT.parent / "api-server" / "renderable-words.json"
DICT_PATH = ROOT.parent / "api-server" / "dictionary.json"

ARABIC_RANGE = ("؀", "ۿ")


def has_arabic(text):
    return any(ARABIC_RANGE[0] <= ch <= ARABIC_RANGE[1] for ch in text)


def main():
    from arabic_to_sign.sign_animator_v2 import SignAnimator
    from arabic_to_sign.arabic_processor import ArabicProcessor, ARABIC_VARIANTS, PHRASE_MAP

    animator = SignAnimator()
    tiers = animator.build_renderable_vocab()

    # ── Collect Arabic labels for each English word ──
    labels = {}
    glosses = {}

    def add_label(english, arabic):
        english = (english or "").strip().lower()
        arabic = (arabic or "").strip()
        if not english or not arabic or not has_arabic(arabic):
            return
        labels.setdefault(english, [])
        if arabic not in labels[english]:
            labels[english].append(arabic)

    for arabic, english in ARABIC_VARIANTS.items():
        add_label(english, arabic)

    for arabic, en_list in PHRASE_MAP.items():
        # A phrase maps onto several signs; label each of them with the phrase.
        for english in en_list:
            add_label(english, arabic)

    processor = ArabicProcessor()
    if processor.vocab:
        for arabic, english in processor.vocab.get("ar_to_en", {}).items():
            add_label(english, arabic)

    if DICT_PATH.exists():
        entries = json.loads(DICT_PATH.read_text(encoding="utf-8"))
        for e in entries:
            english = (e.get("english") or "").strip()
            word = (e.get("word") or "").strip()
            if english:
                glosses.setdefault(english.lower(), english)
            add_label(english, word)

    words = []
    for english, info in sorted(tiers.items()):
        words.append({
            "english": english,
            "tier": info["tier"],
            "source": info["source"],
            "arabic": labels.get(english, []),
            "gloss": glosses.get(english, english.title()),
        })

    ready = sum(1 for w in words if w["tier"] == "ready")
    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "counts": {"ready": ready, "fetch": len(words) - ready, "total": len(words)},
        "words": words,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8"
    )

    with_arabic = sum(1 for w in words if w["arabic"])
    summary = (
        f"wrote {OUT_PATH}\n"
        f"  total   {len(words)}\n"
        f"  ready   {ready}\n"
        f"  fetch   {len(words) - ready}\n"
        f"  with Arabic label  {with_arabic}\n"
        f"  without             {len(words) - with_arabic}\n"
    )
    (Path(__file__).resolve().parent / "export_report.txt").write_text(
        summary, encoding="utf-8"
    )
    print(summary)


if __name__ == "__main__":
    main()
