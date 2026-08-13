# train.py

"""
Optimized training pipeline for Sign Language Gesture Recognition.

Improvements over v1:
  • Stratified train/val split (no class with 0 val samples)
  • On-the-fly augmentation (fresh noise per epoch, not pre-baked)
  • Smart horizontal mirror (only mirrors symmetric signs)
  • Class-balanced sampling (WeightedRandomSampler)
  • Class-weighted, label-smoothed CrossEntropy loss
  • AdamW + CosineAnnealingWarmRestarts with linear warmup
  • Gradient clipping
  • Mixup regularization (landmark sequences)
  • Per-class metrics + tiny-class warnings
  • Dataset signature stamped into checkpoint (stale-model detection)
  • Reproducible seeds across all libs

Usage:
    python train.py
    python train.py --resume    # resume from last checkpoint
"""

import json
import argparse
import random
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import Dataset, DataLoader, Subset, WeightedRandomSampler
from sklearn.model_selection import train_test_split
from sklearn.metrics import f1_score
from pathlib import Path
import matplotlib.pyplot as plt

from config.settings import (
    PROCESSED_DIR,
    MODEL_DIR,
    SEQUENCE_LENGTH,
    FEATURE_DIM,
    BATCH_SIZE,
    LEARNING_RATE,
    NUM_EPOCHS,
    PATIENCE,
    HAND_EMPHASIS,
    HAND_FEATURE_START,
)

from models.gesture_recognizer import GestureRecognizer
from utils.helpers import (
    setup_logger,
    get_device,
    load_label_mapping,
)

logger = setup_logger("Trainer")


# ============================================================
# REPRODUCIBILITY
# ============================================================

def set_all_seeds(seed=42):
    """Seed everything for reproducible runs."""
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False


# ============================================================
# AUGMENTATION (on-the-fly, per-sample)
# ============================================================

# Words where horizontal mirror would change meaning.
# Extend this list based on your vocabulary.
NON_MIRRORABLE_WORDS = {
    "i", "me", "my", "mine",
    "you", "your", "yours",
    "he", "him", "his",
    "she", "her", "hers",
    "left", "right",
    "name",
}

# ============================================================
# HAND EMPHASIS (Solution 1)
# ============================================================

def apply_hand_emphasis(x, weight=HAND_EMPHASIS):
    """
    Amplify hand landmarks vs pose. Forces the model to weight
    finger details more, which helps distinguish similar-position signs
    (e.g. yes/you/need — all hand-near-chest with different finger shapes).

    Args:
        x: numpy array of shape (..., FEATURE_DIM)
        weight: multiplier for hand features (>1.0 emphasizes hands)
    Returns:
        new array with hand features scaled
    """
    if weight == 1.0:
        return x
    out = x.copy() if isinstance(x, np.ndarray) else x.clone()
    out[..., HAND_FEATURE_START:] *= weight
    return out



