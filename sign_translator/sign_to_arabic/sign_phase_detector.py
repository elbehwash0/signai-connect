"""
Sign Phase Detector — Eliminates "random words during approach"

States:
  IDLE      → No hands / resting
  APPROACH  → Hands moving INTO position (DON'T predict)
  SIGNING   → Active sign movement (PREDICT)
  HOLD      → Brief stationary hold (PREDICT — most reliable)
  RELEASE   → Hands moving back to rest (DON'T predict)

Logic:
  - Track velocity + acceleration of hand landmarks
  - APPROACH = high velocity + positive acceleration (speeding up)
  - SIGNING  = moderate, sustained motion
  - HOLD     = low velocity + low position variance (locked in pose)
  - RELEASE  = high velocity AFTER signing (decelerating outward)
"""

import numpy as np
from collections import deque
import time


class SignPhaseDetector:
    def __init__(self):
        # Hand landmark history
        self.position_history = deque(maxlen=25)
        self.velocity_history = deque(maxlen=15)
        self.accel_history    = deque(maxlen=10)

        # Phase state
        self.phase = "IDLE"
        self.prev_phase = "IDLE"
        self.phase_start_frame = 0
        self.frame_count = 0

        # Tunable thresholds (tweak these for your camera/lighting)
        self.idle_velocity     = 0.0015   # below = idle
        self.signing_velocity  = 0.004    # above this = active motion
        self.approach_velocity = 0.012    # above this = approach (too fast)
        self.hold_velocity     = 0.0025   # below this with stable position = hold
        self.hold_variance     = 0.004    # max position spread for HOLD

        # Frame buffer for "signing-only" window
        self.signing_buffer = deque(maxlen=30)

    def update(self, landmarks):
        """Call this every frame. Returns the current phase."""
        self.frame_count += 1
        hands = landmarks[99:].copy()  # only hand landmarks
        has_hands = np.any(np.abs(hands) > 0.001)

        # ── Compute velocity ──
        if self.position_history and has_hands:
            velocity = float(np.mean(np.abs(hands - self.position_history[-1])))
        else:
            velocity = 0.0

        self.position_history.append(hands)
        self.velocity_history.append(velocity)

        # ── Compute acceleration (Δvelocity) ──
        if len(self.velocity_history) >= 2:
            accel = self.velocity_history[-1] - self.velocity_history[-2]
            self.accel_history.append(accel)

        # ── Compute averages ──
        avg_vel = np.mean(list(self.velocity_history)[-5:]) if len(self.velocity_history) >= 3 else 0
        avg_accel = np.mean(list(self.accel_history)[-3:]) if len(self.accel_history) >= 2 else 0

        # ── Position variance ──
        if len(self.position_history) >= 5:
            recent = np.array(list(self.position_history)[-5:])
            pos_var = float(np.mean(np.std(recent, axis=0)))
        else:
            pos_var = 1.0

        # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
        # ★ NEW STATE MACHINE — HOLD is sticky
        # Priority order matters:
        #   1. No hands → IDLE (the only true "nothing happening" state)
        #   2. Was signing/holding + low velocity → HOLD (don't drop to IDLE!)
        #   3. Fast outward motion after sign → RELEASE
        #   4. Fast motion w/ acceleration → APPROACH
        #   5. Sustained motion → SIGNING
        # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
        prev = self.phase
        frames_in_phase = self.frame_count - self.phase_start_frame

        # Hard IDLE: only when hands actually disappear
        if not has_hands:
            new_phase = "IDLE"

        # ★ STICKY HOLD: if we were signing or holding, low velocity = HOLD (not IDLE)
        elif self.phase in ("SIGNING", "HOLD") and avg_vel < self.signing_velocity:
            # Holding the sign — even if velocity is near-zero
            new_phase = "HOLD"

        # ★ Was holding for a long time + still no movement → eventually go IDLE
        # (so we don't get stuck holding forever if user just walks away)
        elif self.phase == "HOLD" and avg_vel < self.idle_velocity and frames_in_phase > 90:
            # ~3 seconds of complete stillness = user is done
            new_phase = "IDLE"

        # Was approaching, now slowing down → entering signing
        elif self.phase == "APPROACH" and avg_accel < 0 and avg_vel < self.approach_velocity:
            new_phase = "SIGNING"

        # Coming from idle/release with fast motion = approach
        elif self.phase in ("IDLE", "RELEASE") and avg_vel > self.approach_velocity:
            new_phase = "APPROACH"

        # Was signing/holding + sudden fast motion = release
        elif self.phase in ("SIGNING", "HOLD") and avg_vel > self.approach_velocity:
            new_phase = "RELEASE"

        # Sustained moderate motion = signing
        elif avg_vel >= self.signing_velocity:
            new_phase = "SIGNING"

        # Coming from idle with mild motion = approach (start of sign)
        elif self.phase == "IDLE" and avg_vel > self.idle_velocity:
            new_phase = "APPROACH"

        # Default: stay in current phase (sticky behavior)
        else:
            new_phase = self.phase

        # ── Phase transition ──
        if new_phase != prev:
            self.prev_phase = prev
            self.phase = new_phase
            self.phase_start_frame = self.frame_count

            # Reset signing buffer when entering APPROACH (new sign starting)
            if new_phase == "APPROACH":
                self.signing_buffer.clear()

        # ── Collect frames during active signing ──
        if self.phase in ("SIGNING", "HOLD"):
            self.signing_buffer.append(landmarks.copy())

        return self.phase

    def should_predict(self):
        """Only return predictions during active signing."""
        return self.phase in ("SIGNING", "HOLD")

    def confidence_multiplier(self):
        """Adjust confidence based on phase reliability."""
        return {
            "IDLE":     0.0,    # Block all predictions
            "APPROACH": 0.0,    # ★ Critical: block during approach
            "SIGNING":  0.90,
            "HOLD":     1.10,   # Hold = most reliable signal
            "RELEASE":  0.20,
        }.get(self.phase, 0.5)

    def get_signing_window(self, target_length=30):
        """
        Return ONLY frames captured during SIGNING/HOLD,
        padded/sampled to target_length.
        This gives the LSTM a clean window with no "approach junk".
        """
        if len(self.signing_buffer) < 5:
            return None  # Not enough data yet

        frames = np.array(list(self.signing_buffer))

        if len(frames) == target_length:
            return frames
        elif len(frames) > target_length:
            # Sample evenly
            indices = np.linspace(0, len(frames) - 1, target_length, dtype=int)
            return frames[indices]
        else:
            # Pad with last frame (HOLD position)
            pad_count = target_length - len(frames)
            padding = np.tile(frames[-1], (pad_count, 1))
            return np.concatenate([frames, padding], axis=0)

    def get_phase_info(self):
        """For UI display."""
        frames_in_phase = self.frame_count - self.phase_start_frame
        return {
            "phase": self.phase,
            "frames_in_phase": frames_in_phase,
            "buffer_size": len(self.signing_buffer),
            "should_predict": self.should_predict(),
        }