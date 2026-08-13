"""
Pre-cache all dictionary words by rendering their animation frames.
This runs ONCE to populate the JPEG frame cache for all words.
After this script completes, every dictionary word loads in <1 second.
"""
import json
import sys
import os
import time
import hashlib
import re
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

# Setup paths
SCRIPT_DIR = Path(__file__).resolve().parent
SIGN_TRANSLATOR_DIR = SCRIPT_DIR.parent.parent / "sign_translator"
API_SERVER_DIR = SCRIPT_DIR.parent.parent / "signai-connect" / "api-server"
PUBLIC_DIR = SCRIPT_DIR.parent.parent / "public"
ANIMATIONS_DIR = PUBLIC_DIR / "animations"

sys.path.insert(0, str(SIGN_TRANSLATOR_DIR))

from arabic_to_sign.sign_animator_v2 import SignAnimator

def normalize_arabic(text):
    """Mirror the normalizeArabic function from server.js"""
    t = re.sub(r'[\u0617-\u061A\u064B-\u0652]', '', text)  # strip diacritics
    t = t.replace('أ', 'ا').replace('إ', 'ا').replace('آ', 'ا')
    t = t.replace('ى', 'ي')
    return t

def get_session_id(sentence):
    """Mirror the sessionHash logic from server.js"""
    sentence_key = normalize_arabic(sentence.strip())
    session_hash = hashlib.md5(sentence_key.encode('utf-8')).hexdigest()
    return f"anim_{session_hash}"

def main():
    # Load dictionary
    dict_path = API_SERVER_DIR / "dictionary.json"
    if not dict_path.exists():
        print(f"ERROR: dictionary.json not found at {dict_path}")
        sys.exit(1)
    
    with open(dict_path, 'r', encoding='utf-8') as f:
        dictionary = json.load(f)
    
    print(f"Total dictionary words: {len(dictionary)}")
    
    # Check which are already cached
    ANIMATIONS_DIR.mkdir(parents=True, exist_ok=True)
    
    uncached = []
    cached_count = 0
    for entry in dictionary:
        word = entry.get('word', '')
        if not word.strip():
            continue
        session_id = get_session_id(word)
        manifest_path = ANIMATIONS_DIR / session_id / "manifest.json"
        if manifest_path.exists():
            cached_count += 1
        else:
            uncached.append(word)
    
    print(f"Already cached: {cached_count}")
    print(f"Need to cache: {len(uncached)}")
    
    if not uncached:
        print("ALL words are already cached! Nothing to do.")
        return
    
    # Initialize the animator
    print("Initializing SignAnimator...")
    animator = SignAnimator(width=800, height=600)
    
    # Import arabic processor for word translation
    from arabic_to_sign.arabic_processor import ArabicProcessor
    processor = ArabicProcessor()
    
    success = 0
    failed = 0
    skipped = 0
    total = len(uncached)
    start_time = time.time()
    
    for i, word in enumerate(uncached):
        session_id = get_session_id(word)
        frames_dir = str(ANIMATIONS_DIR / session_id)
        
        elapsed = time.time() - start_time
        rate = (i / elapsed) if elapsed > 0 and i > 0 else 0
        eta = ((total - i) / rate) if rate > 0 else 0
        
        print(f"[{i+1}/{total}] Caching '{word}' (session: {session_id[:12]}...) | "
              f"Rate: {rate:.1f} w/s | ETA: {eta/60:.0f}min", end="", flush=True)
        
        try:
            # Translate to english if needed
            result = processor.process(word)
            english_words = result["sign_words"]
            arabic_words = [m["arabic"] for m in result["words"] if m["found"]]
            
            if not english_words:
                print(f" -> SKIP (no translation)")
                skipped += 1
                continue
            
            # Check if the word has landmarks (can be rendered)
            has_data = False
            for ew in english_words:
                lm = animator.get_landmarks_for_word(ew)
                if lm is not None and len(lm) > 0:
                    has_data = True
                    break
            
            if not has_data:
                print(f" -> SKIP (no landmark data)")
                skipped += 1
                continue
            
            # Render the animation frames
            animator.animate_sentence(english_words, arabic_words=arabic_words, output_frames_dir=frames_dir)
            
            # Verify manifest was created
            manifest_path = Path(frames_dir) / "manifest.json"
            if manifest_path.exists():
                with open(manifest_path) as mf:
                    manifest = json.load(mf)
                print(f" -> OK ({manifest.get('totalFrames', 0)} frames)")
                success += 1
            else:
                print(f" -> FAIL (no manifest)")
                failed += 1
                
        except Exception as e:
            print(f" -> ERROR: {e}")
            failed += 1
    
    elapsed = time.time() - start_time
    print(f"\n{'='*60}")
    print(f"Pre-cache complete in {elapsed/60:.1f} minutes")
    print(f"  Success: {success}")
    print(f"  Skipped: {skipped}")
    print(f"  Failed:  {failed}")
    print(f"  Total cached: {cached_count + success}")
    print(f"{'='*60}")

if __name__ == "__main__":
    main()
