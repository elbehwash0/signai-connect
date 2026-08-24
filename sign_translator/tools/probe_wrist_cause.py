"""
Split the wrist gap into its causes.

probe_wrist_gap.py showed a bimodal distribution: a 7.8px median (invisible) with
a tail reaching 648px on an 800px stage. A gap larger than the whole forearm is
not two networks disagreeing by a few pixels — something structural is wrong. The
two candidates:

  A. left/right swap — MediaPipe's `left_hand_landmarks` is labelled from the
     *image's* point of view for a mirrored signer, while pose[15] is anatomical
     left. If that is it, the far hand is sitting near the OTHER wrist.
  B. postprocessing — interpolate_hand_gaps / _stabilize_idle_arm moving a hand
     or an arm independently of the other.

So: measure the gap to both wrists, and measure before and after _postprocess_clip.

Run:  sign_translator/venv/Scripts/python.exe tools/probe_wrist_cause.py
"""
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from arabic_to_sign.sign_animator_v2 import SignAnimator, hand_present  # noqa: E402

DRAW_W, DRAW_H = 800 - 120, 600 - 120


def gaps_to_both(frame, side):
    pose = frame[:99].reshape(33, 3)
    sl = slice(99, 162) if side == "left" else slice(162, 225)
    hw = frame[sl].reshape(21, 3)[0]

    def d(wrist_i):
        w = pose[wrist_i]
        return float(np.hypot((hw[0] - w[0]) * DRAW_W, (hw[1] - w[1]) * DRAW_H))

    own, other = (15, 16) if side == "left" else (16, 15)
    el = pose[13 if side == "left" else 14]
    w = pose[own]
    forearm = float(np.hypot((el[0] - w[0]) * DRAW_W, (el[1] - w[1]) * DRAW_H))
    return d(own), d(other), forearm


def collect(animator, frames_by_word, label):
    rows = []
    for word, frames in frames_by_word.items():
        norm = np.array([animator._normalize_landmarks(f) for f in frames])
        for i, frame in enumerate(norm):
            for side in ("left", "right"):
                if not hand_present(frame, side):
                    continue
                own, other, forearm = gaps_to_both(frame, side)
                rows.append((word, i, side, own, other, forearm))
    a = np.array([r[3] for r in rows])
    print(f"\n── {label}: {len(rows)} hand-frames ──")
    for q in (50, 90, 95, 99):
        print(f"  p{q:<3} {np.percentile(a, q):6.1f}px")
    print(f"  max  {a.max():6.1f}px")
    bad = [r for r in rows if r[5] > 1 and r[3] > r[5]]
    closer_to_other = [r for r in bad if r[4] < r[3]]
    print(f"  gap > forearm:        {len(bad)} ({len(bad)/len(rows):.1%})")
    print(f"  ...and closer to the OTHER wrist: {len(closer_to_other)}"
          f" ({len(closer_to_other)/max(len(bad),1):.0%} of those)")
    return rows


def main():
    animator = SignAnimator()
    vocab = animator.build_renderable_vocab()
    ready = sorted(w for w, e in vocab.items() if e["tier"] == "ready")[:40]

    raw, post = {}, {}
    for word in ready:
        lm, source = animator._load_raw_landmarks(word)
        if lm is None or len(lm) == 0:
            continue
        raw[word] = np.asarray(lm, dtype=np.float32)
        p = animator._postprocess_clip(word, lm, source)
        if p is not None and len(p):
            post[word] = np.asarray(p, dtype=np.float32)

    rows_raw = collect(animator, raw, "raw, before _postprocess_clip")
    collect(animator, post, "after _postprocess_clip")

    # Is a far hand persistent across a whole clip (a swap / bad detection) or a
    # one-frame spike (a tracking glitch)? Different fixes.
    print("\n── per-word share of frames with gap > forearm (raw) ──")
    from collections import defaultdict
    per = defaultdict(lambda: [0, 0])
    for word, _i, side, own, _other, forearm in rows_raw:
        key = f"{word}/{side}"
        per[key][1] += 1
        if forearm > 1 and own > forearm:
            per[key][0] += 1
    worst = sorted(((b / t, k, b, t) for k, (b, t) in per.items() if t >= 5), reverse=True)
    for frac, key, b, t in worst[:15]:
        if frac == 0:
            break
        print(f"  {key:<22} {b:3d}/{t:3d}  {frac:5.0%}")
    allbad = sum(1 for f, _k, _b, _t in worst if f > 0.8)
    print(f"  hand-sides bad in >80% of frames: {allbad} of {len(worst)}")


if __name__ == "__main__":
    main()
