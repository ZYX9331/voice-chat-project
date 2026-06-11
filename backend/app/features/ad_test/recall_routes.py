"""Stage 10 delayed recall endpoints."""

from __future__ import annotations

import asyncio
import json
import uuid

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from sse_starlette.sse import EventSourceResponse

from app.core.config import TMP_DIR
from app.features.ad_test.recall_service import (
    consume_audio_done,
    initialize_session,
    process_segment,
    process_stop,
    recall_sessions,
)
from app.features.audio.service import (
    auc_submit_and_query,
    cleanup_temp_audio_files,
    convert_webm_to_wav,
    require_auc_env,
)

router = APIRouter(prefix="/api/v1/ad-test/recall", tags=["recall"])
_sse_queues: dict[str, asyncio.Queue] = {}


async def _require_user(token: str):
    if not token:
        raise HTTPException(status_code=401)
    from app.features.auth.service import get_user_from_token

    user = get_user_from_token(token)
    if not user:
        raise HTTPException(status_code=401)
    return user


async def _emit(user_id: str, event: dict):
    queue = _sse_queues.get(user_id)
    if queue:
        await queue.put(event)


async def _transcribe_audio(audio: UploadFile) -> str:
    require_auc_env()
    request_id = uuid.uuid4().hex
    webm_path = TMP_DIR / f"recall-{request_id}.webm"
    wav_path = TMP_DIR / f"recall-{request_id}.wav"
    try:
        data = await audio.read()
        if not data:
            return ""
        webm_path.write_bytes(data)
        convert_webm_to_wav(webm_path, wav_path)
        transcript, _debug = await auc_submit_and_query(wav_path)
        return (transcript or "").strip()
    finally:
        cleanup_temp_audio_files(webm_path, wav_path)


@router.get("/stream")
async def recall_sse(token: str = Query(...)):
    user = await _require_user(token)
    user_id = user.get("id", "anonymous")

    async def events():
        queue: asyncio.Queue = asyncio.Queue()
        _sse_queues[user_id] = queue
        try:
            while True:
                event = await queue.get()
                yield {"event": event["type"], "data": json.dumps(event, ensure_ascii=False)}
        except asyncio.CancelledError:
            pass
        finally:
            _sse_queues.pop(user_id, None)

    return EventSourceResponse(events())


@router.post("/init")
async def init_recall(token: str = Query(...)):
    user = await _require_user(token)
    user_id = user.get("id", "anonymous")
    for event in initialize_session(user_id):
        await _emit(user_id, event)
    return {"ok": True}


@router.post("/segment")
async def recall_segment(
    token: str = Query(...),
    audio: UploadFile | None = File(default=None),
    text: str | None = Form(default=None),
):
    user = await _require_user(token)
    user_id = user.get("id", "anonymous")
    transcript = (text or "").strip()
    if not transcript and audio is not None:
        transcript = await _transcribe_audio(audio)
    for event in await process_segment(user_id, transcript):
        await _emit(user_id, event)
    return {"ok": True, "transcript": transcript}


@router.post("/stop")
async def recall_stop(token: str = Query(...)):
    user = await _require_user(token)
    user_id = user.get("id", "anonymous")
    if user_id not in recall_sessions:
        return {"ok": True}
    for event in await process_stop(user_id):
        await _emit(user_id, event)
    return {"ok": True}


@router.post("/audio-done")
async def recall_audio_done(token: str = Query(...)):
    user = await _require_user(token)
    user_id = user.get("id", "anonymous")
    if user_id not in recall_sessions:
        return {"ok": True}
    for event in consume_audio_done(user_id):
        await _emit(user_id, event)
    return {"ok": True}
