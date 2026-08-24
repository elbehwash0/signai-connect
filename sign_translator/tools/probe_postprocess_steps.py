"""
Which _postprocess_clip step tears hands off arms?

probe_wrist_cause.py located the damage: raw clips top out at a 49.6px wrist gap,
but after _postprocess_clip the max is 648px and 8.2% of hand-frames sit further
from their wrist than the forearm is long. It is not a left/right swap — the far
hands are not near the other wrist either. So one of the three steps is moving a
hand independently of the arm it belongs to. This runs them one at a time.

Run:  sign_translator/venv/Scripts/python.exe tools/probe_postprocess_steps.py
"""
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from arabic_to_sign import sign_animator_v2 as sa  # noqa: E402
from arabic_to_sign.sign_animator_v2 import SignAnimator, hand_present  # noqa: E402

DRAW_W, DRAW_H = 800 - 120, 600 - 120


def stats(animator, clips, label):
    gaps, over = [], 0
    for frames in clips:
        for frame in (animator._normalize_landmarks(f) for f in frames):
            pose = frame[:99].reshape(33, 3)
            for side, sl, wi, ei in (("left", slice(99, 162), 15, 13),
                                     ("right", slice(162, 225), 16, 14)):
                if not hand_present(frame, side):
                    continue
                hw = frame[sl].reshape(21, 3)[0]
                w, el = pose[wi], pose[ei]
                g = np.hypot((hw[0] - w[0]) * DRAW_W, (hw[1] - w[1]) * DRAW_H)
                fl = np.hypot((el[0] - w[0]) * DRAW_W, (el[1] - w[1]) * DRAW_H)
                gaps.append(g)
                if fl > 1 and g > fl:
                    over += 1
    a = np.array(gaps)
    print(f"{label:<34} n={len(a):5d}  p50 {np.percentile(a,50):5.1f}  "
          f"p95 {np.percentile(a,95):6.1f}  p99 {np.percentile(a,99):6.1f}  "
          f"max {a.max():6.1f}  over-forearm {over/len(a):5.1%}")


def main():
    animator = SignAnimator()
    vocab = animator.build_renderable_vocab()
    ready = sorted(w for w, e in vocab.items() if e["tier"] == "ready")[:40]

    raw = []
    for word in ready:
        lm, source = animator._load_raw_landmarks(word)
        if lm is not None and len(lm):
            raw.append((word, source, np.asarray(lm, dtype=np.float32)))

    print()
    stats(animator, [r[2] for r in raw], "raw")
    stats(animator, [sa.interpolate_hand_gaps(r[2]) for r in raw],
          "+ interpolate_hand_gaps")
    stats(animator, [animator._stabilize_idle_arm(r[2]) for r in raw],
          "+ _stabilize_idle_arm")
    stats(animator, [animator._add_hand_fadeout(r[2])
                     if r[1] in ("sfix", "fixed") else r[2] for r in raw],
          "+ _add_hand_fadeout")
    stats(animator, [animator._postprocess_clip(r[0], r[2], r[1]) for r in raw],
          "all three (_postprocess_clip)")
    print()


if __name__ == "__main__":
    main()
