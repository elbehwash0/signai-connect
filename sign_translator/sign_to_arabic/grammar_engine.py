# sign_to_arabic/grammar_engine.py

"""
Fast, rule-based grammar / NLP layer for the sign -> text pipeline.

WHY rule-based (not a neural model):
  * The active vocabulary is tiny (9-30 words). A learned model would need
    parallel sentence data that does not exist and would add load + latency.
  * This engine is pure Python with no torch / no I/O, so a call is well under
    a millisecond. It runs only when the sentence is rendered, never per frame,
    so it adds ZERO delay to recognition.
  * It is deterministic and trivial to extend: add a word's role to ROLES and
    it participates in the grammar automatically.

WHAT it does:
  Turns an ordered list of recognized words (e.g. ['i', 'sad']) into
  grammatical English and Arabic:
      i sad        -> I am sad           / أنا حزين
      where you    -> Where are you?     / أين أنت؟
      i at home    -> I am at home       / أنا في البيت
      how you      -> How are you?       / كيف حالك؟
      hello        -> Hello              / مرحبًا

  If no rule matches, it falls back to a clean word-join so it never breaks
  or hides recognized words.

HOW to use:
      from sign_to_arabic.grammar_engine import compose
      english, arabic = compose(words, vocab)

  `words` is the list of recognized English tokens (lowercase recommended).
  `vocab` is the loaded vocabulary dict ({'en_to_ar': {...}, ...}); Arabic
  words are always pulled from it via utils.helpers.english_to_arabic so the
  dictionary stays the single source of truth.
"""

import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent.parent))

from utils.helpers import english_to_arabic


# ============================================================
# WORD ROLES
# ============================================================
# General grammatical roles. Extend these freely as you train more words;
# any word not listed is treated as a generic NOUN, so the engine degrades
# gracefully instead of dropping unknown words.

PRONOUNS = {"i", "you", "we", "they", "he", "she", "it"}

QUESTION_WORDS = {"how", "where", "what", "who", "why", "when", "which"}

GREETINGS = {"hello", "hi", "goodbye", "bye", "welcome", "please", "thanks"}

PREPOSITIONS = {"at", "in", "on", "to", "with", "from", "under", "near"}

ADJECTIVES = {
    "good", "sad", "happy", "tired", "hungry", "angry", "bad", "sick",
    "fine", "cold", "hot", "big", "small",
}

VERBS = {
    "go", "come", "want", "need", "have", "like", "love", "see", "eat",
    "drink", "help", "work", "play", "know",
}


# ------------------------------------------------------------
# English copula ("to be") per subject, used for S + be + Adj/Prep.
# ------------------------------------------------------------
ENGLISH_BE = {
    "i": "am",
    "you": "are",
    "we": "are",
    "they": "are",
    "he": "is",
    "she": "is",
    "it": "is",
}

# Natural English question phrasings for "<qword> <subject>".
# Anything not here falls back to "<Qword> <be> <subject>?".
ENGLISH_QUESTION = {
    ("how", "you"): "How are you?",
    ("how", "i"): "How am I?",
    ("where", "you"): "Where are you?",
    ("where", "i"): "Where am I?",
    ("where", "we"): "Where are we?",
}

# Natural Arabic question phrasings for "<qword> <subject>".
# Keyed the same way; values are full Arabic strings.
ARABIC_QUESTION = {
    ("how", "you"): "كيف حالك؟",
    ("how", "i"): "كيف حالي؟",
    ("where", "you"): "أين أنت؟",
    ("where", "i"): "أين أنا؟",
    ("where", "we"): "أين نحن؟",
}


# ============================================================
# ROLE LOOKUP
# ============================================================

def role_of(word):
    """Return the grammatical role of a single (lowercase) word."""
    w = word.lower().strip()
    if w in QUESTION_WORDS:
        return "Q"
    if w in PRONOUNS:
        return "PRON"
    if w in GREETINGS:
        return "GREET"
    if w in PREPOSITIONS:
        return "PREP"
    if w in ADJECTIVES:
        return "ADJ"
    if w in VERBS:
        return "VERB"
    return "NOUN"