class LandmarkAugmenter:
    """
    Per-sample stochastic augmentation for landmark sequences.
    Applied during __getitem__ so every epoch sees fresh variations.
    """

    def __init__(self, idx_to_word=None, training=True):
        self.idx_to_word = idx_to_word or {}
        self.training = training
        # Build mirrorable-class lookup
        self.non_mirror_classes = {
            i for i, w in self.idx_to_word.items()
            if w.lower() in NON_MIRRORABLE_WORDS
        }

    def __call__(self, x, label):
        """
        x: numpy (SEQUENCE_LENGTH, FEATURE_DIM)
        label: int
        """
        # Always apply hand emphasis (training and val)
        x = apply_hand_emphasis(x)

        if not self.training:
            return x

        x = x.copy()

        # 1. Time shift (70%)
        if np.random.random() < 0.7:
            x = self._time_shift(x, max_shift=3)

        # 2. Gaussian noise (50%)
        if np.random.random() < 0.5:
            x = x + np.random.randn(*x.shape).astype(np.float32) * 0.005

        # 3. Random scale (40%)
        if np.random.random() < 0.4:
            x = x * np.random.uniform(0.95, 1.05)

        # 4. Time stretch (30%) — speed up or slow down
        if np.random.random() < 0.3:
            x = self._time_stretch(x, factor=np.random.uniform(0.9, 1.1))

        # 5. Frame dropout (20%) — drop 1-2 frames
        if np.random.random() < 0.2:
            x = self._frame_dropout(x, num_drop=np.random.randint(1, 3))

        # 6. Smart horizontal mirror (50%, only if symmetric class)
        if (np.random.random() < 0.5 and
                label not in self.non_mirror_classes):
            x = self._mirror_horizontal(x)

        return x

    @staticmethod
    def _time_shift(x, max_shift=3):
        shift = np.random.randint(-max_shift, max_shift + 1)
        if shift > 0:
            return np.concatenate(
                [np.zeros((shift, x.shape[1]), dtype=x.dtype), x[:-shift]],
                axis=0
            )
        elif shift < 0:
            return np.concatenate(
                [x[-shift:], np.zeros((-shift, x.shape[1]), dtype=x.dtype)],
                axis=0
            )
        return x

    @staticmethod
    def _time_stretch(x, factor=1.0):
        T, F_ = x.shape
        new_T = max(2, int(round(T * factor)))
        # Linear interp along time
        old_idx = np.linspace(0, T - 1, new_T)
        floor = np.floor(old_idx).astype(int)
        ceil = np.minimum(floor + 1, T - 1)
        frac = (old_idx - floor)[:, None]
        stretched = x[floor] * (1 - frac) + x[ceil] * frac
        # Resize back to T
        if new_T == T:
            return stretched.astype(x.dtype)
        out_idx = np.linspace(0, new_T - 1, T)
        f2 = np.floor(out_idx).astype(int)
        c2 = np.minimum(f2 + 1, new_T - 1)
        fr2 = (out_idx - f2)[:, None]
        return (stretched[f2] * (1 - fr2) + stretched[c2] * fr2).astype(x.dtype)

    @staticmethod
    def _frame_dropout(x, num_drop=1):
        x = x.copy()
        T = x.shape[0]
        drop_idx = np.random.choice(T, size=min(num_drop, T - 1), replace=False)
        for di in drop_idx:
            # Replace dropped frame with neighbor average
            prev_idx = max(0, di - 1)
            next_idx = min(T - 1, di + 1)
            x[di] = (x[prev_idx] + x[next_idx]) / 2.0
        return x

    @staticmethod
    def _mirror_horizontal(x):
        """Flip x-coords + swap left/right hands."""
        m = x.copy()
        # Flip x of every (x,y,z) triplet
        for i in range(0, x.shape[1], 3):
            m[:, i] = 1.0 - m[:, i]
        # Swap left hand (99-161) and right hand (162-224)
        left = m[:, 99:162].copy()
        right = m[:, 162:225].copy()
        m[:, 99:162] = right
        m[:, 162:225] = left
        return m


# ============================================================
# DATASET
# ============================================================

class SignLanguageDataset(Dataset):
    """
    PyTorch Dataset with on-the-fly augmentation.
    """

    def __init__(self, X, y, augmenter=None):
        self.X = X.astype(np.float32)
        self.y = y.astype(np.int64)
        self.augmenter = augmenter

    def __len__(self):
        return len(self.X)

    def __getitem__(self, idx):
        x = self.X[idx]
        y = int(self.y[idx])
        if self.augmenter is not None:
            x = self.augmenter(x, y)
        return torch.from_numpy(x), torch.tensor(y, dtype=torch.long)


# ============================================================
# MIXUP
# ============================================================

def mixup_batch(x, y, num_classes, alpha=0.2):
    """
    Mixup regularization. Returns mixed inputs and a pair of labels with lam.
    """
    lam = np.random.beta(alpha, alpha) if alpha > 0 else 1.0
    lam = max(lam, 1 - lam)  # bias toward less aggressive mix
    idx = torch.randperm(x.size(0), device=x.device)
    mixed_x = lam * x + (1 - lam) * x[idx]
    return mixed_x, y, y[idx], lam


def mixup_loss(criterion, logits, y_a, y_b, lam):
    return lam * criterion(logits, y_a) + (1 - lam) * criterion(logits, y_b)


