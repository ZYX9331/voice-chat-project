"""Shared audio audit persistence for the SSE-driven MoCA late stages."""

from __future__ import annotations

import asyncio

from fastapi import UploadFile

from app.features.ad_test.service import persist_late_stage_audio_turn

_store_lock: asyncio.Lock | None = None


def configure_late_stage_audit_store_lock(store_lock: asyncio.Lock) -> None:
    global _store_lock
    _store_lock = store_lock


async def capture_audio_for_audit(audio: UploadFile | None) -> bytes:
    if audio is None or not callable(getattr(audio, "read", None)):
        return b""
    data = await audio.read()
    if callable(getattr(audio, "seek", None)):
        await audio.seek(0)
    return data


async def persist_late_stage_audio_audit(
    *,
    operator_user_id: str,
    stage: int,
    audio: UploadFile | None,
    audio_bytes: bytes,
    transcript: str | None,
    transcript_source: str,
    submission_label: str | None = None,
    submission_kind: str | None = None,
) -> dict | None:
    if not audio_bytes:
        return None

    def persist() -> dict | None:
        return persist_late_stage_audio_turn(
            operator_user_id,
            stage,
            audio.filename if audio else None,
            audio.content_type if audio else None,
            audio_bytes,
            transcript,
            transcript_source,
            submission_label,
            submission_kind,
        )

    if _store_lock is None:
        return persist()
    async with _store_lock:
        return persist()
