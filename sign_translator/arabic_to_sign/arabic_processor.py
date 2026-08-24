# arabic_to_sign/arabic_processor.py

"""
Arabic text processor for Arabic → Sign direction.
Handles diacritics, word variants, and fuzzy matching.

Usage:
    python arabic_to_sign/arabic_processor.py
"""

import re
import json
from difflib import SequenceMatcher
from pathlib import Path

import sys
sys.path.append(str(Path(__file__).parent.parent))

from config.settings import VOCABULARY_FILE
from utils.helpers import setup_logger, load_vocabulary

logger = setup_logger("ArabicProcessor")


# Manual Arabic variants that Google Translate misses
# Maps common Arabic forms → English word
ARABIC_VARIANTS = {
    # Hello
    "مرحبا": "hello",
    "مرحبًا": "hello",
    "اهلا": "hello",
    "أهلا": "hello",
    "سلام": "hello",

    # Goodbye
    "مع السلامة": "bye",
    "باي": "bye",

    # Thank you
    "شكرا": "thank you",
    "شكرًا": "thank you",
    "شكرا لك": "thank you",
    "شكرًا لك": "thank you",

    # Please
    "من فضلك": "please",
    "لو سمحت": "please",
    "رجاء": "please",

    # Sorry
    "اسف": "sorry",
    "آسف": "sorry",
    "اسفة": "sorry",

    # Yes / No
    "نعم": "yes",
    "ايوه": "yes",
    "أيوه": "yes",
    "لا": "no",

    # You
    "أنت": "you",
    "انت": "you",

    # Help
    "مساعدة": "help",
    "ساعدني": "help",
    "يساعد": "help",

    # Want / Need
    "اريد": "want",
    "أريد": "want",
    "يريد": "want",
    "عايز": "want",
    "عاوز": "want",
    "احتاج": "need",
    "أحتاج": "need",
    "يحتاج": "need",
    "محتاج": "need",

    # Eat / Drink
    "اكل": "eat",
    "أكل": "eat",
    "يأكل": "eat",
    "ياكل": "eat",
    "شرب": "drink",
    "يشرب": "drink",
    "اشرب": "drink",

    # Food / Water
    # "اكل" is deliberately NOT here: it is already mapped to "eat" above.
    # Listing it twice made the second entry win silently, so the verb sense was
    # unreachable and "اريد اكل" came out as "want food" instead of "want eat".
    "طعام": "food",
    "الطعام": "food",
    "ماء": "water",
    "ميه": "water",
    "مياه": "water",
    "مية": "water",

    # Good / Bad
    "جيد": "good",
    "كويس": "good",
    "حسن": "good",
    "سيء": "bad",
    "وحش": "bad",

    # Happy / Sad
    "سعيد": "happy",
    "فرحان": "happy",
    "حزين": "sad",
    "زعلان": "sad",

    # Pain / Doctor
    "الم": "pain",
    "ألم": "pain",
    "وجع": "pain",
    "طبيب": "doctor",
    "دكتور": "doctor",
    "الطبيب": "doctor",
    "الدكتور": "doctor",

    # Bathroom
    "حمام": "bathroom",
    "الحمام": "bathroom",
    "تواليت": "bathroom",

    # Family / Friend
    "عائلة": "family",
    "عيلة": "family",
    "اسرة": "family",
    "صديق": "friend",
    "صاحب": "friend",
    "صاحبي": "friend",

    # Name
    "اسم": "name",
    "اسمي": "name",
    "اسمك": "name",

    # Question words
    "ماذا": "what",
    "ايه": "what",
    "إيه": "what",
    "اين": "where",
    "أين": "where",
    "فين": "where",
    "متى": "when",
    "امتى": "when",
    "إمتى": "when",
    "كيف": "how",
    "ازاي": "how",
    "إزاي": "how",

    # Stop / Go
    "توقف": "stop",
    "قف": "stop",
    "وقف": "stop",
    "اذهب": "go",
    "روح": "go",
    "امشي": "go",

    # Love / Like
    "حب": "love",
    "بحبك": "love",
    "احبك": "love",
    "يحب": "like",
    "بحب": "like",

    # Home / School / Work
    "بيت": "home",
    "البيت": "home",
    "منزل": "home",
    "مدرسة": "school",
    "المدرسة": "school",
    "شغل": "work",
    "عمل": "work",

    # Book / Read / Write
    "كتاب": "book",
    "يقرأ": "read",
    "اقرأ": "read",
    "يكتب": "write",
    "اكتب": "write",

    # Sleep / Walk / Sit / Stand
    "نوم": "sleep",
    "ينام": "sleep",
    "يمشي": "walk",
    "امشي": "walk",
    "يجلس": "sit",
    "اجلس": "sit",
    "يقف": "stand",
    "قوم": "stand",

    # Big / Small / Hot / Cold / New / Old
    "كبير": "big",
    "صغير": "small",
    "حار": "hot",
    "بارد": "cold",
    "جديد": "new",
    "قديم": "old",
}


