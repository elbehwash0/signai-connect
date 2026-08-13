"""
Arabic Speech-to-Text Engine — Optimized for Sign Language Pipeline
====================================================================
Improvements over original:
  - VAD (Voice Activity Detection) — stops recording when you stop talking
  - medium model by default — far better Arabic accuracy than small
  - initial_prompt — anchors Whisper to Modern Standard Arabic
  - no_speech_threshold — ignores silence/noise segments
  - Preprocessing: bandpass filter + pre-emphasis for voice clarity
  - Fallback retry on empty transcription
  - Clean integration API for sign language pipeline

Dependencies:
    pip install openai-whisper sounddevice numpy scipy

Usage (standalone):
    python arabic_to_sign/stt_engine.py

Usage (in pipeline):
    from arabic_to_sign.stt_engine import STTEngine
    stt = STTEngine()
    text = stt.listen()                         # single utterance
    stt.listen_continuous(callback=my_fn)       # loop until stop phrase
"""

import whisper
import sounddevice as sd
import numpy as np
import tempfile
import scipy.io.wavfile as wav
import scipy.signal as signal
from pathlib import Path
import sys
import time

sys.path.append(str(Path(__file__).parent.parent))

try:
    from utils.helpers import setup_logger
    logger = setup_logger("STTEngine")
except ImportError:
    import logging
    logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(name)s | %(message)s")
    logger = logging.getLogger("STTEngine")


# ─────────────────────────────────────────────
#  Constants
# ─────────────────────────────────────────────

SAMPLE_RATE         = 16000   # Whisper expects 16 kHz mono
MAX_RECORD_SECONDS  = 10      # hard ceiling per utterance
SILENCE_THRESHOLD   = 0.015   # RMS below this = silence
SILENCE_DURATION    = 1.2     # seconds of silence needed to auto-stop
MIN_SPEECH_SECONDS  = 0.5     # reject clips shorter than this
CHUNK_MS            = 30      # VAD chunk size in milliseconds

# Whisper tuning for Arabic
WHISPER_OPTIONS = dict(
    language                    = "ar",
    temperature                 = 0,
    initial_prompt              = "الحديث باللغة العربية.",  # anchors to Arabic
    condition_on_previous_text  = False,
    beam_size                   = 5,
    best_of                     = 5,
    fp16                        = False,
    no_speech_threshold         = 0.55,   # ignore non-speech segments
    compression_ratio_threshold = 2.4,
    word_timestamps             = False,
)


# ─────────────────────────────────────────────
#  Audio preprocessing helpers
# ─────────────────────────────────────────────

def apply_pre_emphasis(audio: np.ndarray, coeff: float = 0.97) -> np.ndarray:
    """
    Boost high frequencies before transcription.
    Improves consonant clarity — especially important for Arabic.
    """
    return np.append(audio[0], audio[1:] - coeff * audio[:-1])


def bandpass_filter(audio: np.ndarray, sr: int = SAMPLE_RATE,
                    low: int = 80, high: int = 7600) -> np.ndarray:
    """
    Remove sub-bass rumble and ultrasonic noise.
    Human speech sits roughly 80 Hz - 7.6 kHz.
    """
    nyq  = sr / 2
    b, a = signal.butter(4, [low / nyq, high / nyq], btype="band")
    return signal.filtfilt(b, a, audio).astype(np.float32)


def normalize(audio: np.ndarray) -> np.ndarray:
    """Peak-normalize to [-1, 1]. Essential for consistent Whisper input."""
    peak = np.max(np.abs(audio))
    if peak < 1e-6:
        return audio
    return audio / peak


