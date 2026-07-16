"""ASR upload transcription helpers shared by AD test runtime routes."""

from __future__ import annotations

import uuid

from fastapi import UploadFile

from app.core.config import TMP_DIR
from app.features.audio.service import (
    cleanup_temp_audio_files,
    convert_webm_to_wav,
    require_sauc_env,
    transcribe_wav_with_sauc,
)


async def transcribe_optional_upload(audio: UploadFile | None, *, prefix: str) -> str:
    if audio is None:
        return ""
    require_sauc_env()
    request_id = uuid.uuid4().hex
    webm_path = TMP_DIR / f"{prefix}-{request_id}.webm"
    wav_path = TMP_DIR / f"{prefix}-{request_id}.wav"
    try:
        data = await audio.read()
        if not data:
            return ""
        webm_path.write_bytes(data)
        convert_webm_to_wav(webm_path, wav_path)
        transcript, _debug = await transcribe_wav_with_sauc(wav_path)
        return (transcript or "").strip()
    finally:
        cleanup_temp_audio_files(webm_path, wav_path)