# Multi-word Arabic phrases to English sign lists.
#
# Every target below is checked against what the animator can actually render.
# Words that no clip exists for (news, morning, afternoon, night, finish, okay,
# hope, do, understand, not, let, goodbye) were repointed to a genuine synonym
# where one exists, and only where one exists — a phrase that would need a
# missing sign keeps the closest renderable subset instead of borrowing an
# unrelated sign, so the UI reports honestly rather than showing the wrong word.
PHRASE_MAP = {
    "ايه الاخبار": ["how", "you"],          # "what news" — news has no clip
    "عامل ايه": ["how", "you"],
    "ازيك": ["how", "you"],
    "صباح الخير": ["hello", "good"],        # morning has no clip
    "مساء الخير": ["hello", "good"],        # afternoon has no clip
    "تصبح على خير": ["good", "sleep"],      # night has no clip
    "اهلا وسهلا": ["welcome"],
    "من فضلك": ["please"],
    "لو سمحت": ["please"],
    "شكرا لك": ["thank you"],               # "thank you" is one vocabulary entry
    "مع السلامه": ["bye"],                  # goodbye has no clip; bye does
    "عفوا": ["welcome"],
    "بتعمل ايه": ["what", "action"],        # do has no clip
    "رايح فين": ["where", "go"],
    "عايز ايه": ["what", "want"],
    "محتاج ايه": ["what", "need"],
    "انا عايز": ["i", "want"],
    "انا محتاج": ["i", "need"],
    "انا مش فاهم": ["i", "no"],             # not/understand have no clips
    "مش عارف": ["no"],
    "يلا بينا": ["go"],                     # let has no clip
    "خلاص": ["stop"],                       # finish has no clip
    "تمام": ["good"],
    "ماشي": ["ok"],
    "حاضر": ["ok"],
    "ان شاء الله": ["maybe"],               # hope has no clip
}

# English contractions
CONTRACTIONS = {
    "gonna": "going to",
    "wanna": "want to",
    "gotta": "got to",
    "ain't": "not",
    "can't": "cannot",
    "won't": "will not",
    "don't": "do not",
    "i'm": "i am",
    "i'll": "i will",
    "it's": "it is",
    "that's": "that is",
    "what's": "what is",
    "how's": "how is",
    "let's": "let us",
    "y'all": "you all",
}


