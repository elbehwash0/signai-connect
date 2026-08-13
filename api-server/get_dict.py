import sys
import os
import json

# Add sign_translator to path so we can import
sign_translator_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'sign_translator'))
sys.path.append(sign_translator_dir)

from arabic_to_sign.sign_animator_v2 import SignAnimator
from arabic_to_sign.arabic_processor import ArabicProcessor

def get_words():
    try:
        animator = SignAnimator()
        processor = ArabicProcessor()

        available_en = set(animator.word_to_videos.keys())
        available_en.update(animator._load_fixed_words())
        available_en.update(animator._load_sfixed_words())

        # Invert ArabicProcessor's clean mapping to get en_to_ar
        en_to_ar = {}
        for ar, en in processor.ar_to_en_clean.items():
            en_lower = en.lower()
            # Keep the shortest/simplest Arabic word for each English meaning
            if en_lower not in en_to_ar or len(ar) < len(en_to_ar[en_lower]):
                en_to_ar[en_lower] = ar

        dictionary = []
        for en in available_en:
            ar = en_to_ar.get(en.lower(), en)
            if en.strip() and ar.strip():
                dictionary.append({'word': ar, 'english': en.title(), 'category': 'Vocabulary'})

        dictionary.sort(key=lambda x: x['word'])
        
        # Write directly to file to avoid PowerShell encoding corruption
        out_path = os.path.join(os.path.dirname(__file__), "dictionary.json")
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump(dictionary, f, ensure_ascii=False)
            
        print(f"Successfully wrote {len(dictionary)} words to dictionary.json")
    except Exception as e:
        print(f"ERROR: {str(e)}", file=sys.stderr)
        sys.exit(1)

if __name__ == '__main__':
    get_words()
