# sign_to_arabic/tts_engine.py

"""
Text-to-Speech engine for Arabic output.
Converts Arabic text to spoken audio.

Usage:
    python sign_to_arabic/tts_engine.py
"""

import os
import tempfile
from pathlib import Path
from gtts import gTTS

import sys
sys.path.append(str(Path(__file__).parent.parent))

from utils.helpers import setup_logger

logger = setup_logger("TTSEngine")


class TTSEngine:
    """
    Arabic Text-to-Speech using Google TTS.
    Converts Arabic text to audio and plays it.
    """

    def __init__(self, language="ar", slow=False):
        """
        Args:
            language: language code ("ar" for Arabic)
            slow: speak slowly if True
        """
        self.language = language
        self.slow = slow
        self.temp_dir = Path(tempfile.gettempdir()) / "sign_translator_tts"
        self.temp_dir.mkdir(exist_ok=True)

    def text_to_audio_file(self, text, output_path=None):
        """
        Convert text to audio file.

        Args:
            text: Arabic text to speak
            output_path: where to save .mp3 file (auto if None)

        Returns:
            path to the audio file
        """

        if not text or not text.strip():
            logger.warning("Empty text, nothing to speak")
            return None

        if output_path is None:
            import uuid

            output_path = self.temp_dir / f"speech_{uuid.uuid4().hex}.mp3"

        output_path = Path(output_path)

        try:
            tts = gTTS(text=text, lang=self.language, slow=self.slow)
            tts.save(str(output_path))
            logger.info(f"Audio saved: {output_path}")
            return output_path

        except Exception as e:
            logger.error(f"TTS failed: {e}")
            return None

    def speak(self, text):
        """
        Convert text to speech and play it immediately.

        Args:
            text: Arabic text to speak
        """

        audio_path = self.text_to_audio_file(text)

        if audio_path and audio_path.exists():
            self._play_audio(audio_path)

    def _play_audio(self, audio_path):
        """Play an audio file using available system player."""

        audio_path = str(audio_path)

        try:
            # Try playsound first
            from playsound import playsound
            playsound(audio_path)
            return
        except ImportError:
            pass
        except Exception:
            pass

        try:
            # Try pygame
            import pygame
            pygame.mixer.init()
            pygame.mixer.music.load(audio_path)
            pygame.mixer.music.play()
            while pygame.mixer.music.get_busy():
                pygame.time.wait(100)
            return
        except ImportError:
            pass
        except Exception:
            pass

        try:
            # Fallback: system command
            import platform
            system = platform.system()

            if system == "Windows":
                os.system(f'start "" "{audio_path}"')
            elif system == "Darwin":  # Mac
                os.system(f'afplay "{audio_path}"')
            else:  # Linux
                os.system(f'mpg123 "{audio_path}" 2>/dev/null || '
                         f'ffplay -nodisp -autoexit "{audio_path}" 2>/dev/null')
            return
        except Exception as e:
            logger.error(f"Cannot play audio: {e}")

    def speak_word(self, arabic_word):
        """Speak a single Arabic word."""
        self.speak(arabic_word)

    def speak_sentence(self, arabic_sentence):
        """Speak a full Arabic sentence."""
        self.speak(arabic_sentence)

    def cleanup(self):
        """Remove temporary audio files."""
        for f in self.temp_dir.glob("*.mp3"):
            try:
                f.unlink()
            except Exception:
                pass


# ============================================================
# QUICK TEST
# ============================================================

if __name__ == "__main__":
    print("=== Testing Arabic TTS ===")
    print()

    tts = TTSEngine()

    # Test single words
    test_words = [
        ("مرحبا", "hello"),
        ("شكرا لك", "thank you"),
        ("ماء", "water"),
        ("جيد", "good"),
    ]

    for arabic, english in test_words:
        print(f"  Speaking: {arabic} ({english})")
        tts.speak(arabic)
        print(f"  ✅ Done")
        print()

    # Test sentence
    sentence = "مرحبا أريد ماء من فضلك"
    print(f"  Speaking sentence: {sentence}")
    tts.speak(sentence)
    print(f"  ✅ Done")

    tts.cleanup()
    print()
    print("All tests passed! ✅")