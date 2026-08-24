"""
Wrist gap measured on the frames that actually reach the screen.

The earlier probes measured a single word's clip. This one measures build_timeline
output, so it covers the two places a hand can come off an arm:

  1. interpolate_hand_gaps repairing a tracking dropout mid-clip,
  2. bezier_interpolate_landmarks joining two words — where the arm followed a
     cubic Bézier while the hand followed a straight line between absolute
     coordinates, and where a "fade" was a multiply on those coordinates.

Reported separately for hold frames and transition frames, because a regression in
one is invisible in the pooled number.

Run:  sign_translator/venv/Scripts/python.exe tools/probe_timeline_gap.py
"""
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from arabic_to_sign.sign_animator_v2 import SignAnimator, hand_present, pose_wrist_xy  # noqa: E402

DRAW_W, DRAW_H = 800 - 120, 600 - 120

SENTENCES = [
    ["hello", "how", "you"],
    ["i", "want", "water", "please"],
    ["mom", "i", "want", "food"],
    ["i", "need", "doctor"],
    ["good", "night"],
    ["i", "can", "not", "sleep", "night"],
    ["school", "book", "read"],
    ["thank", "you", "goodbye"],
]


def report(label, gaps, over):
    if not gaps:
        print(f"{label:<28} (no samples)")
        return
    a = np.array(gaps)
    print(f"{label:<28} n={len(a):5d}  p50 {np.percentile(a,50):5.1f}  "
          f"p95 {np.percentile(a,95):6.1f}  p99 {np.percentile(a,99):6.1f}  "
          f"max {a.max():6.1f}  over-forearm {over/len(a):5.1%}")


def main():
    animator = SignAnimator()
    hold, hold_over = [], 0
    trans, trans_over = [], 0

    for words in SENTENCES:
        frames, boundaries, _skipped = animator.build_timeline(words)
        if not frames:
            continue
        # Which frames are lead-in transitions rather than the sign proper.
        is_trans = [False] * len(frames)
        for b in boundaries:
            for i in range(b["start"], b["holdStart"]):
                is_trans[i] = True

        for idx, raw in enumerate(frames):
            frame = animator._normalize_landmarks(np.asarray(raw, dtype=np.float32))
            pose = frame[:99].reshape(33, 3)
            for side, sl, wi, ei in (("left", slice(99, 162), 15, 13),
                                     ("right", slice(162, 225), 16, 14)):
                if not hand_present(frame, side):
                    continue
                hw = frame[sl].reshape(21, 3)[0]
                w, el = pose[wi], pose[ei]
                g = float(np.hypot((hw[0] - w[0]) * DRAW_W, (hw[1] - w[1]) * DRAW_H))
                fl = float(np.hypot((el[0] - w[0]) * DRAW_W, (el[1] - w[1]) * DRAW_H))
                if is_trans[idx]:
                    trans.append(g)
                    if fl > 1 and g > fl:
                        trans_over += 1
                else:
                    hold.append(g)
                    if fl > 1 and g > fl:
                        hold_over += 1

    print()
    report("sign frames", hold, hold_over)
    report("transition frames", trans, trans_over)
    report("all", hold + trans, hold_over + trans_over)
    print()

    worst = max(hold + trans) if (hold or trans) else 0
    ok = worst < 60 and (hold_over + trans_over) / max(len(hold) + len(trans), 1) < 0.03
    print("PASS: no hand is detached from its arm" if ok
          else f"FAIL: worst gap {worst:.0f}px")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