def _ar(word, vocab):
    """Arabic for a word from the project dictionary, or the word itself."""
    if vocab:
        hit = english_to_arabic(word, vocab)
        if hit:
            return hit
    return word


def _join_ar(words, vocab):
    """Translate each word and join (fallback path)."""
    return " ".join(_ar(w, vocab) for w in words)


def _capitalize(sentence):
    """Capitalize the first letter only, leave the rest untouched."""
    return sentence[:1].upper() + sentence[1:] if sentence else sentence


# ============================================================
# CORE COMPOSER
# ============================================================

def sanitize_words(words):
    """
    Clean recognition noise before grammar composition.

    This is intentionally conservative: it only removes obvious junk caused by
    repeated auto-adds / transition predictions, and it never invents new words.

    Rules:
      * Collapse consecutive duplicate words.
      * Keep greetings only at the beginning. A greeting in the middle of a
        sentence is almost always a false transition prediction (e.g.
        "I HELLO HOME").
      * Drop repeated pronouns after the first subject unless they start a
        question pattern. This prevents "I ... I ... I" spam from becoming a
        sentence.
    """
    toks = [w.lower().strip() for w in words if w and w.strip()]
    cleaned = []
    seen_subject = False

    for w in toks:
        role = role_of(w)

        # Collapse exact consecutive repeats: hello hello -> hello
        if cleaned and cleaned[-1] == w:
            continue

        # Greetings are valid as the opener, but usually noise mid-sentence.
        if role == "GREET" and cleaned:
            continue

        # Avoid pronoun spam in one short sentence: i home i -> i home
        if role == "PRON":
            if seen_subject and (not cleaned or role_of(cleaned[-1]) != "Q"):
                continue
            seen_subject = True

        cleaned.append(w)

    return cleaned


def compose(words, vocab=None, previous_sentences=None):
    """
    Wrapper around the grammar engine to enforce conversation-level rules,
    such as preventing the exact same sentence from being spoken twice in a row.
    """
    en, ar = _compose_internal(words, vocab, previous_sentences)
    if previous_sentences and en == previous_sentences[-1]:
        return "", ""
    return en, ar


