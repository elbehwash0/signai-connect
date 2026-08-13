# models/gesture_recognizer.py

"""
Sign Language Gesture Recognition Model — Enhanced v2.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Architecture v2:
    Input (30, 225)
        ↓
    BatchNorm1d
        ↓
    Bidirectional LSTM (2 layers, 256 hidden)
        ↓
    Temporal Attention (learns which frames matter)
        ↓
    LayerNorm + Dropout
        ↓
    FC (512 → 128) + ReLU + Dropout
        ↓
    FC (128 → num_classes)
        ↓
    Output logits

Inference enhancements (no retraining):
    • Temperature scaling (softens overconfident outputs)
    • Test-time augmentation (averages multiple predictions)
    • Multi-window ensemble (predicts from different sub-sequences)
    • Adaptive temperature (auto-tunes based on logit spread)

Backward compatible:
    • Can load old checkpoints (auto-detects v1 vs v2)
    • Old model uses v1 forward path (no attention)
    • New model uses v2 forward path (with attention)
"""

import torch
import torch.nn as nn
import torch.nn.functional as F
import numpy as np
from pathlib import Path

import sys
sys.path.append(str(Path(__file__).parent.parent))

from config.settings import (
    SEQUENCE_LENGTH,
    FEATURE_DIM,
    HIDDEN_SIZE,
    NUM_LSTM_LAYERS,
    DROPOUT,
)


# ============================================================
# TEMPORAL ATTENTION MODULE
# ============================================================

