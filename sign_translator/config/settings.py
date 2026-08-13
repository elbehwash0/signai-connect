# config/settings.py

import os
from pathlib import Path

# ============================================================
# PATH CONFIGURATIONS
# ============================================================

# Project root = the sign_translator folder
PROJECT_ROOT = Path(__file__).parent.parent

# Data directories
DATA_DIR = PROJECT_ROOT / "data"
RAW_VIDEO_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"
SIGN_VIDEOS_DIR = DATA_DIR / "sign_videos"

# Model directory
MODEL_DIR = PROJECT_ROOT / "models" / "checkpoints"

# Config directory
CONFIG_DIR = PROJECT_ROOT / "config"
VOCABULARY_FILE = CONFIG_DIR / "vocabulary.json"

# ============================================================
# MODEL HYPERPARAMETERS
# ============================================================

SEQUENCE_LENGTH = 30          # Number of frames per video clip
NUM_POSE_LANDMARKS = 33       # MediaPipe pose landmarks
NUM_HAND_LANDMARKS = 21       # MediaPipe hand landmarks (per hand)
LANDMARK_DIMS = 3             # x, y, z coordinates

# Total features per frame = (33 + 21 + 21) * 3 = 225
NUM_TOTAL_LANDMARKS = NUM_POSE_LANDMARKS + (NUM_HAND_LANDMARKS * 2)
FEATURE_DIM = NUM_TOTAL_LANDMARKS * LANDMARK_DIMS  # 225

# LSTM settings
HIDDEN_SIZE = 256
NUM_LSTM_LAYERS = 2
DROPOUT = 0.3

# Training settings
BATCH_SIZE = 32
LEARNING_RATE = 0.001
NUM_EPOCHS = 100
PATIENCE = 15                 # Early stopping: stop if no improvement for 15 epochs

# ============================================================
# VOCABULARY SETTINGS
# ============================================================

INITIAL_VOCAB_SIZE = 30       # Start with 30 words

# ============================================================
# MEDIAPIPE SETTINGS
# ============================================================

MP_DETECTION_CONFIDENCE = 0.5
MP_TRACKING_CONFIDENCE = 0.5

# ============================================================
# CAMERA SETTINGS
# ============================================================

CAMERA_INDEX = 0              # Default webcam
CAMERA_FPS = 30
CAMERA_WIDTH = 640
CAMERA_HEIGHT = 480

# ============================================================
# FEATURE EMPHASIS (Solution 1: Hand-focused weighting)
# ============================================================
# Multiplier applied to hand landmarks (indices 99-224) to make the model
# focus more on finger details vs overall body position.
# Higher = model relies more on hand shape (good for similar-position signs)
# Lower  = model uses more body context (good for distinct gross motions)
# Recommended: 1.3 - 2.0
HAND_EMPHASIS = 1.7

# Index where hand landmarks start in the 225-dim feature vector
# (99 pose features = 33 landmarks × 3 coords)
HAND_FEATURE_START = 99

# ============================================================
# CREATE ALL DIRECTORIES
# ============================================================

for directory in [RAW_VIDEO_DIR, PROCESSED_DIR, SIGN_VIDEOS_DIR, MODEL_DIR, CONFIG_DIR]:
    directory.mkdir(parents=True, exist_ok=True)


# ============================================================
# QUICK TEST: Run this file directly to verify paths
# ============================================================

if __name__ == "__main__":
    print("=== Sign Translator Settings ===")
    print(f"Project Root  : {PROJECT_ROOT}")
    print(f"Data Dir      : {DATA_DIR}")
    print(f"Raw Videos    : {RAW_VIDEO_DIR}")
    print(f"Processed     : {PROCESSED_DIR}")
    print(f"Sign Videos   : {SIGN_VIDEOS_DIR}")
    print(f"Model Dir     : {MODEL_DIR}")
    print(f"Vocabulary    : {VOCABULARY_FILE}")
    print(f"Feature Dim   : {FEATURE_DIM}")
    print(f"Sequence Len  : {SEQUENCE_LENGTH}")
    print()
    print("All directories created successfully!")