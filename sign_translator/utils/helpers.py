# utils/helpers.py

"""
Shared utility functions used across the entire project.
"""

import json
import logging
import os
import random
import numpy as np
import torch
from pathlib import Path


# ============================================================
# LOGGING SETUP
# ============================================================

def setup_logger(name, level=logging.INFO):
    """Create a clean formatted logger."""

    logger = logging.getLogger(name)
    logger.setLevel(level)

    # Avoid duplicate handlers
    if not logger.handlers:
        handler = logging.StreamHandler()
        formatter = logging.Formatter(
            "%(asctime)s | %(name)s | %(levelname)s | %(message)s",
            datefmt="%H:%M:%S"
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)

    return logger


# ============================================================
# VOCABULARY LOADER
# ============================================================

def load_vocabulary(vocab_path):
    """
    Load the vocabulary JSON file.
    
    Returns:
        dict with keys: 'en_to_ar', 'ar_to_en', 'total_words'
    """

    vocab_path = Path(vocab_path)

    if not vocab_path.exists():
        raise FileNotFoundError(
            f"Vocabulary file not found: {vocab_path}\n"
            f"Run 'python config/generate_vocabulary.py' first!"
        )

    with open(vocab_path, "r", encoding="utf-8") as f:
        vocab = json.load(f)

    return vocab


def english_to_arabic(word, vocab):
    """Translate a single English word to Arabic using local dictionary."""

    en_to_ar = vocab.get("en_to_ar", {})
    word_lower = word.lower().strip()

    if word_lower in en_to_ar:
        return en_to_ar[word_lower]
    else:
        return None


def arabic_to_english(word, vocab):
    """Translate a single Arabic word to English using local dictionary."""

    ar_to_en = vocab.get("ar_to_en", {})
    word_clean = word.strip()

    if word_clean in ar_to_en:
        return ar_to_en[word_clean]
    else:
        return None


# ============================================================
# LABEL ENCODING
# ============================================================

def create_label_mapping(word_list):
    """
    Create word ↔ index mappings for model training.
    
    Args:
        word_list: list of English words (your chosen vocabulary)
    
    Returns:
        word_to_idx: dict {"hello": 0, "water": 1, ...}
        idx_to_word: dict {0: "hello", 1: "water", ...}
    """

    sorted_words = sorted(set(word_list))
    word_to_idx = {word: idx for idx, word in enumerate(sorted_words)}
    idx_to_word = {idx: word for word, idx in word_to_idx.items()}

    return word_to_idx, idx_to_word


def save_label_mapping(word_to_idx, idx_to_word, save_path):
    """Save label mappings to JSON."""

    mapping = {
        "word_to_idx": word_to_idx,
        "idx_to_word": {str(k): v for k, v in idx_to_word.items()},
        "num_classes": len(word_to_idx)
    }

    with open(save_path, "w", encoding="utf-8") as f:
        json.dump(mapping, f, ensure_ascii=False, indent=2)


def load_label_mapping(load_path):
    """Load label mappings from JSON."""

    with open(load_path, "r", encoding="utf-8") as f:
        mapping = json.load(f)

    word_to_idx = mapping["word_to_idx"]
    idx_to_word = {int(k): v for k, v in mapping["idx_to_word"].items()}
    num_classes = mapping["num_classes"]

    return word_to_idx, idx_to_word, num_classes


# ============================================================
# SEED (for reproducible results)
# ============================================================

def set_seed(seed=42):
    """Set random seed for reproducibility across all libraries."""

    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False
    os.environ["PYTHONHASHSEED"] = str(seed)


# ============================================================
# DEVICE DETECTION
# ============================================================

def get_device():
    """Get the best available device (GPU if available, else CPU)."""

    if torch.cuda.is_available():
        device = torch.device("cuda")
        gpu_name = torch.cuda.get_device_name(0)
        print(f"[Device] Using GPU: {gpu_name}")
    else:
        device = torch.device("cpu")
        print(f"[Device] Using CPU")

    return device


# ============================================================
# NUMPY ↔ TENSOR CONVERSION
# ============================================================

def numpy_to_tensor(np_array, dtype=torch.float32):
    """Convert numpy array to PyTorch tensor."""
    return torch.tensor(np_array, dtype=dtype)


def tensor_to_numpy(tensor):
    """Convert PyTorch tensor to numpy array."""
    return tensor.detach().cpu().numpy()

# Add this to utils/helpers.py

# ============================================================
# ARABIC TEXT ON OPENCV FRAMES
# ============================================================

from PIL import Image, ImageDraw, ImageFont
import cv2
import numpy as np

def put_arabic_text(frame, text, position, font_size=30, color=(0, 255, 0)):
    """
    Draw Arabic text on an OpenCV frame.
    OpenCV cannot render Arabic, so we use PIL.

    Args:
        frame: OpenCV BGR image (numpy array)
        text: Arabic text string
        position: (x, y) tuple
        font_size: size of the font
        color: BGR color tuple

    Returns:
        frame with Arabic text drawn
    """

    # Convert BGR to RGB for PIL
    frame_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    pil_image = Image.fromarray(frame_rgb)
    draw = ImageDraw.Draw(pil_image)

    # Try to load Arabic font
    try:
        # Windows Arabic fonts
        font_paths = [
            "C:/Windows/Fonts/arial.ttf",
            "C:/Windows/Fonts/tahoma.ttf",
            "C:/Windows/Fonts/segoeui.ttf",
        ]

        font = None
        for fp in font_paths:
            if Path(fp).exists():
                font = ImageFont.truetype(fp, font_size)
                break

        if font is None:
            font = ImageFont.load_default()

    except Exception:
        font = ImageFont.load_default()

    # Convert BGR color to RGB for PIL
    rgb_color = (color[2], color[1], color[0])

    # Reshape Arabic text for correct display
    try:
        import arabic_reshaper
        from bidi.algorithm import get_display

        reshaped = arabic_reshaper.reshape(text)
        display_text = get_display(reshaped)
    except ImportError:
        display_text = text

    # Draw text
    draw.text(position, display_text, font=font, fill=rgb_color)

    # Convert back to OpenCV BGR
    frame_result = cv2.cvtColor(np.array(pil_image), cv2.COLOR_RGB2BGR)

    return frame_result
# ============================================================
# QUICK TEST
# ============================================================

if __name__ == "__main__":
    print("=== Testing helpers.py ===")
    print()

    # Test logger
    logger = setup_logger("test")
    logger.info("Logger works!")

    # Test device
    device = get_device()

    # Test seed
    set_seed(42)
    print(f"✅ Seed set to 42")

    # Test label mapping
    words = ["hello", "water", "food", "help", "good"]
    w2i, i2w = create_label_mapping(words)
    print(f"✅ Label mapping: {w2i}")

    # Test vocabulary (only if file exists)
    from pathlib import Path
    vocab_path = Path(__file__).parent.parent / "config" / "vocabulary.json"

    if vocab_path.exists():
        vocab = load_vocabulary(vocab_path)
        print(f"✅ Vocabulary loaded: {vocab['total_words']} words")

        result = english_to_arabic("hello", vocab)
        print(f"✅ hello → {result}")

        result2 = arabic_to_english(result, vocab)
        print(f"✅ {result} → {result2}")
    else:
        print(f"⚠️  Vocabulary file not found (run generate_vocabulary.py first)")

    print()
    print("All tests passed! ✅")