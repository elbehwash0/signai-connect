"""Find each subject's bounding box in the 2K isolated source renders.

Scratch tool. The isolated sheets put two to four subjects on one near-white
field, so the extraction pipeline needs a crop box per subject. Rather than read
them off by eye, this thresholds the distance from the border-measured
background and prints the column and row spans that survive, which is enough to
write REGIONS by hand.
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

SRC = Path(r"C:\Users\Abdallah Mohamed\Downloads\isolated")


def spans(v, thr, minlen=25):
    on = v > thr
    out, s = [], None
    for i, x in enumerate(on):
        if x and s is None:
            s = i
        if not x and s is not None:
            if i - s > minlen:
                out.append((s, i))
            s = None
    if s is not None:
        out.append((s, len(on)))
    return out


for f in sorted(SRC.glob("*.jpeg")):
    a = np.asarray(Image.open(f).convert("RGB")).astype(float)
    bg = np.median(np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]]), axis=0)
    # A flat-white sheet separates on distance from the border colour, but the
    # lesson/dictionary sheet sits on a lavender gradient whose own falloff clears
    # any fixed threshold. So the background is modelled per pixel instead, as a
    # heavy blur of the sheet: a gradient survives that blur almost unchanged,
    # while a subject's edges and shading do not.
    soft = np.asarray(
        Image.open(f).convert("RGB").filter(ImageFilter.GaussianBlur(110))
    ).astype(float)
    m = np.abs(a - soft).max(-1) > 12
    print(f.name, a.shape[:2], "bg", bg.round(0).tolist())
    print("   cols", spans(m.sum(0), 6))
    print("   rows", spans(m.sum(1), 6))
