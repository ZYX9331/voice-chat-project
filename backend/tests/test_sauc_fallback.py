import asyncio
import os
import tempfile
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault("APP_ENV", "test")

from app.features.ad_test import abstraction_routes, orientation_routes, recall_routes
from app.features.audio import service as audio_service


class SaucTranscriptionTests(unittest.TestCase):
    def test_final_transcription_uses_sauc_directly(self):
        async def successful_sauc(*_args, **_kwargs):
            return "识别成功", {"transport": "sauc_ws_streaming"}

        with patch.object(audio_service, "sauc_submit_and_query_streaming", successful_sauc):
            transcript, debug = asyncio.run(
                audio_service.transcribe_wav_with_sauc(Path("test.wav"), language="zh-CN")
            )

        self.assertEqual(transcript, "识别成功")
        self.assertEqual(debug["transport"], "sauc_ws_streaming")

    def test_sauc_offline_transcription_reuses_the_realtime_transport(self):
        pcm_data = b"\x01\x00" * 3200
        with tempfile.TemporaryDirectory() as directory:
            wav_path = Path(directory) / "audio.wav"
            with wave.open(str(wav_path), "wb") as wav_file:
                wav_file.setnchannels(1)
                wav_file.setsampwidth(2)
                wav_file.setframerate(16000)
                wav_file.writeframes(pcm_data)

            received = bytearray()

            async def fake_stream(chunks, language=None):
                self.assertEqual(language, "zh-CN")
                async for chunk in chunks:
                    received.extend(chunk)
                yield {"text": "转写文本", "is_final": True}

            with patch.object(audio_service, "sauc_stream_realtime", fake_stream):
                transcript, debug = asyncio.run(
                    audio_service.sauc_submit_and_query_streaming(wav_path, language="zh-CN")
                )

        self.assertEqual(bytes(received), pcm_data)
        self.assertEqual(transcript, "转写文本")
        self.assertEqual(debug["transport"], "sauc_ws_streaming")

    def test_late_stage_routes_use_the_sauc_transcriber(self):
        async def audio_bytes():
            return b"audio"

        async def sauc_transcriber(*_args, **_kwargs):
            return "结果", {}

        for route_module in (abstraction_routes, recall_routes, orientation_routes):
            upload = SimpleNamespace(read=audio_bytes)
            with patch.object(route_module, "require_sauc_env"):
                with patch.object(route_module, "convert_webm_to_wav"):
                    with patch.object(route_module, "cleanup_temp_audio_files"):
                        with patch.object(route_module, "transcribe_wav_with_sauc", sauc_transcriber):
                            transcript = asyncio.run(route_module._transcribe_audio(upload))

            self.assertEqual(transcript, "结果")


if __name__ == "__main__":
    unittest.main()
