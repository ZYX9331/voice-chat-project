import os
import unittest
from pathlib import Path

os.environ.setdefault("APP_ENV", "test")

from app.features.audio.routes import get_audio_media_type


class AudioRouteTests(unittest.TestCase):
    def test_ad_screening_audio_route_accepts_supported_browser_audio_types(self):
        cases = {
            "answer.webm": "audio/webm",
            "answer.wav": "audio/wav",
            "answer.mp3": "audio/mpeg",
            "answer.ogg": "audio/ogg",
            "ANSWER.WAV": "audio/wav",
        }

        for filename, expected in cases.items():
            with self.subTest(filename=filename):
                self.assertEqual(get_audio_media_type(Path(filename)), expected)

    def test_ad_screening_audio_route_rejects_non_audio_types(self):
        self.assertIsNone(get_audio_media_type(Path("answer.txt")))


if __name__ == "__main__":
    unittest.main()
