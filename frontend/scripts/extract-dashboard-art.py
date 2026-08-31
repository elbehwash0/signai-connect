#!/usr/bin/env python
"""Cut the dashboard's 3D art out of the supplied asset sheet.

SUPERSEDED. The dashboard's five renders now come from the design mockup via
`extract-mockup-art.py`. Running this script would overwrite them with the older
blue set and bring back `camera-lens.png`. Kept only because `art/source-sheet.png`
is the sole copy of that earlier artwork.

The sheet is one 1536x1024 RGBA image holding six objects. Its alpha channel is
already a clean per-object cutout — 44.6% of the image is alpha 0 and the mask
is a crisp silhouette — so there is no background to remove. Each object needs
only a generous region box, then a tight crop to the alpha bounding box inside
it. Colour keying would have been the wrong tool: the hand is white plastic and
the lens is silver, so keying on brightness would punch holes straight through
both subjects.

Run from anywhere:

    <venv>/python.exe frontend/scripts/extract-dashboard-art.py

Re-run it after replacing art/source-sheet.png to regenerate every asset.
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "art" / "source-sheet.png"
OUT = ROOT / "public" / "assets"

# Longest edge of a written asset. The largest of these renders on screen at
# about 240 CSS px, so 480 covers a 2x display and nothing is paid for beyond
# it. Assets smaller than this are left at native size — upscaling a render
# adds no detail, and the browser scales as well as Pillow does.
MAX_EDGE = 480

# Generous region boxes, read off the alpha mask. Tightening happens later.
# The four small icon tiles in the middle band of the sheet are deliberately
# not extracted: they are the streak / progress / saved / lessons cells that
# were removed from the dashboard.
REGIONS = {
    "robotic-hand.png": (40, 0, 900, 450),
    "camera-lens.png": (910, 0, 1536, 460),
    "lessons.png": (10, 620, 500, 1024),
    "community.png": (1030, 610, 1536, 1000),
}

# The sheet's only dictionary object is the "A-Z" book, which is the wrong
# emblem for a sign-language app. The magnifier resting on that book is a
# separate object, so it is lifted with a geometric mask — a circle for the
# glass plus a capsule for the handle — rather than cropped, because a
# rectangular crop would drag the blue cover in with it.
MAGNIFIER = dict(centre=(842, 882), radius=67, handle=((892, 932), (957, 974)), handle_r=23)

OPAQUE = 8  # alpha at or below this is treated as empty


def dominant_band(mask, along_rows=True):
    """Bounds of the largest run of non-empty lines, ignoring stray specks.

    The sheet carries a few detached flecks of glow — a bright streak sits eight
    rows above the community figures, separated from them by empty space. A
    plain bounding box would include the streak and all the emptiness between,
    padding the asset with a white dash floating above the subject. Splitting
    the mask into bands of consecutive non-empty lines and keeping the heaviest
    one drops those flecks without hand-tuning a crop per asset.
    """
    w, h = mask.size
    px = mask.load()
    n = h if along_rows else w
    weight = []
    for i in range(n):
        if along_rows:
            weight.append(sum(1 for x in range(w) if px[x, i] > OPAQUE))
        else:
            weight.append(sum(1 for y in range(h) if px[i, y] > OPAQUE))

    bands, start = [], None
    for i, v in enumerate(weight):
        if v and start is None:
            start = i
        elif not v and start is not None:
            bands.append((start, i))
            start = None
    if start is not None:
        bands.append((start, n))
    if not bands:
        return None
    return max(bands, key=lambda b: sum(weight[b[0]:b[1]]))


def tidy(img):
    """Drop detached specks, then crop tight."""
    mask = img.getchannel("A")
    rows = dominant_band(mask, along_rows=True)
    if not rows:
        return None
    img = img.crop((0, rows[0], img.width, rows[1]))
    cols = dominant_band(img.getchannel("A"), along_rows=False)
    if not cols:
        return None
    img = img.crop((cols[0], 0, cols[1], img.height))
    box = img.getchannel("A").point(lambda v: 255 if v > OPAQUE else 0).getbbox()
    return img.crop(box) if box else None


def fit(img):
    if max(img.size) <= MAX_EDGE:
        return img
    s = MAX_EDGE / max(img.size)
    return img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)


def write(name, img):
    OUT.mkdir(parents=True, exist_ok=True)
    png = OUT / name
    img.save(png, optimize=True)
    webp = png.with_suffix(".webp")
    img.save(webp, quality=90, method=6)
    print(f"  {name:20s} {str(img.size):12s} png {png.stat().st_size // 1024:4d} KB"
          f"   webp {webp.stat().st_size // 1024:4d} KB")


def main():
    if not SRC.exists():
        raise SystemExit(f"missing sheet: {SRC}")
    sheet = Image.open(SRC).convert("RGBA")
    print(f"sheet {sheet.size}  {SRC.stat().st_size // 1024} KB")

    for name, box in REGIONS.items():
        art = tidy(sheet.crop(box))
        if art is None:
            print(f"  {name}: EMPTY")
            continue
        write(name, fit(art))

    m = MAGNIFIER
    cx, cy, r = *m["centre"], m["radius"]
    keep = Image.new("L", sheet.size, 0)
    d = ImageDraw.Draw(keep)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    d.line(list(m["handle"]), fill=255, width=m["handle_r"] * 2)
    hx, hy = m["handle"][1]
    d.ellipse((hx - m["handle_r"], hy - m["handle_r"], hx + m["handle_r"], hy + m["handle_r"]), fill=255)

    mag = sheet.copy()
    mag.putalpha(Image.composite(sheet.getchannel("A"), Image.new("L", sheet.size, 0), keep))
    art = tidy(mag)
    if art is not None:
        write("dictionary.png", fit(art))


if __name__ == "__main__":
    main()
