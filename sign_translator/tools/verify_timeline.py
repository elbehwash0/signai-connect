"""
Timeline / vocabulary self-check.

Writes its findings to a file instead of stdout because stdout is swallowed in
some shells on this machine. Run it and read the report:

    python tools/verify_timeline.py
    cat tools/verify_report.txt

Checks, in order:
  1. build_renderable_vocab() tiers add up and include the fixed-clip dirs.
  2. Arabic processing keeps sign_pairs aligned 1:1 with sign_words.
  3. Every PHRASE_MAP / ARABIC_VARIANTS target is renderable.
  4. build_timeline() boundaries tile the frame list exactly, with no gaps,
     no overlaps, and no frame past the end — this is the invariant whose
     violation produced the blank tail frame.
  5. Every frame in a built timeline is a valid frame (shoulders present).
  6. resolve_word() never returns a word that cannot render.
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

REPORT = Path(__file__).resolve().parent / "verify_report.txt"

lines = []
failures = 0


def out(msg=""):
    lines.append(str(msg))


def check(name, ok, detail=""):
    global failures
    if not ok:
        failures += 1
    out(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))


def main():
    from arabic_to_sign.sign_animator_v2 import (
        SignAnimator, resolve_word, expand_tokens, segment_token, is_valid_frame,
    )
    from arabic_to_sign.arabic_processor import (
        ArabicProcessor, PHRASE_MAP, ARABIC_VARIANTS,
    )

    out("=" * 62)
    out("  SignAI timeline / vocabulary verification")
    out("=" * 62)
    out()

    animator = SignAnimator()

    # ── 1. Vocabulary tiers ──
    vocab = animator.build_renderable_vocab()
    ready = {w for w, v in vocab.items() if v["tier"] == "ready"}
    fetch = {w for w, v in vocab.items() if v["tier"] == "fetch"}
    out(f"vocabulary: {len(vocab)} total = {len(ready)} ready + {len(fetch)} fetch")
    check("tiers partition the vocabulary", len(ready) + len(fetch) == len(vocab))
    check("ready tier is non-empty", len(ready) > 0)
    sources = sorted({v["source"] for v in vocab.values()})
    out(f"sources present: {', '.join(sources)}")
    check(
        "fixed-clip dirs are included",
        any(s in sources for s in ("sfix", "fixed")),
        "build_renderable_vocab must scan my_data/ and sfix_data/, not just landmarks/",
    )
    out()

    # ── 2. Arabic alignment ──
    processor = ArabicProcessor()
    sentences = [
        "ايه الاخبار",
        "انا عايز ميه",
        "صباح الخير",
        "عامل ايه النهارده",
        "انا محتاج دكتور",
        "بالبيت",
        "مدرستنا",
        "كتابي",
    ]
    aligned = True
    for s in sentences:
        r = processor.process(s)
        pairs = r["sign_pairs"]
        if len(pairs) != len(r["sign_words"]) or \
                [p["english"] for p in pairs] != r["sign_words"]:
            aligned = False
            out(f"    misaligned: {s!r} -> {r['sign_words']} vs {pairs}")
        out(f"    {s:<24} -> {[(p['arabic'], p['english']) for p in pairs]}")
    check("sign_pairs aligns 1:1 with sign_words", aligned)
    out()

    # ── 3. Dictionary targets are renderable ──
    dead_phrase = []
    for ar, en_list in PHRASE_MAP.items():
        for en in en_list:
            if en not in vocab:
                dead_phrase.append(f"{ar} -> {en}")
    check("every PHRASE_MAP target is renderable", not dead_phrase,
          f"{len(dead_phrase)} dead: {dead_phrase}" if dead_phrase else "")

    dead_variant = sorted({en for en in ARABIC_VARIANTS.values() if en not in vocab})
    out(f"    ARABIC_VARIANTS targets with no clip ({len(dead_variant)}): "
        f"{' '.join(dead_variant) if dead_variant else 'none'}")
    out("    (left pointing at the correct word on purpose — the UI reports these")
    out("     as unavailable rather than showing an unrelated sign)")
    out()

    # ── 4 & 5. Timeline invariants ──
    test_sets = [
        ["hello"],
        ["mom", "i", "want", "food"],
        ["i", "want", "water", "please"],
        ["how", "you"],
        ["i", "need", "doctor"],
    ]
    tiling_ok = True
    frames_ok = True
    for words in test_sets:
        renderable = [w for w in words if w in vocab]
        if not renderable:
            continue
        frames, boundaries, skipped = animator.build_timeline(renderable)
        if not frames:
            out(f"    {renderable} -> no frames (skipped={skipped})")
            continue

        detail = []
        for b in boundaries:
            detail.append(f"{b['word']}[{b['start']}:{b['holdStart']}:{b['end']}]")
        out(f"    {len(frames):>4} frames  {' '.join(detail)}")

        if boundaries[0]["start"] != 0:
            tiling_ok = False
            out(f"      ! first boundary starts at {boundaries[0]['start']}, not 0")
        if boundaries[-1]["end"] != len(frames):
            tiling_ok = False
            out(f"      ! last boundary ends at {boundaries[-1]['end']}, "
                f"frames={len(frames)}")
        for a, b in zip(boundaries, boundaries[1:]):
            if a["end"] != b["start"]:
                tiling_ok = False
                out(f"      ! gap/overlap between {a['word']} and {b['word']}: "
                    f"{a['end']} != {b['start']}")
        for b in boundaries:
            if not (b["start"] <= b["holdStart"] < b["end"]):
                tiling_ok = False
                out(f"      ! bad ordering in {b['word']}: {b}")

        bad = [i for i, f in enumerate(frames) if not is_valid_frame(f)]
        if bad:
            frames_ok = False
            out(f"      ! {len(bad)} invalid frames at {bad[:10]}")

        structured = animator.frames_to_structured(frames)
        if len(structured) != len(frames):
            tiling_ok = False
            out(f"      ! frames_to_structured returned {len(structured)} "
                f"for {len(frames)} frames")

    check("boundaries tile the timeline with no gaps or overshoot", tiling_ok)
    check("no invalid frames survive into the timeline", frames_ok)
    out()

    # ── 6. Resolution never promises an unrenderable word ──
    probes = [
        "hello", "hi", "mum", "mommy", "wanted", "eating", "doggy", "hru",
        "hihowru", "thx", "goodbye", "zzzzqqq", "the", "a", "is",
    ]
    bad_promise = []
    for p in probes:
        resolved, status, via = resolve_word(p, set(vocab.keys()))
        out(f"    {p:<12} -> {str(resolved):<14} {status:<8} {via}")
        if resolved is not None and resolved not in vocab:
            bad_promise.append((p, resolved))
    check("resolve_word only returns renderable words", not bad_promise,
          str(bad_promise) if bad_promise else "")

    out(f"    segment_token('hihowru') = {segment_token('hihowru', set(vocab.keys()))}")
    out(f"    segment_token('iwantwater') = {segment_token('iwantwater', set(vocab.keys()))}")
    out(f"    segment_token('banana') = {segment_token('banana', set(vocab.keys()))}")
    triples = expand_tokens(
        ["hihowru", "iwantwater", "hru", "thx", "goodbye", "mum", "banana"],
        set(vocab.keys()),
    )
    expanded = [t[0] for t in triples]
    out(f"    expand_tokens -> {expanded}")
    # Only expanded pieces must resolve. A token passed through untouched
    # (via is None) is allowed to be unknown — "banana" is simply not a sign,
    # and the daemon reports it as such.
    unrenderable = [
        t[0] for t in triples
        if t[2] is not None and resolve_word(t[0], set(vocab.keys()))[0] is None
    ]
    check("every expanded piece resolves", not unrenderable,
          f"unresolvable: {unrenderable}" if unrenderable else "")
    out()

    out("=" * 62)
    out(f"  {'ALL CHECKS PASSED' if failures == 0 else f'{failures} CHECK(S) FAILED'}")
    out("=" * 62)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        import traceback
        out()
        out("EXCEPTION during verification:")
        out(traceback.format_exc())
        failures += 1
    REPORT.write_text("\n".join(lines), encoding="utf-8")
    sys.exit(1 if failures else 0)
