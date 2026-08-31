#!/usr/bin/env python
"""Cut the dashboard renders out of the 2K isolated source sheets.

    <venv>/python.exe frontend/scripts/extract-mockup-art.py

Why this replaced matting the design mockup
-------------------------------------------
The mockup is a 1570px flat composite, so each render sat in a 200-370px crop and
the pipeline had to *upscale* to reach the 2x size the cards want. That caps edge
quality no matter how good the matte is: an enlarged silhouette is an enlarged
staircase, and every artefact in it grows with it.

The isolated sheets are 2752x1536 and hold the same subjects at 660-1240px each,
so the order of operations inverts — matte at native resolution, then
premultiplied *downsample*. Downsampling averages, which is the best possible
case for an edge, and it is why the renders below are both larger and cleaner
than the ones they replace.

There is still no alpha channel to lift, and colour keying is still the wrong
tool: both hands are white plastic and the dictionary's pages are white paper, so
any threshold that removes a near-white background punches holes through the
subjects. The matte therefore comes from `rembg` (U^2-Net salient-object
segmentation), which keys on what the object *is* rather than what colour it
happens to be.

First run downloads the ~176 MB U^2-Net model to ~/.u2net.
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from rembg import new_session, remove

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "assets"
RAW = ROOT / "art" / "mockup-cutouts"

SRC = Path(r"C:\Users\Abdallah Mohamed\Downloads\isolated")
ICONS = SRC / "Isolate_lesson_and_dictionary_icons_202608262018.jpeg"
ELEMENTS = SRC / "Isolate_3D_icon_elements_2K_202608262018 (1).jpeg"
HAND = SRC / "Isolate_left_robotic_hand_2K_202608262018.jpeg"
# The user-supplied right hand for sign-to-text: already isolated on white, already
# the correct handedness, so it is matted straight and NOT flipped.
RIGHTHAND = SRC / "isolated right hand.png"

# Boxes from `probe-isolated.py`, which finds each subject by its distance from a
# blur-modelled background — that works on the flat-white sheets and on the
# lavender gradient the icon sheet uses, where any fixed threshold fails.
#
# Padded outward hard, and deliberately overlapping the empty field: a box that
# clips the subject cannot be recovered later, whereas an over-wide box costs
# nothing at all, because `tidy()` trims the result back to the matte's own bounding
# box. That is the trade every one of these numbers is making — the earlier, tighter
# set sliced a shoulder off the community group and the palm off the hand.
#
# signing-hand comes from the *left* hand sheet, not the prosthetic one. The
# prosthetic render sits on a bright glowing disc that U^2-Net reads as part of the
# subject, so its matte kept the circle; the left-hand render has no such plate, so
# it comes down to the bare hand — which is what the card wants. It is then mirrored
# (see FLIP): the sheet is a *left* hand and the user asked for a right one, and a
# horizontal flip of a symmetric robotic hand reads as the opposite hand cleanly.
REGIONS = {
    "signing-hand.png": (RIGHTHAND, (0, 0, 788, 951)),
    "lessons.png": (ICONS, (130, 165, 1235, 1405)),
    "dictionary.png": (ICONS, (1330, 165, 2752, 1405)),
    "community.png": (ELEMENTS, (60, 300, 940, 1290)),
}

# Renders mirrored horizontally after matting. Empty now: the sign-to-text hand
# comes from a user-supplied render that is already the correct right hand.
FLIP: set[str] = set()

# Transparent headroom added above the trimmed subject, as a fraction of its own
# height. `tidy()` crops flush to the matte, so the community group's front head
# sits hard against the card's top edge and reads as cut even though the render is
# whole. A little top pad gives it air in the card's `object-contain` box without
# touching the crop or the matte.
PAD_TOP = {"community.png": 0.16}

# The text-to-sign hand is the one subject that does NOT come from these sheets.
# The user holds the existing one up as the quality reference and asked for it to
# be left alone, so it keeps being lifted from `art/source-sheet.png`, where it
# carries a real alpha channel rather than an inferred matte.
#
# The sheet and the mockup differ by about 3% per channel (the mockup grades
# slightly warmer and less green), which a per-channel gain on the mean corrects
# exactly, without touching contrast or the specular highlights the way a hue
# rotation would.
SHEET = ROOT / "art" / "source-sheet.png"
SHEET_HAND = (40, 0, 900, 450)
SHEET_HAND_OUT = "robotic-hand.png"
# Mean RGB over the mockup cutout's opaque pixels, measured once. Hard-coded so
# the grade is reproducible even if the mockup is no longer on disk.
MOCKUP_HAND_MEAN = (140.50, 144.52, 176.56)

# Longest edge of a written asset. The largest of these renders on screen at about
# 240 CSS px, so 720 is a 3x display's worth — and, more to the point, it is below
# every source crop, so `fit()` only ever downsamples.
MAX_EDGE = 720

OPAQUE = 8  # alpha at or below this is treated as empty

# Alpha below this is discarded rather than decontaminated. Two jobs at once: it
# drops any painted glow bloom, which the matte keeps as a wide low-alpha skirt,
# and it stays clear of the region where dividing by alpha amplifies noise faster
# than it recovers colour.
FLOOR = 0.3
# Alpha at or above this becomes fully opaque. The window between the two is the
# outline's coverage ramp.
CEIL = 0.82
# How far toward a full one-pixel erosion the matte is pulled, to take off the
# subject's rim light. At 2K a whole pixel is a quarter of what it was on the
# mockup crops, so this is now a much finer cut than the same number implies.
EROSION = 0.6

# A matte region smaller than this share of the largest one is dropped. The sheets
# scatter small decorative spheres around each subject and U^2-Net keeps them; the
# cards draw their own, so a render that arrives with a handful of loose dots
# frozen into it reads as dirt on the asset.
MIN_BLOB = 0.04


def edge_background(crop):
    """The sheet colour just outside the subject, read off the crop's border ring.

    Needed by `clean()`, which has to know what colour to subtract. Measured per
    region rather than hard-coded because the icon sheet's field is a gradient, so
    its two subjects sit on measurably different lavenders.
    """
    a = np.asarray(crop.convert("RGB")).astype(np.float64)
    ring = np.concatenate(
        [a[0], a[-1], a[1:-1, 0], a[1:-1, -1]]  # top, bottom, left, right edges
    )
    return np.median(ring, axis=0)


def largest_blob(alpha):
    """Keep the biggest connected region of a matte, plus anything comparable.

    A flood fill over the coverage mask, iterative rather than recursive so a
    1000px subject cannot blow the stack. Regions within `MIN_BLOB` of the largest
    are kept too, so a subject that genuinely comes in two pieces — the book and
    its detached magnifier — survives while the decorative spheres do not.
    """
    from collections import deque

    on = alpha > OPAQUE
    seen = np.zeros(on.shape, bool)
    blobs = []
    h, w = on.shape
    for y0 in range(h):
        for x0 in range(w):
            if not on[y0, x0] or seen[y0, x0]:
                continue
            q, cells = deque([(y0, x0)]), []
            seen[y0, x0] = True
            while q:
                y, x = q.popleft()
                cells.append((y, x))
                for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                    if 0 <= ny < h and 0 <= nx < w and on[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        q.append((ny, nx))
            blobs.append(cells)
    if not blobs:
        return alpha
    biggest = max(len(b) for b in blobs)
    keep = np.zeros(on.shape, bool)
    for b in blobs:
        if len(b) >= biggest * MIN_BLOB:
            ys, xs = zip(*b)
            keep[list(ys), list(xs)] = True
    dropped = sum(1 for b in blobs if len(b) < biggest * MIN_BLOB)
    if dropped:
        print(f"    dropped {dropped} stray region(s)")
    return np.where(keep, alpha, 0)


def clean(cut, bg):
    """Take the pale outline off a matte's edge without stair-stepping it.

    Three separate artefacts show up as one "noise around the edges" on a dark
    page, and each needs its own pass:

    1. **A soft glow skirt.** The sheets paint a bloom around every render, and a
       salient-object matte keeps its inner part as a wide band of low alpha.
       Anything under `FLOOR` is discarded.

    2. **A bright rim light at full alpha.** This one decontamination cannot
       touch — the network is right that it belongs to the subject, it just looks
       like an outline once the card behind it is dark. It needs the silhouette
       pulled in. A 3x3 minimum erodes a whole pixel, which leaves a staircase, so
       the eroded matte is *blended* with the original instead: `EROSION` of the
       way there, i.e. a fraction of a pixel.

    3. **Background bleed in the partial-alpha band.** Those pixels hold the
       subject composited over the sheet, `a*subject + (1-a)*bg`, so the subject's
       own colour is `(observed - (1-a)*bg) / a`. Below `FLOOR` that division
       amplifies noise faster than it recovers colour, which is the other reason
       for the cut.

    The final remap is a smoothstep, not a threshold: the outline keeps its
    coverage ramp, and that ramp is what lets `fit()` resample it without steps.
    """
    a = np.asarray(cut).astype(np.float64)

    raw = largest_blob(a[..., 3])
    eroded = np.asarray(
        Image.fromarray(raw.astype("uint8"), "L").filter(ImageFilter.MinFilter(3))
    ).astype(np.float64)
    # Blurring the blend, not the raw matte, is what smooths the staircase: it runs
    # before decontamination, so any coverage it spreads outward is still colour-
    # corrected below rather than left holding raw sheet lavender.
    a[..., 3] = np.asarray(
        Image.fromarray(
            (raw * (1 - EROSION) + eroded * EROSION).astype("uint8"), "L"
        ).filter(ImageFilter.GaussianBlur(0.6))
    ).astype(np.float64)

    rgb, alpha = a[..., :3], a[..., 3:4] / 255.0

    keep = alpha[..., 0] >= FLOOR
    rgb[keep] = np.clip((rgb[keep] - (1 - alpha[keep]) * bg) / alpha[keep], 0, 255)

    t = np.clip((alpha - FLOOR) / (CEIL - FLOOR), 0, 1)
    alpha = np.where(alpha < FLOOR, 0.0, t * t * (3 - 2 * t))

    # Transparent pixels keep the sheet's colour in their channels, which is
    # harmless under premultiplied resampling but not under anything else. Zeroed
    # so the asset cannot fringe no matter who resamples it.
    rgb[alpha[..., 0] == 0] = 0

    out = np.concatenate([rgb, alpha * 255.0], axis=-1)
    return Image.fromarray(np.clip(out, 0, 255).astype("uint8"), "RGBA")


def tidy(img):
    """Crop to the alpha bounding box."""
    box = img.getchannel("A").point(lambda v: 255 if v > OPAQUE else 0).getbbox()
    return img.crop(box) if box else None


def fit(img):
    """Scale the longest edge to MAX_EDGE.

    Resampling happens in **premultiplied** alpha, which is the part that matters.
    Resampling straight RGBA lets the colour of fully transparent pixels — whatever
    the matte left there — average into the outline, so every silhouette picks up a
    pale ring and LANCZOS overshoot turns it into visible edge noise. Premultiplying
    first weights each pixel's colour by its own coverage, so transparent pixels
    contribute nothing; unpremultiplying afterwards restores the colour.
    """
    s = MAX_EDGE / max(img.size)
    if abs(s - 1) < 0.02:
        return img
    size = (round(img.width * s), round(img.height * s))

    a = np.asarray(img).astype(np.float64) / 255.0
    alpha = a[..., 3:4]
    pre = Image.fromarray(
        np.clip(np.concatenate([a[..., :3] * alpha, alpha], -1) * 255, 0, 255).astype(
            "uint8"
        ),
        "RGBA",
    ).resize(size, Image.LANCZOS)

    b = np.asarray(pre).astype(np.float64) / 255.0
    al = b[..., 3:4]
    rgb = np.divide(b[..., :3], al, out=np.zeros_like(b[..., :3]), where=al > 1 / 255)
    out = np.concatenate([np.clip(rgb, 0, 1), al], -1)
    return Image.fromarray((out * 255).round().astype("uint8"), "RGBA")


def write(name, img):
    OUT.mkdir(parents=True, exist_ok=True)
    png = OUT / name
    img.save(png, optimize=True)
    webp = png.with_suffix(".webp")
    img.save(webp, quality=92, method=6)
    print(
        f"  {name:20s} {str(img.size):12s} png {png.stat().st_size // 1024:4d} KB"
        f"   webp {webp.stat().st_size // 1024:4d} KB"
    )


def graded_sheet_hand():
    """The whole text-to-sign hand off the sheet, graded to the mockup."""
    if not SHEET.exists():
        print(f"  {SHEET_HAND_OUT}: sheet missing, skipped")
        return None

    hand = tidy(Image.open(SHEET).convert("RGBA").crop(SHEET_HAND))
    if hand is None:
        return None

    a = np.asarray(hand).astype(np.float64)
    opaque = a[..., 3] > 200
    if not opaque.any():
        return hand
    gain = np.array(MOCKUP_HAND_MEAN) / a[..., :3][opaque].mean(0)
    print(f"  {SHEET_HAND_OUT}: grade gain {np.round(gain, 4).tolist()}")
    a[..., :3] = np.clip(a[..., :3] * gain, 0, 255)
    return Image.fromarray(a.astype("uint8"), "RGBA")


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    session = new_session("u2net")
    sheets = {}

    for name, (src, box) in REGIONS.items():
        if src not in sheets:
            if not src.exists():
                raise SystemExit(f"missing sheet: {src}")
            sheets[src] = Image.open(src).convert("RGB")
            print(f"sheet {src.name}  {sheets[src].size}")
        crop = sheets[src].crop(box)
        cut = remove(crop, session=session, post_process_mask=True)
        bg = edge_background(crop)
        print(f"  {name}: {crop.size} matted, bg {bg.round(1).tolist()}")
        cut = clean(cut, bg)
        cut.save(RAW / name)  # kept for inspection before/after tuning a box
        art = tidy(cut)
        if art is None:
            print(f"  {name}: EMPTY")
            continue
        # The guard that makes "not clipped" checkable rather than a matter of
        # eyeballing it: `tidy()` trims to the matte's bounding box, so if that box
        # reaches a crop edge, the crop cut the subject there. Any zero is a bug in
        # the region above, not in the matte.
        box_bb = cut.getchannel("A").point(lambda v: 255 if v > OPAQUE else 0).getbbox()
        margins = (
            box_bb[0],
            box_bb[1],
            cut.width - box_bb[2],
            cut.height - box_bb[3],
        )
        flag = "  <-- CLIPPED" if min(margins) < 2 else ""
        print(f"    margins l/t/r/b {margins}{flag}")
        pad = PAD_TOP.get(name)
        if pad:
            top = round(art.height * pad)
            padded = Image.new("RGBA", (art.width, art.height + top), (0, 0, 0, 0))
            padded.paste(art, (0, top))
            art = padded
            print(f"    padded {top}px transparent headroom")
        if name in FLIP:
            art = art.transpose(Image.FLIP_LEFT_RIGHT)
        write(name, fit(art))

    hand = graded_sheet_hand()
    if hand is not None:
        write(SHEET_HAND_OUT, fit(hand))


if __name__ == "__main__":
    main()