# ============================================================
# WARMUP + COSINE SCHEDULER
# ============================================================

class WarmupCosineScheduler:
    """
    Linear warmup then cosine annealing with restarts.
    """
    def __init__(self, optimizer, warmup_epochs, total_epochs,
                 base_lr, min_lr=1e-6, restart_period=0):
        self.optimizer = optimizer
        self.warmup_epochs = warmup_epochs
        self.total_epochs = total_epochs
        self.base_lr = base_lr
        self.min_lr = min_lr
        self.restart_period = restart_period or total_epochs
        self.epoch = 0

    def step(self):
        self.epoch += 1
        if self.epoch <= self.warmup_epochs:
            lr = self.base_lr * (self.epoch / max(1, self.warmup_epochs))
        else:
            # cosine within current restart period
            t = (self.epoch - self.warmup_epochs) % self.restart_period
            T = self.restart_period
            cos = 0.5 * (1 + np.cos(np.pi * t / T))
            lr = self.min_lr + (self.base_lr - self.min_lr) * cos

        for g in self.optimizer.param_groups:
            g["lr"] = lr
        return lr


# ============================================================
# TRAIN / VAL EPOCHS
# ============================================================

def train_one_epoch(model, loader, criterion, optimizer, device,
                    num_classes, use_mixup=True, grad_clip=1.0):
    model.train()
    total_loss, correct, total = 0.0, 0, 0
    all_preds, all_targets = [], []

    for X_batch, y_batch in loader:
        X_batch = X_batch.to(device)
        y_batch = y_batch.to(device)

        if use_mixup and np.random.random() < 0.5:
            mixed_x, y_a, y_b, lam = mixup_batch(X_batch, y_batch, num_classes)
            logits = model(mixed_x)
            loss = mixup_loss(criterion, logits, y_a, y_b, lam)
            preds = logits.argmax(dim=1)
            # For accuracy tracking, count toward whichever label has higher weight
            ref = y_a if lam >= 0.5 else y_b
            correct += (preds == ref).sum().item()
        else:
            logits = model(X_batch)
            loss = criterion(logits, y_batch)
            preds = logits.argmax(dim=1)
            correct += (preds == y_batch).sum().item()

        optimizer.zero_grad()
        loss.backward()
        if grad_clip:
            torch.nn.utils.clip_grad_norm_(model.parameters(), grad_clip)
        optimizer.step()

        total_loss += loss.item() * X_batch.size(0)
        total += y_batch.size(0)
        all_preds.append(preds.detach().cpu().numpy())
        all_targets.append(y_batch.detach().cpu().numpy())

    avg_loss = total_loss / max(1, total)
    acc = correct / max(1, total)
    f1 = f1_score(
        np.concatenate(all_targets),
        np.concatenate(all_preds),
        average="macro", zero_division=0
    )
    return avg_loss, acc, f1


@torch.no_grad()
def validate(model, loader, criterion, device):
    model.eval()
    total_loss, correct, total = 0.0, 0, 0
    all_preds, all_targets = [], []

    for X_batch, y_batch in loader:
        X_batch = X_batch.to(device)
        y_batch = y_batch.to(device)
        logits = model(X_batch)
        loss = criterion(logits, y_batch)
        preds = logits.argmax(dim=1)

        total_loss += loss.item() * X_batch.size(0)
        correct += (preds == y_batch).sum().item()
        total += y_batch.size(0)
        all_preds.append(preds.cpu().numpy())
        all_targets.append(y_batch.cpu().numpy())

    avg_loss = total_loss / max(1, total)
    acc = correct / max(1, total)
    targets = np.concatenate(all_targets) if all_targets else np.array([])
    preds = np.concatenate(all_preds) if all_preds else np.array([])
    f1 = f1_score(targets, preds, average="macro", zero_division=0) if total else 0.0
    return avg_loss, acc, f1, preds, targets


# ============================================================
# PER-CLASS REPORT
# ============================================================

