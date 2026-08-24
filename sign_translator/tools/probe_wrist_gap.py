"""
Measure how far the hand's own wrist sits from the pose's wrist.

MediaPipe Holistic runs two networks: the pose model puts a wrist at landmark
15/16, and the hand model — run on a cropped ROI — puts its own wrist at hand
landmark 0. Nothing ties the two together, so they disagree. The question this
answers is by how much, in the *stage* space the renderer draws in, because
_normalize_landmarks multiplies everything by 0.16/shoulder_width and a signer
who fills little of the source frame gets a large multiplier.

Run:  sign_translator/venv/Scripts/python.exe tools/probe_wrist_gap.py
"""
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from arabic_to_sign.sign_animator_v2 import SignAnimator, hand_present  # noqa: E402

STAGE_W, STAGE_H = 800, 600
DRAW_W, DRAW_H = STAGE_W - 120, STAGE_H - 120   # margins are 60 each side


def px_gap(frame, side):
    """Gap in drawn pixels between pose wrist and hand wrist, plus forearm px."""
    pose = frame[:99].reshape(33, 3)
    wrist_i, elbow_i = (15, 13) if side == "left" else (16, 14)
    sl = slice(99, 162) if side == "left" else slice(162, 225)
    hand = frame[sl].reshape(21, 3)

    pw, hw, el = pose[wrist_i], hand[0], pose[elbow_i]
    dx = (hw[0] - pw[0]) * DRAW_W
    dy = (hw[1] - pw[1]) * DRAW_H
    fx = (el[0] - pw[0]) * DRAW_W
    fy = (el[1] - pw[1]) * DRAW_H
    return float(np.hypot(dx, dy)), float(np.hypot(fx, fy))


def main():
    animator = SignAnimator()
    vocab = animator.build_renderable_vocab()
    ready = sorted(w for w, e in vocab.items() if e["tier"] == "ready")
    words = ready[:60]

    gaps, ratios, per_word = [], [], []
    for word in words:
        lm = animator.get_landmarks_for_word(word)
        if lm is None or len(lm) == 0:
            continue
        norm = np.array([animator._normalize_landmarks(f) for f in lm])
        wg = []
        for frame in norm:
            for side in ("left", "right"):
                if not hand_present(frame, side):
                    continue
                g, fl = px_gap(frame, side)
                gaps.append(g)
                wg.append(g)
                if fl > 1:
                    ratios.append(g / fl)
        if wg:
            per_word.append((word, float(np.mean(wg)), float(np.max(wg))))

    if not gaps:
        print("no tracked hands found")
        return

    a = np.array(gaps)
    r = np.array(ratios)
    print(f"samples: {len(a)} hand-frames over {len(per_word)} words")
    print("gap between pose wrist and hand wrist, in drawn pixels:")
    for q in (50, 75, 90, 95, 99):
        print(f"  p{q:<3} {np.percentile(a, q):6.1f}px")
    print(f"  max  {a.max():6.1f}px    mean {a.mean():6.1f}px")
    print("\ngap as a fraction of forearm length:")
    for q in (50, 90, 99):
        print(f"  p{q:<3} {np.percentile(r, q):6.2f}")
    print(f"  max  {r.max():6.2f}")
    print(f"  frames where gap > 35% of forearm: {(r > 0.35).mean():.1%}")
    print(f"  frames where gap > 100% of forearm: {(r > 1.0).mean():.1%}")

    print("\nworst words by mean gap:")
    for word, mean, mx in sorted(per_word, key=lambda t: -t[1])[:12]:
        print(f"  {word:<14} mean {mean:5.1f}px  max {mx:6.1f}px")


if __name__ == "__main__":
    main()