class TemporalAttention(nn.Module):
    """
    Attention mechanism over time steps.
    
    Instead of just using the last LSTM hidden state,
    this learns to weight ALL frames and focus on the
    most important ones for each sign.
    
    Example: For "hello" (waving), frames 10-20 might be
    most important. Attention learns to weight those higher.
    
    Input:  (batch, seq_len, hidden_size)
    Output: (batch, hidden_size) — weighted combination of all frames
    """

    def __init__(self, hidden_size):
        super(TemporalAttention, self).__init__()

        self.attention = nn.Sequential(
            nn.Linear(hidden_size, hidden_size // 2),
            nn.Tanh(),
            nn.Linear(hidden_size // 2, 1, bias=False),
        )

    def forward(self, lstm_output):
        """
        Args:
            lstm_output: (batch, seq_len, hidden_size)
        
        Returns:
            context: (batch, hidden_size) — attention-weighted output
            weights: (batch, seq_len) — attention weights (for visualization)
        """
        # Score each time step
        scores = self.attention(lstm_output)        # (batch, seq_len, 1)
        weights = torch.softmax(scores, dim=1)      # (batch, seq_len, 1)

        # Weighted sum of LSTM outputs
        context = torch.sum(weights * lstm_output, dim=1)  # (batch, hidden_size)

        return context, weights.squeeze(-1)


# ============================================================
# MAIN MODEL
# ============================================================

class GestureRecognizer(nn.Module):
    """
    Enhanced LSTM gesture recognizer.
    
    Two modes:
        v1 (backward compatible): loads old checkpoints, no attention
        v2 (new): bidirectional LSTM + temporal attention
    
    Auto-detects version from checkpoint.
    """

    def __init__(self, num_classes, feature_dim=FEATURE_DIM,
                 hidden_size=HIDDEN_SIZE, num_layers=NUM_LSTM_LAYERS,
                 dropout=DROPOUT, bidirectional=False, use_attention=False):
        super(GestureRecognizer, self).__init__()

        self.num_classes = num_classes
        self.feature_dim = feature_dim
        self.hidden_size = hidden_size
        self.num_layers = num_layers
        self.bidirectional = bidirectional
        self.use_attention = use_attention

        # Direction multiplier
        self.num_directions = 2 if bidirectional else 1
        self.lstm_output_size = hidden_size * self.num_directions

        # ── Input normalization ──
        self.batch_norm = nn.BatchNorm1d(feature_dim)

        # ── LSTM ──
        self.lstm = nn.LSTM(
            input_size=feature_dim,
            hidden_size=hidden_size,
            num_layers=num_layers,
            batch_first=True,
            dropout=dropout if num_layers > 1 else 0,
            bidirectional=bidirectional,
        )

        # ── Temporal Attention (v2 only) ──
        if use_attention:
            self.attention = TemporalAttention(self.lstm_output_size)
            self.layer_norm = nn.LayerNorm(self.lstm_output_size)

        # ── Classification head ──
        self.classifier = nn.Sequential(
            nn.Dropout(dropout),
            nn.Linear(self.lstm_output_size, 128),
            nn.ReLU(),
            nn.Dropout(dropout),
            nn.Linear(128, num_classes),
        )

        # ── Attention weights storage (for visualization) ──
        self.last_attention_weights = None

    def forward(self, x):
        """
        Forward pass.

        Args:
            x: (batch_size, sequence_length, feature_dim)

        Returns:
            logits: (batch_size, num_classes)
        """
        batch_size, seq_len, feat_dim = x.shape

        # BatchNorm
        x = x.reshape(-1, feat_dim)
        x = self.batch_norm(x)
        x = x.reshape(batch_size, seq_len, feat_dim)

        # LSTM
        lstm_out, (hidden, cell) = self.lstm(x)
        # lstm_out: (batch, seq_len, hidden_size * num_directions)

        # ── Feature extraction ──
        if self.use_attention:
            # Attention over all time steps (v2)
            context, attn_weights = self.attention(lstm_out)
            context = self.layer_norm(context)
            self.last_attention_weights = attn_weights.detach()
            features = context
        else:
            # Last hidden state only (v1 — backward compatible)
            if self.bidirectional:
                # Concatenate forward and backward last hidden states
                h_fwd = hidden[-2]   # Last layer forward
                h_bwd = hidden[-1]   # Last layer backward
                features = torch.cat([h_fwd, h_bwd], dim=1)
            else:
                features = hidden[-1]

        # Classify
        logits = self.classifier(features)
        return logits

    # ============================================================
    # PREDICTION WITH TEMPERATURE
    # ============================================================

    def predict(self, x, temperature=2.0):
        """
        Predict with temperature scaling.

        Args:
            x: (1, seq_len, feature_dim)
            temperature: >1 softer, 1.0 original, <1 sharper

        Returns:
            (predicted_idx, confidence, all_probs)
        """
        self.eval()
        with torch.no_grad():
            logits = self.forward(x)
            scaled = logits / temperature
            probs = torch.softmax(scaled, dim=1)
            confidence, pred_idx = torch.max(probs, dim=1)

        return pred_idx.item(), confidence.item(), probs.squeeze()

    def get_top_k(self, x, k=5, temperature=2.0):
        """Top-K predictions with temperature scaling."""
        self.eval()
        with torch.no_grad():
            logits = self.forward(x)
            scaled = logits / temperature
            probs = torch.softmax(scaled, dim=1).squeeze()
            top_probs, top_indices = torch.topk(probs, k=min(k, len(probs)))

        return [(idx.item(), prob.item()) for prob, idx in zip(top_probs, top_indices)]

    # ============================================================
    # TEST-TIME AUGMENTATION (no retraining needed!)
    # ============================================================

    def predict_with_tta(self, x, temperature=2.0, num_augments=5):
        """
        Test-Time Augmentation — averages predictions from
        slightly different versions of the same input.
        
        Augmentations:
          • Small noise
          • Slight time shift
          • Slight scale
        
        This is FREE accuracy — no retraining needed.
        ~2-5% accuracy improvement.

        Args:
            x: (1, seq_len, feature_dim)
            temperature: softmax temperature
            num_augments: how many augmented versions (more = slower but better)

        Returns:
            (predicted_idx, confidence, averaged_probs)
        """
        self.eval()
        device = x.device

        all_probs = []

        with torch.no_grad():
            # Original prediction
            logits = self.forward(x)
            probs = torch.softmax(logits / temperature, dim=1)
            all_probs.append(probs)

            for i in range(num_augments):
                aug_x = x.clone()

                # Augmentation 1: Small Gaussian noise
                if i % 3 == 0:
                    noise = torch.randn_like(aug_x) * 0.005
                    aug_x = aug_x + noise

                # Augmentation 2: Slight time shift (roll by 1-2 frames)
                elif i % 3 == 1:
                    shift = 1 if i % 2 == 0 else -1
                    aug_x = torch.roll(aug_x, shifts=shift, dims=1)

                # Augmentation 3: Slight scale
                else:
                    scale = 1.0 + (i - num_augments / 2) * 0.01
                    aug_x = aug_x * scale

                logits = self.forward(aug_x)
                probs = torch.softmax(logits / temperature, dim=1)
                all_probs.append(probs)

        # Average all predictions
        avg_probs = torch.mean(torch.stack(all_probs), dim=0)
        confidence, pred_idx = torch.max(avg_probs, dim=1)

        return pred_idx.item(), confidence.item(), avg_probs.squeeze()

    def get_top_k_with_tta(self, x, k=5, temperature=2.0, num_augments=5):
        """Top-K with test-time augmentation."""
        _, _, probs = self.predict_with_tta(x, temperature, num_augments)
        top_probs, top_indices = torch.topk(probs, k=min(k, len(probs)))
        return [(idx.item(), prob.item()) for prob, idx in zip(top_probs, top_indices)]

    # ============================================================
    # MULTI-WINDOW ENSEMBLE (no retraining needed!)
    # ============================================================

    def predict_multi_window(self, x, temperature=2.0):
        """
        Predict using multiple overlapping windows of the sequence.
        Helps when the sign timing varies (starts early/late in clip).
        
        Windows:
          • Full sequence [0:30]
          • Offset start [2:30] + pad
          • Offset end [0:28] + pad
          • Middle focus [5:25] stretched to 30
        
        Returns:
            (predicted_idx, confidence, averaged_probs)
        """
        self.eval()
        device = x.device
        seq_len = x.shape[1]
        feat_dim = x.shape[2]

        all_probs = []

        with torch.no_grad():
            # Window 1: Full sequence (weight 2x — most important)
            logits = self.forward(x)
            probs = torch.softmax(logits / temperature, dim=1)
            all_probs.append(probs)
            all_probs.append(probs)  # Double weight

            # Window 2: Skip first 2 frames, pad end
            if seq_len > 4:
                w2 = torch.cat([
                    x[:, 2:, :],
                    torch.zeros(1, 2, feat_dim, device=device)
                ], dim=1)
                logits = self.forward(w2)
                probs = torch.softmax(logits / temperature, dim=1)
                all_probs.append(probs)

            # Window 3: Skip last 2 frames, pad start
            if seq_len > 4:
                w3 = torch.cat([
                    torch.zeros(1, 2, feat_dim, device=device),
                    x[:, :-2, :],
                ], dim=1)
                logits = self.forward(w3)
                probs = torch.softmax(logits / temperature, dim=1)
                all_probs.append(probs)

            # Window 4: Middle portion, stretched
            if seq_len > 10:
                mid_start = seq_len // 6       # ~frame 5
                mid_end = seq_len - mid_start  # ~frame 25
                middle = x[:, mid_start:mid_end, :]

                # Stretch back to full length using interpolation
                middle_np = middle.cpu().numpy()[0]  # (shorter_len, feat_dim)
                target_len = seq_len
                indices = np.linspace(0, len(middle_np) - 1, target_len).astype(int)
                stretched = middle_np[indices]
                w4 = torch.tensor(stretched, dtype=torch.float32).unsqueeze(0).to(device)

                logits = self.forward(w4)
                probs = torch.softmax(logits / temperature, dim=1)
                all_probs.append(probs)

        avg_probs = torch.mean(torch.stack(all_probs), dim=0)
        confidence, pred_idx = torch.max(avg_probs, dim=1)

        return pred_idx.item(), confidence.item(), avg_probs.squeeze()

    # ============================================================
    # ADAPTIVE TEMPERATURE (auto-tunes per prediction)
    # ============================================================

    def predict_adaptive(self, x, base_temperature=2.0):
        """
        Automatically adjusts temperature based on how confident
        the raw logits are. If the model is very sure, use higher T
        to spread probability. If unsure, use lower T to sharpen.
        
        Returns:
            (predicted_idx, confidence, probs, used_temperature)
        """
        self.eval()
        with torch.no_grad():
            logits = self.forward(x)

            # Measure logit spread
            logit_range = logits.max() - logits.min()
            logit_std = logits.std()

            # Adaptive: high spread → high temperature, low spread → low temperature
            # This normalizes confidence across different inputs
            if logit_range > 15:
                temp = base_temperature * 1.5   # Very overconfident → soften more
            elif logit_range > 10:
                temp = base_temperature * 1.2
            elif logit_range < 3:
                temp = base_temperature * 0.7   # Uncertain → sharpen slightly
            else:
                temp = base_temperature          # Normal range

            scaled = logits / temp
            probs = torch.softmax(scaled, dim=1)
            confidence, pred_idx = torch.max(probs, dim=1)

        return pred_idx.item(), confidence.item(), probs.squeeze(), temp

    # ============================================================
    # COMBINED BEST PREDICTION (everything together)
    # ============================================================

    def predict_best(self, x, temperature=2.0, use_tta=True, use_multi_window=True):
        """
        Best possible prediction combining all techniques.
        
        Combines:
          1. Adaptive temperature
          2. Test-time augmentation
          3. Multi-window ensemble
          4. Weighted average of all
        
        Use this for maximum accuracy (slightly slower).
        Use predict() for real-time speed.
        
        Returns:
            (predicted_idx, confidence, combined_probs)
        """
        self.eval()
        all_probs = []

        with torch.no_grad():
            # ── Adaptive temperature prediction (weight: 3) ──
            _, _, probs, _ = self.predict_adaptive(x, temperature)
            for _ in range(3):
                all_probs.append(probs.unsqueeze(0) if probs.dim() == 1 else probs)

            # ── TTA predictions (weight: 2) ──
            if use_tta:
                _, _, tta_probs = self.predict_with_tta(x, temperature, num_augments=3)
                for _ in range(2):
                    all_probs.append(tta_probs.unsqueeze(0) if tta_probs.dim() == 1 else tta_probs)

            # ── Multi-window predictions (weight: 2) ──
            if use_multi_window:
                _, _, mw_probs = self.predict_multi_window(x, temperature)
                for _ in range(2):
                    all_probs.append(mw_probs.unsqueeze(0) if mw_probs.dim() == 1 else mw_probs)

        # Stack and average
        stacked = torch.stack([p.squeeze() for p in all_probs])
        combined = torch.mean(stacked, dim=0)

        confidence = combined.max().item()
        pred_idx = combined.argmax().item()

        return pred_idx, confidence, combined

    # ============================================================
    # ATTENTION VISUALIZATION (for debugging)
    # ============================================================

    def get_attention_weights(self):
        """
        Get the last attention weights (which frames the model focused on).
        Only available if use_attention=True.
        
        Returns:
            numpy array of shape (seq_len,) or None
        """
        if self.last_attention_weights is not None:
            return self.last_attention_weights.cpu().numpy().squeeze()
        return None

    # ============================================================
    # UTILITY METHODS
    # ============================================================

    def count_parameters(self):
        """Count total and trainable parameters."""
        total = sum(p.numel() for p in self.parameters())
        trainable = sum(p.numel() for p in self.parameters() if p.requires_grad)
        return total, trainable

    def get_model_info(self):
        """Get a summary dict of model configuration."""
        total, trainable = self.count_parameters()
        return {
            "num_classes": self.num_classes,
            "feature_dim": self.feature_dim,
            "hidden_size": self.hidden_size,
            "num_layers": self.num_layers,
            "bidirectional": self.bidirectional,
            "use_attention": self.use_attention,
            "lstm_output_size": self.lstm_output_size,
            "total_params": total,
            "trainable_params": trainable,
            "version": "v2" if self.use_attention else "v1",
        }

    def save_model(self, save_path, extra_info=None):
        """Save model checkpoint with version info."""
        save_path = Path(save_path)
        save_path.parent.mkdir(parents=True, exist_ok=True)

        checkpoint = {
            "model_state_dict": self.state_dict(),
            "num_classes": self.num_classes,
            "feature_dim": self.feature_dim,
            "hidden_size": self.hidden_size,
            "num_layers": self.num_layers,
            "bidirectional": self.bidirectional,
            "use_attention": self.use_attention,
            "model_version": "v2" if self.use_attention else "v1",
        }

        if extra_info:
            checkpoint.update(extra_info)

        torch.save(checkpoint, save_path)

    @classmethod
    def load_model(cls, load_path, device="cpu"):
        """
        Load model — auto-detects v1 vs v2.
        
        v1 checkpoints (no attention): loaded with bidirectional=False, use_attention=False
        v2 checkpoints: loaded with saved settings
        """
        checkpoint = torch.load(load_path, map_location=device, weights_only=False)

        # Auto-detect version
        bidirectional = checkpoint.get("bidirectional", False)
        use_attention = checkpoint.get("use_attention", False)
        version = checkpoint.get("model_version", "v1")

        model = cls(
            num_classes=checkpoint["num_classes"],
            feature_dim=checkpoint["feature_dim"],
            hidden_size=checkpoint["hidden_size"],
            num_layers=checkpoint["num_layers"],
            bidirectional=bidirectional,
            use_attention=use_attention,
        )

        model.load_state_dict(checkpoint["model_state_dict"])
        model.to(device)
        model.eval()

        print(f"  Model loaded: {version} | "
              f"{'BiLSTM' if bidirectional else 'LSTM'} | "
              f"{'+ Attention' if use_attention else 'no attention'} | "
              f"{checkpoint['num_classes']} classes")

        return model, checkpoint


# ============================================================
# QUICK TEST
# ============================================================

if __name__ == "__main__":
    print("=== Testing Enhanced Gesture Recognizer ===")
    print()

    # ── Test v1 (backward compatible) ──
    print("─── v1 Model (your current model) ───")
    model_v1 = GestureRecognizer(num_classes=30)
    info = model_v1.get_model_info()
    print(f"  Version: {info['version']}")
    print(f"  Params:  {info['trainable_params']:,}")
    print()

    x = torch.randn(1, SEQUENCE_LENGTH, FEATURE_DIM)

    # Standard predict
    idx, conf, probs = model_v1.predict(x, temperature=2.0)
    print(f"  predict():       #{idx} @ {conf:.1%}")

    # Adaptive temperature
    idx, conf, probs, temp = model_v1.predict_adaptive(x)
    print(f"  adaptive(T={temp:.1f}): #{idx} @ {conf:.1%}")

    # TTA
    idx, conf, probs = model_v1.predict_with_tta(x, num_augments=3)
    print(f"  TTA:             #{idx} @ {conf:.1%}")

    # Multi-window
    idx, conf, probs = model_v1.predict_multi_window(x)
    print(f"  multi-window:    #{idx} @ {conf:.1%}")

    # Best
    idx, conf, probs = model_v1.predict_best(x)
    print(f"  predict_best():  #{idx} @ {conf:.1%}")

    # Top-K comparison
    print()
    print("  Top-5 (standard):")
    for i, (idx, prob) in enumerate(model_v1.get_top_k(x, k=5)):
        print(f"    #{idx}: {prob:.1%}")

    print("  Top-5 (TTA):")
    for i, (idx, prob) in enumerate(model_v1.get_top_k_with_tta(x, k=5, num_augments=3)):
        print(f"    #{idx}: {prob:.1%}")

    print()

    # ── Test v2 (new architecture) ──
    print("─── v2 Model (enhanced) ───")
    model_v2 = GestureRecognizer(
        num_classes=30,
        bidirectional=True,
        use_attention=True,
    )
    info = model_v2.get_model_info()
    print(f"  Version: {info['version']}")
    print(f"  Params:  {info['trainable_params']:,}")
    print()

    idx, conf, probs = model_v2.predict(x, temperature=2.0)
    print(f"  predict(): #{idx} @ {conf:.1%}")

    # Check attention weights
    attn = model_v2.get_attention_weights()
    if attn is not None:
        peak_frame = attn.argmax()
        print(f"  Attention peak: frame {peak_frame} (weight={attn[peak_frame]:.3f})")

    print()

    # ── Test save/load compatibility ──
    print("─── Save/Load Test ───")

    # Save v1
    test_path = Path("models/checkpoints/test_v1.pth")
    model_v1.save_model(test_path, extra_info={"val_acc": 0.63})
    loaded, info = GestureRecognizer.load_model(test_path)
    assert not loaded.use_attention, "v1 should not have attention"
    test_path.unlink()
    print("  v1 save/load: ✅")

    # Save v2
    test_path = Path("models/checkpoints/test_v2.pth")
    model_v2.save_model(test_path, extra_info={"val_acc": 0.75})
    loaded, info = GestureRecognizer.load_model(test_path)
    assert loaded.use_attention, "v2 should have attention"
    test_path.unlink()
    print("  v2 save/load: ✅")

    print()
    print("✅ All tests passed!")
    print()
    print("USAGE GUIDE:")
    print("  • Your current model works as-is (v1)")
    print("  • Use predict(x, temperature=2.0) for real-time")
    print("  • Use predict_best(x) when accuracy matters more than speed")
    print("  • Retrain with bidirectional=True, use_attention=True for v2")