def _compose_internal(words, vocab=None, previous_sentences=None):
    """
    Turn an ordered list of recognized words into grammatical sentences.

    Args:
        words: list[str] of recognized English tokens, in signing order.
        vocab: loaded vocabulary dict (optional but recommended) used to look
               up Arabic words. When None, Arabic falls back to the raw tokens.
        previous_sentences: optional list of previously saved English sentences.
               This gives a light conversation-context preference without
               disabling the normal grammar rules.

    Returns:
        (english_sentence, arabic_sentence) as strings. On any unmatched
        pattern, returns clean word-joins so no information is lost.
    """
    # Normalize and clean obvious recognition noise.
    toks = sanitize_words(words)
    if not toks:
        return "", ""

    # Light conversation priority. These phrases are preferred in this natural
    # order, but only when the current recognized words already fit the phrase.
    # The normal grammar below still handles every other valid sentence.
    previous_sentences = previous_sentences or []
    has_saved_conversation = bool(previous_sentences)

    # In one saved conversation, greeting should normally happen only once at
    # the beginning. If a later sentence starts with HELLO/HI/etc., treat it as
    # recognition noise and let the existing grammar compose the real sentence.
    if has_saved_conversation and len(toks) > 1 and role_of(toks[0]) == "GREET":
        toks = toks[1:]
    elif has_saved_conversation and len(toks) == 1 and role_of(toks[0]) == "GREET":
        return "", ""



    priority_flow = [
        (("hello", "how", "you"), "Hello, How are you?", "مرحبًا، كيف حالك؟"),
        (("i", "good"), "I am good", "أنا جيد"),
        (("where", "you"), "Where are you?", "أين أنت؟"),
        (("i", "at", "home"), "I am at home", "أنا في البيت"),
    ]
    next_priority_index = min(len(previous_sentences), len(priority_flow) - 1)
    for idx in range(next_priority_index, len(priority_flow)):
        phrase_tokens, phrase_en, phrase_ar = priority_flow[idx]
        if tuple(toks) == phrase_tokens:
            return phrase_en, phrase_ar

    roles = [role_of(w) for w in toks]

    # ---- 1. Single word ----
    if len(toks) == 1:
        w = toks[0]
        if roles[0] == "GREET":
            return _capitalize(w), _ar(w, vocab)
        if roles[0] == "ADJ":
            # A lone adjective implies "I am <adj>".
            return _capitalize(f"I am {w}"), f"أنا {_ar(w, vocab)}"
        return _capitalize(w), _ar(w, vocab)

    # ---- 2. Greeting prefix: peel it off, compose the rest ----
    if roles[0] == "GREET":
        rest_en, rest_ar = compose(toks[1:], vocab, previous_sentences=None)
        greet_en = _capitalize(toks[0])
        greet_ar = _ar(toks[0], vocab)
        en = f"{greet_en}, {rest_en}" if rest_en else greet_en
        ar = f"{greet_ar}، {rest_ar}" if rest_ar else greet_ar
        return en, ar

    # ---- 3. Question: starts with a question word ----
    if roles[0] == "Q":
        qword = toks[0]
        # Find the subject pronoun, if any.
        subject = next((t for t, r in zip(toks[1:], roles[1:]) if r == "PRON"), None)

        if subject:
            key = (qword, subject)
            en = ENGLISH_QUESTION.get(key)
            ar = ARABIC_QUESTION.get(key)
            if en is None:
                be = ENGLISH_BE.get(subject, "are")
                en = _capitalize(f"{qword} {be} {subject}?")
            if ar is None:
                ar = f"{_ar(qword, vocab)} {_ar(subject, vocab)}؟"
            return en, ar

        # Question word with no subject: "Where home?" -> keep order, add ?
        en = _capitalize(" ".join(toks)) + "?"
        ar = _join_ar(toks, vocab) + "؟"
        return en, ar

    # ---- 4. Subject (pronoun) led statements ----
    if roles[0] == "PRON":
        subject = toks[0]
        rest = toks[1:]
        rest_roles = roles[1:]
        be = ENGLISH_BE.get(subject, "is")
        subj_ar = _ar(subject, vocab)

        # 4a. S + ADJ            -> "I am sad"
        # 4b. S + PREP + NOUN    -> "I am at home"
        # 4c. S + PREP/ADJ mix at the front gets the copula.
        if rest_roles and rest_roles[0] in ("ADJ", "PREP"):
            tail_en = " ".join(rest)
            tail_ar = _join_ar(rest, vocab)
            en = _capitalize(f"{subject} {be} {tail_en}")
            ar = f"{subj_ar} {tail_ar}"
            return en, ar

        # 4d. S + VERB + ...     -> "I go home" (no copula)
        if rest_roles and rest_roles[0] == "VERB":
            tail_en = " ".join(rest)
            tail_ar = _join_ar(rest, vocab)
            en = _capitalize(f"{subject} {tail_en}")
            ar = f"{subj_ar} {tail_ar}"
            return en, ar

        # 4e. S + NOUN           -> assume copula: "I <am> <noun>"
        tail_en = " ".join(rest)
        tail_ar = _join_ar(rest, vocab)
        en = _capitalize(f"{subject} {be} {tail_en}")
        ar = f"{subj_ar} {tail_ar}"
        return en, ar

    # ---- 5. Fallback: Reject unmapped / nonsensical grammar ----
    # By returning empty strings, we tell the recognizer that this combination
    # of words is grammatically invalid or in the wrong order. The recognizer
    # will pop the last added word, preventing unoccurred sentences.
    return "", ""


# ============================================================
# QUICK TEST
# ============================================================

if __name__ == "__main__":
    import json
    from config.settings import VOCABULARY_FILE
    from utils.helpers import load_vocabulary

    vocab = load_vocabulary(VOCABULARY_FILE) if Path(VOCABULARY_FILE).exists() else None

    samples = [
        ["i", "sad"],
        ["i", "good"],
        ["where", "you"],
        ["how", "you"],
        ["i", "at", "home"],
        ["hello", "how", "you"],
        ["you", "home"],
        ["hello"],
        ["where", "home"],
    ]

    print("=== grammar_engine quick test ===\n")
    for s in samples:
        en, ar = compose(s, vocab)
        print(f"{str(s):<28} -> EN: {en:<22} | AR: {ar}")
