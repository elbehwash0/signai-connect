"""Contact-sheet the five dashboard renders over the dark card colour.

The only way to actually *see* asset quality from here: `preview_screenshot` does
not work in this pane, so the renders get composited over the colour the dark
theme's cards resolve to and the sheet is read back as an image. Edge noise is
invisible on white and obvious on this.

    <venv>/python.exe frontend/scripts/edge-check.py
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "public" / "assets"
OUT = ROOT / "art" / "edge-check.png"

# rgba(15,29,48,0.82) over #07111F, which is what a dark-theme card resolves to.
CARD = (12, 24, 38)
NAMES = [
    "robotic-hand.png",
    "signing-hand.png",
    "lessons.png",
    "dictionary.png",
    "community.png",
]
PAD = 24


def main():
    arts = [Image.open(ASSETS / n).convert("RGBA") for n in NAMES]
    h = max(a.height for a in arts) + PAD * 2
    w = sum(a.width + PAD for a in arts) + PAD
    sheet = Image.new("RGB", (w, h), CARD)
    x = PAD
    for a in arts:
        sheet.paste(a, (x, PAD + (h - PAD * 2 - a.height) // 2), a)
        x += a.width + PAD
    OUT.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT)
    print(f"{OUT}  {sheet.size}")


if __name__ == "__main__":
    main()