def per_class_report(preds, targets, idx_to_word):
    """Print per-class accuracy table."""
    if len(targets) == 0:
        return
    print()
    print("  📊 PER-CLASS VALIDATION ACCURACY")
    print(f"  {'─'*50}")
    print(f"  {'Word':<20} {'Samples':>8} {'Acc':>8}")
    print(f"  {'─'*20} {'─'*8} {'─'*8}")
    rows = []
    for cls_idx in sorted(set(targets.tolist())):
        mask = targets == cls_idx
        n = int(mask.sum())
        if n == 0:
            continue
        acc = float((preds[mask] == cls_idx).mean())
        rows.append((idx_to_word.get(cls_idx, f"#{cls_idx}"), n, acc))
    rows.sort(key=lambda r: r[2], reverse=True)
    for name, n, acc in rows:
        marker = "✅" if acc >= 0.8 else ("⚠️" if acc >= 0.5 else "❌")
        print(f"  {name:<20} {n:>8} {acc*100:>7.1f}% {marker}")
    print()


# ============================================================
# PLOTTING
# ============================================================

def plot_training_history(history, save_path):
    fig, axes = plt.subplots(1, 3, figsize=(18, 5))

    axes[0].plot(history["train_loss"], label="Train")
    axes[0].plot(history["val_loss"], label="Val")
    axes[0].set_title("Loss")
    axes[0].set_xlabel("Epoch")
    axes[0].set_yscale("log")
    axes[0].legend()
    axes[0].grid(True, alpha=0.3)

    axes[1].plot(history["train_acc"], label="Train")
    axes[1].plot(history["val_acc"], label="Val")
    axes[1].set_title("Accuracy")
    axes[1].set_xlabel("Epoch")
    axes[1].legend()
    axes[1].grid(True, alpha=0.3)

    axes[2].plot(history["train_f1"], label="Train")
    axes[2].plot(history["val_f1"], label="Val")
    axes[2].set_title("Macro F1")
    axes[2].set_xlabel("Epoch")
    axes[2].legend()
    axes[2].grid(True, alpha=0.3)

    plt.tight_layout()
    plt.savefig(save_path, dpi=120)
    plt.close()
    logger.info(f"Training plot saved: {save_path}")


# ============================================================
# DATASET SIGNATURE
# ============================================================