def preprocess(audio: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Full preprocessing chain: bandpass -> pre-emphasis -> normalize."""
    audio = bandpass_filter(audio, sr)
    audio = apply_pre_emphasis(audio)
    audio = normalize(audio)
    return audio


# ─────────────────────────────────────────────
#  VAD — Voice Activity Detection
# ─────────────────────────────────────────────

class SimpleVAD:
    """
    Energy-based Voice Activity Detector.

    Instead of recording a fixed N seconds every time, this streams
    audio in small chunks and automatically stops after SILENCE_DURATION
    seconds of quiet — so the pipeline gets the transcript immediately
    rather than waiting for the full recording window to expire.

    Example
    -------
    vad   = SimpleVAD()
    audio = vad.record()   # returns float32 array or None
    """

    def __init__(self,
                 sample_rate      : int   = SAMPLE_RATE,
                 silence_threshold: float = SILENCE_THRESHOLD,
                 silence_duration : float = SILENCE_DURATION,
                 max_seconds      : float = MAX_RECORD_SECONDS,
                 chunk_ms         : int   = CHUNK_MS):

        self.sr                = sample_rate
        self.silence_threshold = silence_threshold
        self.silence_duration  = silence_duration
        self.max_seconds       = max_seconds
        self.chunk_samples     = int(sample_rate * chunk_ms / 1000)

    def record(self) -> np.ndarray | None:
        """
        Stream microphone input chunk-by-chunk.

        Returns
        -------
        np.ndarray | None
            Float32 mono audio array, or None if nothing was captured.
        """
        print("Mic open — speak clearly in Arabic!")

        frames         = []
        silent_chunks  = 0
        speech_started = False
        max_chunks     = int(self.max_seconds * self.sr / self.chunk_samples)
        silence_limit  = int(self.silence_duration * self.sr / self.chunk_samples)

        with sd.InputStream(samplerate=self.sr, channels=1,
                            dtype="float32", blocksize=self.chunk_samples) as stream:

            for _ in range(max_chunks):
                chunk, _ = stream.read(self.chunk_samples)
                chunk    = chunk.flatten()
                rms      = float(np.sqrt(np.mean(chunk ** 2)))

                if rms > self.silence_threshold:
                    speech_started = True
                    silent_chunks  = 0
                    frames.append(chunk)

                else:
                    if speech_started:
                        silent_chunks += 1
                        frames.append(chunk)      # keep trailing silence for context
                        if silent_chunks >= silence_limit:
                            print("Speech ended — transcribing...")
                            break
                    # skip leading silence before speech starts

        if not frames:
            return None

        audio = np.concatenate(frames)

        # Reject clips too short to contain real speech
        if len(audio) / self.sr < MIN_SPEECH_SECONDS:
            return None

        return audio


# ─────────────────────────────────────────────
#  Main STT Engine
# ─────────────────────────────────────────────

class STTEngine:
    """
    Arabic Speech-to-Text engine built on OpenAI Whisper.

    Designed as a drop-in component for the Arabic -> Sign Language pipeline:

        stt  = STTEngine()
        text = stt.listen()
        if text:
            signs = sign_mapper.map(text)
            display.render(signs)

    Public API
    ----------
    listen(retries)                          -> str | None
    listen_continuous(callback, stop_phrase)
    transcribe_file(path)                    -> str | None
    """

    def __init__(self,
                 model_size: str  = "medium",   # medium >> small for Arabic
                 language  : str  = "ar",
                 verbose   : bool = False):

        self.language         = language
        self.verbose          = verbose
        self.vad              = SimpleVAD()
        self._whisper_options = {**WHISPER_OPTIONS, "language": language}

        print(f"Loading Whisper model ({model_size})...")
        self.model = whisper.load_model(model_size)
        print(f"Model ready ({model_size})\n")

    # ── private ───────────────────────────────

    def _transcribe_array(self, audio: np.ndarray) -> str | None:
        """Preprocess array, write to temp WAV, run Whisper, return text."""
        audio = preprocess(audio)

        tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
        wav.write(tmp.name, SAMPLE_RATE, audio)

        try:
            result = self.model.transcribe(tmp.name, **self._whisper_options)
            text   = result.get("text", "").strip()

            # Whisper can hallucinate short phrases on near-silence
            # e.g. ".", "...", or random Arabic words with no real speech
            if len(text) < 2:
                return None

            if self.verbose:
                logger.info(f"Raw Whisper output: {text}")

            return text

        except Exception as exc:
            logger.error(f"Whisper error: {exc}")
            return None

        finally:
            Path(tmp.name).unlink(missing_ok=True)

    # ── public API ────────────────────────────

    def listen(self, retries: int = 1) -> str | None:
        """
        Record a single Arabic utterance and return transcribed text.

        Parameters
        ----------
        retries : int
            Extra recording attempts if transcription comes back empty.

        Returns
        -------
        str | None
            Transcribed Arabic text, or None if nothing was recognised.
        """
        for attempt in range(1 + retries):
            audio = self.vad.record()

            if audio is None:
                print("No audio detected — speak louder or check your mic")
                if attempt < retries:
                    print(f"Retrying ({attempt + 1}/{retries})...\n")
                    time.sleep(0.5)
                continue

            if self.verbose:
                energy = float(np.sqrt(np.mean(audio ** 2)))
                print(f"Audio energy: {energy:.5f}")

            print("Transcribing...")
            text = self._transcribe_array(audio)

            if text:
                print(f"Recognised: {text}")
                logger.info(f"Recognised: {text}")
                return text

            print("No speech recognised")
            if attempt < retries:
                print(f"Retrying ({attempt + 1}/{retries})...\n")
                time.sleep(0.3)

        return None

    def listen_continuous(self,
                          callback,
                          stop_phrase: str = "توقف") -> None:
        """
        Keep listening and call callback(text) for every recognised utterance
        until stop_phrase is heard.

        Designed for the sign language pipeline:

            def show_signs(arabic_text):
                signs = mapper.map(arabic_text)
                display.render(signs)

            stt.listen_continuous(callback=show_signs)

        Parameters
        ----------
        callback    : callable(str)   receives each recognised utterance
        stop_phrase : str             Arabic word/phrase that ends the loop
        """
        print(f'Continuous mode active  |  Say "{stop_phrase}" to stop\n')

        while True:
            text = self.listen(retries=0)

            if not text:
                continue

            if stop_phrase in text:
                print("Stopped.")
                break

            try:
                callback(text)
            except Exception as exc:
                logger.error(f"Callback error: {exc}")

    def transcribe_file(self, audio_path: str) -> str | None:
        """
        Transcribe an existing audio file (WAV / MP3 / M4A / FLAC / etc.).
        Useful for testing the pipeline with pre-recorded samples.

        Parameters
        ----------
        audio_path : str   path to any audio file Whisper supports

        Returns
        -------
        str | None
        """
        try:
            result = self.model.transcribe(audio_path, **self._whisper_options)
            text   = result.get("text", "").strip()
            logger.info(f"File transcription: {text}")
            return text or None

        except Exception as exc:
            logger.error(f"File transcription error: {exc}")
            return None


# ─────────────────────────────────────────────
#  Quick test — run this file directly
# ─────────────────────────────────────────────

if __name__ == "__main__":
    print("=" * 55)
    print("  Arabic STT Engine — Test")
    print("=" * 55 + "\n")

    engine = STTEngine(model_size="medium", verbose=True)

    # ── Test 1: single utterance ──────────────
    print("-- Test 1: single utterance --")
    text = engine.listen(retries=1)
    if text:
        print(f"\nFinal result: {text}\n")
    else:
        print("\nNo speech detected\n")

    # ── Test 2: continuous mode ───────────────
    print('-- Test 2: continuous mode (say "توقف" to exit) --')

    received = []

    def pipeline_callback(arabic_text: str):
        received.append(arabic_text)
        print(f"  -> Pipeline received: {arabic_text}")
        # Plug your sign language mapper here:
        # signs = sign_mapper.map(arabic_text)
        # display.render(signs)

    engine.listen_continuous(callback=pipeline_callback, stop_phrase="توقف")

    print(f"\nUtterances received ({len(received)}):")
    for i, t in enumerate(received, 1):
        print(f"  {i}. {t}")

    print("\nDone.")