class ArabicProcessor:
    """
    Processes Arabic text and maps words to English
    for sign language video lookup.
    """

    def __init__(self):
        self.vocab = None
        self.ar_to_en_clean = {}
        self.phrase_map_clean = {}

        if VOCABULARY_FILE.exists():
            self.vocab = load_vocabulary(VOCABULARY_FILE)
            logger.info(f"Vocabulary loaded: {self.vocab['total_words']} words")
            self._build_clean_mapping()
        else:
            logger.error("Vocabulary file not found!")

    def _strip_diacritics(self, text):
        """Remove Arabic diacritics (tashkeel)."""
        diacritics = re.compile(r'[\u0617-\u061A\u064B-\u0652]')
        return diacritics.sub('', text)

    def _normalize_arabic(self, text):
        """Normalize Arabic letters (أإآ -> ا, ى -> ي) and strip diacritics."""
        text = self._strip_diacritics(text)
        text = re.sub(r'[أإآ]', 'ا', text)
        text = re.sub(r'ى', 'ي', text)
        # normalize taa marbutah to haa if desired, but user just said أ and ي
        return text

    def _build_clean_mapping(self):
        """
        Build a diacritic-free version of ar_to_en mapping.
        This way مرحبا matches مرحبًا.
        """

        ar_to_en = self.vocab.get("ar_to_en", {})

        # Add vocabulary mappings (stripped)
        for arabic, english in ar_to_en.items():
            clean = self._normalize_arabic(arabic).strip()
            if clean:
                self.ar_to_en_clean[clean] = english

        # Add manual variants (stripped)
        for arabic, english in ARABIC_VARIANTS.items():
            clean = self._normalize_arabic(arabic).strip()
            if clean:
                self.ar_to_en_clean[clean] = english

        self.phrase_map_clean = {}
        for ar_phrase, en_list in PHRASE_MAP.items():
            clean_phrase = self._normalize_arabic(ar_phrase).strip()
            if clean_phrase:
                self.phrase_map_clean[clean_phrase] = en_list

        logger.info(f"Clean mapping built: {len(self.ar_to_en_clean)} entries")

    def _strip_affixes(self, word):
        """Try removing common Arabic prefixes and suffixes to find a match."""
        prefixes = ["بال", "وال", "فال", "كال", "لل", "ال", "بـ", "و", "ف", "ك", "ل", "ب"]
        suffixes = ["ين", "ون", "ات", "ها", "هم", "نا", "ني", "ه", "ك", "ي", "ة"]

        # A stem shorter than this is not a word, it is a fragment. Without the
        # guard, single-letter prefixes like "و" or "ب" chopped two-letter words
        # down to one letter and that letter happened to match unrelated
        # entries — that is where the confident-but-wrong translations came from.
        MIN_STEM = 3

        # normalize taa marbouta
        if word.endswith("ة"):
            w_ha = word[:-1] + "ه"
            w_none = word[:-1]
            if len(w_ha) >= MIN_STEM and w_ha in self.ar_to_en_clean:
                return self.ar_to_en_clean[w_ha]
            if len(w_none) >= MIN_STEM and w_none in self.ar_to_en_clean:
                return self.ar_to_en_clean[w_none]

        def check(w):
            if len(w) < MIN_STEM:
                return None
            hit = self.ar_to_en_clean.get(w)
            if hit:
                return hit
            # A taa marbuta turns into a plain taa before a suffix
            # ("مدرسة" + "نا" -> "مدرستنا"), so restore it after stripping.
            # Without this, "مدرستنا" fell through to the fuzzy pass and matched
            # the shorter root "مدرس" (teacher) instead of "مدرسة" (school).
            if w.endswith("ت"):
                return self.ar_to_en_clean.get(w[:-1] + "ة") or \
                       self.ar_to_en_clean.get(w[:-1] + "ه")
            return None

        # Try prefix first
        for p in prefixes:
            if word.startswith(p):
                hit = check(word[len(p):])
                if hit:
                    return hit

        # Try suffix
        for s in suffixes:
            if word.endswith(s):
                hit = check(word[:-len(s)])
                if hit:
                    return hit

        # Try both
        for p in prefixes:
            if word.startswith(p):
                w = word[len(p):]
                for s in suffixes:
                    if w.endswith(s):
                        hit = check(w[:-len(s)])
                        if hit:
                            return hit
        return None

    def clean_text(self, text):
        """Clean Arabic text."""

        if not text:
            return ""

        # Special phrase mapping
        text = text.replace("كيف حالك", "كيف انت")

        # Remove diacritics
        text = self._strip_diacritics(text)

        # Remove punctuation
        text = re.sub(r'[^\w\s]', ' ', text)

        # Remove extra spaces
        text = re.sub(r'\s+', ' ', text).strip()

        return text

    def tokenize(self, text):
        """Split Arabic text into words."""
        cleaned = self.clean_text(text)
        return cleaned.split()

    def find_english(self, arabic_word):
        """
        Find English translation for an Arabic word.
        Tries: exact match → stripped match → fuzzy match
        """
        # Try 0: If the word is already English, pass it through directly
        import re
        if re.match(r'^[a-zA-Z]+$', arabic_word):
            return arabic_word.lower()

        # Try 1: Exact match in variants
        if arabic_word in ARABIC_VARIANTS:
            return ARABIC_VARIANTS[arabic_word]

        # Try 2: Exact match in vocab
        if self.vocab:
            ar_to_en = self.vocab.get("ar_to_en", {})
            if arabic_word in ar_to_en:
                return ar_to_en[arabic_word]

        # Try 3: Stripped match
        clean_word = self._normalize_arabic(arabic_word).strip()
        if clean_word in self.ar_to_en_clean:
            return self.ar_to_en_clean[clean_word]

        # Try 4: Remove ال (the) prefix
        if clean_word.startswith("ال"):
            without_al = clean_word[2:]
            if without_al in self.ar_to_en_clean:
                return self.ar_to_en_clean[without_al]

        # Try 4.5: Strip other affixes
        stripped = self._strip_affixes(clean_word)
        if stripped:
            return stripped

        # Try 5: Fuzzy. Two rules, both deliberately strict:
        #   * containment needs a 4-character-or-longer known word, and the
        #     LONGEST such match wins. The old rule accepted any 3-letter
        #     substring and returned whichever dict entry came first, so a
        #     3-letter root buried in a long word decided the translation.
        #   * otherwise fall back to whole-word similarity at 0.80, which
        #     catches typos without matching merely-related roots.
        best_en, best_len = None, 0
        for known_ar, known_en in self.ar_to_en_clean.items():
            if len(known_ar) < 4:
                continue
            if known_ar in clean_word or clean_word in known_ar:
                if len(known_ar) > best_len:
                    best_en, best_len = known_en, len(known_ar)
        if best_en:
            return best_en

        if len(clean_word) >= 3:
            best_en, best_score = None, 0.0
            for known_ar, known_en in self.ar_to_en_clean.items():
                score = SequenceMatcher(None, clean_word, known_ar).ratio()
                if score > best_score:
                    best_en, best_score = known_en, score
            if best_score >= 0.80:
                return best_en

        return None

    def process(self, arabic_text):
        """
        Full pipeline: Arabic text → English sign words.
        """
        # Expand English contractions
        for contraction, expansion in CONTRACTIONS.items():
            arabic_text = re.sub(r'\b' + re.escape(contraction) + r'\b', expansion, arabic_text, flags=re.IGNORECASE)

        tokens = self.tokenize(arabic_text)
        mapped = []
        sign_words = []
        sign_pairs = []
        unknown = []

        def emit(arabic_src, en_list):
            """Record one Arabic span and every English sign it produced.

            sign_pairs is the aligned view: one entry per sign, each carrying the
            Arabic text it came from. Callers used to zip sign_words against the
            found entries of `mapped`, which breaks the moment one Arabic phrase
            expands to two signs — every later caption shifted by one, so the
            avatar highlighted the wrong Arabic word for the rest of the sentence.
            """
            for en in en_list:
                sign_words.append(en)
                sign_pairs.append({"english": en, "arabic": arabic_src})

        i = 0
        while i < len(tokens):
            # Try 3-word phrase
            if i + 2 < len(tokens):
                phrase = " ".join(tokens[i:i+3])
                phrase_clean = self._normalize_arabic(phrase).strip()
                if phrase_clean in self.phrase_map_clean:
                    en_list = self.phrase_map_clean[phrase_clean]
                    mapped.append({"arabic": phrase, "english": " ".join(en_list), "found": True})
                    emit(phrase, en_list)
                    i += 3
                    continue

            # Try 2-word phrase
            if i + 1 < len(tokens):
                phrase = " ".join(tokens[i:i+2])
                phrase_clean = self._normalize_arabic(phrase).strip()
                if phrase_clean in self.phrase_map_clean:
                    en_list = self.phrase_map_clean[phrase_clean]
                    mapped.append({"arabic": phrase, "english": " ".join(en_list), "found": True})
                    emit(phrase, en_list)
                    i += 2
                    continue

            # Try single word
            word = tokens[i]
            word_clean = self._normalize_arabic(word).strip()
            if word_clean in self.phrase_map_clean:
                en_list = self.phrase_map_clean[word_clean]
                mapped.append({"arabic": word, "english": " ".join(en_list), "found": True})
                emit(word, en_list)
                i += 1
                continue

            english = self.find_english(word)
            if english:
                mapped.append({"arabic": word, "english": english, "found": True})
                # Kept whole on purpose: several vocabulary entries are multi-word
                # glosses that are single signs ("thank you", "fall in love"), so
                # splitting on the space would destroy the lookup key.
                emit(word, [english])
            else:
                mapped.append({"arabic": word, "english": None, "found": False})
                unknown.append(word)
            i += 1

        return {
            "original": arabic_text,
            "cleaned": self.clean_text(arabic_text),
            "words": mapped,
            "sign_words": sign_words,
            "sign_pairs": sign_pairs,
            "unknown_words": unknown,
        }


# ============================================================
# QUICK TEST
# ============================================================

if __name__ == "__main__":
    print("=== Testing Arabic Processor (Fixed) ===")
    print()

    processor = ArabicProcessor()

    test_sentences = [
        "ايه الاخبار",
        "انا عايز ميه",
        "صباح الخير",
        "عامل ايه النهارده",
        "i'm gonna eat",
        "بالبيت",
        "مدرستنا",
        "كتابي",
    ]

    for sentence in test_sentences:
        print(f"Input  : {sentence}")
        result = processor.process(sentence)
        print(f"Signs  : {result['sign_words']}")
        if result["unknown_words"]:
            print(f"Unknown: {result['unknown_words']}")
        for w in result["words"]:
            status = "✅" if w["found"] else "❌"
            eng = w["english"] or "???"
            print(f"  {status} {w['arabic']} → {eng}")
        print()

    print("Tests complete! ✅")