def load_dataset_signature():
    """Load signature saved by retrain_with_my_data.py (if any)."""
    sig_path = PROCESSED_DIR / "dataset_signature.json"
    if not sig_path.exists():
        return None
    try:
        with open(sig_path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


# ============================================================
# MAIN TRAINING
# ============================================================

def train(resume=False):
    print()
    print("=" * 60)
    print("  🏋️  Sign Language Model Training (Optimized)")
    print("=" * 60)
    print()

    set_all_seeds(42)
    device = get_device()

    # ---- Load data ----
    X_path = PROCESSED_DIR / "X_data.npy"
    y_path = PROCESSED_DIR / "y_data.npy"
    mapping_path = PROCESSED_DIR / "label_mapping.json"

    if not X_path.exists():
        logger.error(f"Dataset not found: {X_path}")
        logger.error("Run retrain_with_my_data.py first.")
        return

    X_data = np.load(X_path)
    y_data = np.load(y_path)
    word_to_idx, idx_to_word, num_classes = load_label_mapping(mapping_path)

    logger.info(f"Dataset: {X_data.shape}")
    logger.info(f"Classes: {num_classes}")

    # ---- Sanity ----
    if num_classes < 2:
        logger.error(f"❌ Need at least 2 classes (got {num_classes})")
        return

    # ---- Class distribution ----
    unique, counts = np.unique(y_data, return_counts=True)
    print("  Class distribution:")
    tiny = []
    for cls, cnt in zip(unique, counts):
        name = idx_to_word.get(int(cls), f"#{cls}")
        marker = ""
        if cnt < 5:
            marker = "  ⚠️ TINY"
            tiny.append(name)
        elif cnt < 15:
            marker = "  (low)"
        print(f"    {name:<20} : {cnt:>4} samples{marker}")
    print()

    if tiny:
        logger.warning(
            f"⚠️  {len(tiny)} class(es) have <5 samples — they may not learn well."
        )

    # ---- Stratified split ----
    # Falls back to plain split if any class has only 1 sample
    try:
        train_idx, val_idx = train_test_split(
            np.arange(len(y_data)),
            test_size=0.2,
            stratify=y_data,
            random_state=42,
        )
        logger.info("Split: stratified 80/20")
    except ValueError as e:
        logger.warning(f"Stratified split failed ({e}); using plain split")
        train_idx, val_idx = train_test_split(
            np.arange(len(y_data)), test_size=0.2, random_state=42
        )

    # ---- Datasets with augmentation ----
    train_aug = LandmarkAugmenter(idx_to_word=idx_to_word, training=True)
    # Val gets emphasis too (no random augmentation, just the deterministic boost)
    val_aug = LandmarkAugmenter(idx_to_word=idx_to_word, training=False)

    train_ds = SignLanguageDataset(X_data[train_idx], y_data[train_idx], train_aug)
    val_ds = SignLanguageDataset(X_data[val_idx], y_data[val_idx], val_aug)
    
    # ---- Class-balanced sampler ----
    train_labels = y_data[train_idx]
    class_counts = np.bincount(train_labels, minlength=num_classes).astype(np.float32)
    class_counts = np.maximum(class_counts, 1.0)
    class_weights = 1.0 / class_counts
    sample_weights = class_weights[train_labels]

    sampler = WeightedRandomSampler(
        weights=sample_weights,
        num_samples=len(train_labels),
        replacement=True,
    )

    train_loader = DataLoader(
        train_ds, batch_size=BATCH_SIZE, sampler=sampler,
        num_workers=0, pin_memory=(device.type == "cuda"),
    )
    val_loader = DataLoader(
        val_ds, batch_size=BATCH_SIZE, shuffle=False,
        num_workers=0, pin_memory=(device.type == "cuda"),
    )

    logger.info(f"Train: {len(train_ds)} samples")
    logger.info(f"Val  : {len(val_ds)} samples")
    print()

    # ---- Model ----
    model = GestureRecognizer(num_classes=num_classes).to(device)
    _, trainable = model.count_parameters()
    logger.info(f"Trainable parameters: {trainable:,}")

    # ---- Resume? ----
    start_epoch = 1
    best_val_acc = 0.0
    best_val_f1 = 0.0
    history = {
        "train_loss": [], "train_acc": [], "train_f1": [],
        "val_loss": [], "val_acc": [], "val_f1": [],
    }
    last_path = MODEL_DIR / "last_model.pth"

    if resume and last_path.exists():
        try:
            model, ck = GestureRecognizer.load_model(last_path, device)
            start_epoch = int(ck.get("epoch", 0)) + 1
            best_val_acc = float(ck.get("val_acc", 0.0))
            best_val_f1 = float(ck.get("val_f1", 0.0))
            history = ck.get("history", history)
            logger.info(f"Resumed from epoch {start_epoch - 1}")
        except Exception as e:
            logger.warning(f"Resume failed: {e}; starting fresh")

    # ---- Loss / optim / sched ----
    # Class-weighted loss with label smoothing
    cw = torch.tensor(class_weights / class_weights.mean(),
                      dtype=torch.float32, device=device)
    criterion = nn.CrossEntropyLoss(weight=cw, label_smoothing=0.1)

    optimizer = torch.optim.AdamW(
        model.parameters(),
        lr=LEARNING_RATE,
        weight_decay=1e-4,
    )

    warmup_epochs = max(3, NUM_EPOCHS // 20)
    scheduler = WarmupCosineScheduler(
        optimizer,
        warmup_epochs=warmup_epochs,
        total_epochs=NUM_EPOCHS,
        base_lr=LEARNING_RATE,
        min_lr=LEARNING_RATE * 0.01,
        restart_period=max(20, NUM_EPOCHS // 3),
    )
    # Fast-forward scheduler if resuming
    for _ in range(start_epoch - 1):
        scheduler.step()

    # ---- Dataset signature ----
    sig_info = load_dataset_signature()
    dataset_signature = sig_info["signature"] if sig_info else None
    if dataset_signature:
        logger.info(f"Dataset signature: {dataset_signature}")

    # ---- Training loop ----
    best_path = MODEL_DIR / "best_model.pth"
    patience_counter = 0

    print(f"{'Epoch':>6} | {'Tr Loss':>8} | {'Tr Acc':>7} | {'Tr F1':>7} | "
          f"{'Vl Loss':>8} | {'Vl Acc':>7} | {'Vl F1':>7} | {'LR':>9}")
    print("-" * 88)

    final_preds, final_targets = None, None

    for epoch in range(start_epoch, NUM_EPOCHS + 1):
        lr = scheduler.step()

        train_loss, train_acc, train_f1 = train_one_epoch(
            model, train_loader, criterion, optimizer, device,
            num_classes=num_classes, use_mixup=True, grad_clip=1.0,
        )
        val_loss, val_acc, val_f1, vp, vt = validate(
            model, val_loader, criterion, device
        )
        final_preds, final_targets = vp, vt

        history["train_loss"].append(train_loss)
        history["train_acc"].append(train_acc)
        history["train_f1"].append(train_f1)
        history["val_loss"].append(val_loss)
        history["val_acc"].append(val_acc)
        history["val_f1"].append(val_f1)

        print(f"{epoch:>6} | {train_loss:>8.4f} | {train_acc:>7.4f} | {train_f1:>7.4f} | "
              f"{val_loss:>8.4f} | {val_acc:>7.4f} | {val_f1:>7.4f} | {lr:>9.6f}")

        # Save best by composite (acc + f1) — better for imbalance
        composite = 0.5 * val_acc + 0.5 * val_f1
        best_composite = 0.5 * best_val_acc + 0.5 * best_val_f1

        if composite > best_composite:
            best_val_acc = val_acc
            best_val_f1 = val_f1
            patience_counter = 0
            model.save_model(best_path, extra_info={
                "epoch": epoch,
                "val_acc": val_acc,
                "val_loss": val_loss,
                "val_f1": val_f1,
                "train_acc": train_acc,
                "train_loss": train_loss,
                "train_f1": train_f1,
                "word_to_idx": word_to_idx,
                "idx_to_word": {str(k): v for k, v in idx_to_word.items()},
                "dataset_signature": dataset_signature,
                "num_classes": num_classes,
                "history": history,
                "config": {
                    "lr": LEARNING_RATE,
                    "batch_size": BATCH_SIZE,
                    "epochs_planned": NUM_EPOCHS,
                    "label_smoothing": 0.1,
                    "weight_decay": 1e-4,
                    "augmentation": "on-the-fly",
                    "mixup": True,
                    "scheduler": "warmup-cosine",
                    "hand_emphasis": HAND_EMPHASIS,
                },
            })
        else:
            patience_counter += 1

        if patience_counter >= PATIENCE:
            logger.info(f"⏹️  Early stopping at epoch {epoch} "
                        f"(no improvement for {PATIENCE} epochs)")
            break

    # ---- Save last ----
    model.save_model(last_path, extra_info={
        "epoch": epoch,
        "val_acc": val_acc,
        "val_loss": val_loss,
        "val_f1": val_f1,
        "word_to_idx": word_to_idx,
        "idx_to_word": {str(k): v for k, v in idx_to_word.items()},
        "dataset_signature": dataset_signature,
        "num_classes": num_classes,
        "history": history,
    })

    # ---- Final report ----
    print()
    print("=" * 60)
    print("  ✅ Training Complete")
    print("=" * 60)
    print(f"  Best Val Accuracy : {best_val_acc:.4f} ({best_val_acc*100:.1f}%)")
    print(f"  Best Val F1       : {best_val_f1:.4f}")
    print(f"  Model saved       : {best_path}")
    if dataset_signature:
        print(f"  Signature stamped : {dataset_signature}")
    print("=" * 60)

    # Per-class report on final val set
    if final_preds is not None and final_targets is not None:
        per_class_report(final_preds, final_targets, idx_to_word)

    # Plots
    plot_path = MODEL_DIR / "training_history.png"
    plot_training_history(history, plot_path)


# ============================================================
# CLI
# ============================================================

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--resume", action="store_true",
                        help="Resume from last checkpoint")
    args = parser.parse_args()

    train(resume=args.resume)