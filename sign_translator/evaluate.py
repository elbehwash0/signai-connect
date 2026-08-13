# evaluate.py

"""
Evaluate the trained model and show detailed results.

Usage:
    python evaluate.py
"""

import json
import numpy as np
import torch
from pathlib import Path
from sklearn.metrics import (
    classification_report,
    confusion_matrix,
    accuracy_score,
    top_k_accuracy_score,
)
import matplotlib.pyplot as plt
import seaborn as sns

from config.settings import PROCESSED_DIR, MODEL_DIR, HAND_EMPHASIS, HAND_FEATURE_START
from models.gesture_recognizer import GestureRecognizer
from utils.helpers import (
    setup_logger,
    set_seed,
    get_device,
    load_label_mapping,
    load_vocabulary,
)
from config.settings import VOCABULARY_FILE

logger = setup_logger("Evaluator")


def evaluate():
    """Full evaluation of the trained model."""

    print("=" * 55)
    print("  Model Evaluation")
    print("=" * 55)
    print()

    set_seed(42)
    device = get_device()

    # ---- Load Data ----
    X_data = np.load(PROCESSED_DIR / "X_data.npy")
    y_data = np.load(PROCESSED_DIR / "y_data.npy")
    word_to_idx, idx_to_word, num_classes = load_label_mapping(
        PROCESSED_DIR / "label_mapping.json"
    )

    logger.info(f"Dataset: {X_data.shape}")
    logger.info(f"Classes: {num_classes}")

    # ---- Load Model ----
    model_path = MODEL_DIR / "best_model.pth"
    if not model_path.exists():
        logger.error("No trained model found! Run train.py first.")
        return

    model, checkpoint = GestureRecognizer.load_model(model_path, device)
    logger.info(f"Model loaded (epoch {checkpoint.get('epoch', '?')})")
    logger.info(f"Training val_acc was: {checkpoint.get('val_acc', '?'):.4f}")
    print()

    # ---- Apply hand emphasis (must match training!) ----
    X_emphasized = X_data.copy()
    X_emphasized[..., HAND_FEATURE_START:] *= HAND_EMPHASIS
    logger.info(f"Applied hand emphasis: {HAND_EMPHASIS}x to features [{HAND_FEATURE_START}:]")

    # ---- Predict All Samples ----
    model.eval()
    all_preds = []
    all_probs = []

    with torch.no_grad():
        for i in range(len(X_emphasized)):
            x = torch.tensor(X_emphasized[i], dtype=torch.float32).unsqueeze(0).to(device)
            logits = model(x)
            probs = torch.softmax(logits, dim=1).squeeze().cpu().numpy()
            pred = np.argmax(probs)

            all_preds.append(pred)
            all_probs.append(probs)

    all_preds = np.array(all_preds)
    all_probs = np.array(all_probs)

    # ---- Overall Accuracy ----
    accuracy = accuracy_score(y_data, all_preds)
    print(f"Overall Accuracy: {accuracy:.4f} ({accuracy*100:.1f}%)")

    # Top-3 and Top-5 accuracy
    if num_classes >= 3:
        top3 = top_k_accuracy_score(y_data, all_probs, k=3)
        print(f"Top-3 Accuracy  : {top3:.4f} ({top3*100:.1f}%)")
    if num_classes >= 5:
        top5 = top_k_accuracy_score(y_data, all_probs, k=5)
        print(f"Top-5 Accuracy  : {top5:.4f} ({top5*100:.1f}%)")
    print()

    # ---- Per-Class Report ----
    word_names = [idx_to_word[i] for i in range(num_classes)]

    print("Per-Class Results:")
    print("-" * 55)
    report = classification_report(
        y_data, all_preds,
        target_names=word_names,
        zero_division=0
    )
    print(report)

    # ---- Best and Worst Classes ----
    per_class_acc = {}
    for cls_idx in range(num_classes):
        mask = y_data == cls_idx
        if mask.sum() > 0:
            cls_acc = (all_preds[mask] == cls_idx).mean()
            per_class_acc[idx_to_word[cls_idx]] = cls_acc

    sorted_acc = sorted(per_class_acc.items(), key=lambda x: x[1], reverse=True)

    print("Best Recognized Words:")
    for word, acc in sorted_acc[:5]:
        print(f"  ✅ {word:15s} : {acc:.1%}")

    print()
    print("Worst Recognized Words:")
    for word, acc in sorted_acc[-5:]:
        print(f"  ❌ {word:15s} : {acc:.1%}")

    # ---- Show Arabic Translations ----
    if VOCABULARY_FILE.exists():
        vocab = load_vocabulary(VOCABULARY_FILE)
        en_to_ar = vocab.get("en_to_ar", {})

        print()
        print("Words with Arabic Translations:")
        print("-" * 55)
        for word, acc in sorted_acc:
            arabic = en_to_ar.get(word, "???")
            status = "✅" if acc >= 0.5 else "⚠️" if acc >= 0.3 else "❌"
            print(f"  {status} {word:15s} → {arabic:15s} (acc: {acc:.1%})")

    # ---- Confusion Matrix ----
    cm = confusion_matrix(y_data, all_preds)
    
    plt.figure(figsize=(12, 10))
    sns.heatmap(
        cm, annot=True, fmt="d", cmap="Blues",
        xticklabels=word_names,
        yticklabels=word_names,
    )
    plt.title("Confusion Matrix")
    plt.xlabel("Predicted")
    plt.ylabel("Actual")
    plt.xticks(rotation=45, ha="right")
    plt.yticks(rotation=0)
    plt.tight_layout()

    cm_path = MODEL_DIR / "confusion_matrix.png"
    plt.savefig(cm_path, dpi=150)
    plt.close()
    print()
    logger.info(f"Confusion matrix saved: {cm_path}")

    # ---- Summary ----
    print()
    print("=" * 55)
    print("  Summary")
    print("=" * 55)
    print(f"  Total classes    : {num_classes}")
    print(f"  Total samples    : {len(X_data)}")
    print(f"  Overall accuracy : {accuracy:.1%}")
    if num_classes >= 5:
        print(f"  Top-5 accuracy   : {top5:.1%}")
    print(f"  Good words (>50%): {sum(1 for w,a in sorted_acc if a >= 0.5)}/{num_classes}")
    print(f"  Saved plots to   : {MODEL_DIR}")
    print("=" * 55)


if __name__ == "__main__":
    evaluate()