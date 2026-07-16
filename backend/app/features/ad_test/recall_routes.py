"""Stage 10 delayed recall endpoints."""

from __future__ import annotations

import asyncio
import json
import time
import uuid

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sse_starlette.sse import EventSourceResponse

from app.core.config import TMP_DIR
from app.features.ad_test.late_stage_audit import (
    capture_audio_for_audit,
    persist_late_stage_audio_audit,
)
from app.features.ad_test.recall_service import (
    consume_audio_done,
    get_pending_audio_path,
    initialize_session,
    process_segment,
    process_stop,
    recall_sessions,
    resume_session,
)
from app.features.audio.service import (
    cleanup_temp_audio_files,
    convert_webm_to_wav,
    require_sauc_env,
    transcribe_wav_with_sauc,
)

router = APIRouter(prefix="/api/v1/ad-test/recall", tags=["recall"])
_sse_queues: dict[str, asyncio.Queue] = {}
_sse_tickets: dict[str, tuple[str, float]] = {}
_SSE_TICKET_TTL_SECONDS = 300


async def _require_user(token: str):
    if not token:
        raise HTTPException(status_code=401)
    from app.features.auth.service import get_user_from_token

    user = get_user_from_token(token)
    if not user:
        raise HTTPException(status_code=401)
    if (user.get("role") or "").lower() not in {"user", "clinician", "admin"}:
        raise HTTPException(status_code=403, detail="ad test access required")
    return user


async def _require_request_user(token: str | None, authorization: str | None):
    header_token = (authorization or "").removeprefix("Bearer ").strip()
    return await _require_user(header_token or (token or ""))


async def _emit(user_id: str, event: dict) -> bool:
    queue = _sse_queues.get(user_id)
    if queue is None:
        return False
    await queue.put(event)
    return True


def issue_sse_ticket(user_id: str) -> tuple[str, int]:
    now = time.monotonic()
    for ticket, (_, expires_at) in list(_sse_tickets.items()):
        if expires_at <= now:
            _sse_tickets.pop(ticket, None)
    ticket = uuid.uuid4().hex
    _sse_tickets[ticket] = (user_id, now + _SSE_TICKET_TTL_SECONDS)
    return ticket, _SSE_TICKET_TTL_SECONDS


def resolve_sse_ticket(ticket: str) -> str | None:
    record = _sse_tickets.get(ticket)
    if not record:
        return None
    user_id, expires_at = record
    if expires_at <= time.monotonic():
        _sse_tickets.pop(ticket, None)
        return None
    return user_id


async def _transcribe_audio(audio: UploadFile) -> str:
    require_sauc_env()
    request_id = uuid.uuid4().hex
    webm_path = TMP_DIR / f"recall-{request_id}.webm"
    wav_path = TMP_DIR / f"recall-{request_id}.wav"
    try:
        data = await audio.read()
        if not data:
            return ""
        webm_path.write_bytes(data)
        convert_webm_to_wav(webm_path, wav_path)
        transcript, _debug = await transcribe_wav_with_sauc(wav_path, language="zh-CN")
        return (transcript or "").strip()
    finally:
        cleanup_temp_audio_files(webm_path, wav_path)


@router.get("/stream")
async def recall_sse(ticket: str = Query(...)):
    user_id = resolve_sse_ticket(ticket)
    if not user_id:
        raise HTTPException(status_code=401, detail="invalid or expired SSE ticket")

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


@router.post("/stream-ticket")
async def issue_recall_stream_ticket(authorization: str = Header(default="")):
    token = authorization.removeprefix("Bearer ").strip()
    user = await _require_user(token)
    ticket, expires_in = issue_sse_ticket(str(user.get("id") or "anonymous"))
    return {"ticket": ticket, "expiresIn": expires_in}


@router.post("/resume")
async def resume_recall(authorization: str = Header(default="")):
    user = await _require_request_user(None, authorization)
    user_id = user.get("id", "anonymous")
    undelivered_events = []
    for event in resume_session(user_id):
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {"ok": True, "events": undelivered_events}


@router.get("/audio/{audio_id}")
async def get_recall_audio(audio_id: str, authorization: str = Header(default="")):
    user = await _require_request_user(None, authorization)
    path = get_pending_audio_path(user.get("id", "anonymous"), audio_id)
    if not path:
        raise HTTPException(status_code=404, detail="audio unavailable")
    return FileResponse(
        path,
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-store"},
    )


@router.post("/init")
async def init_recall(
    token: str | None = Query(default=None), authorization: str | None = Header(default=None)
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    undelivered_events = []
    for event in initialize_session(user_id):
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {"ok": True, "events": undelivered_events}


@router.post("/segment")
async def recall_segment(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
    audio: UploadFile | None = File(default=None),
    text: str | None = Form(default=None),
    transcriptSource: str | None = Form(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    audio_bytes = await capture_audio_for_audit(audio)
    transcript = (text or "").strip()
    is_realtime_transcript = isinstance(transcriptSource, str) and transcriptSource.strip() == "sauc_realtime"
    transcript_source = "sauc_realtime" if is_realtime_transcript else "sauc_upload"
    if not transcript and audio is not None and not is_realtime_transcript:
        transcript = await _transcribe_audio(audio)
    await persist_late_stage_audio_audit(
        operator_user_id=user_id,
        stage=10,
        audio=audio,
        audio_bytes=audio_bytes,
        transcript=transcript,
        transcript_source=transcript_source,
    )
    undelivered_events = []
    for event in await process_segment(user_id, transcript):
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {"ok": True, "transcript": transcript, "events": undelivered_events}


@router.post("/stop")
async def recall_stop(
    token: str | None = Query(default=None), authorization: str | None = Header(default=None)
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    if user_id not in recall_sessions:
        return {"ok": True, "events": []}
    undelivered_events = []
    for event in await process_stop(user_id):
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {"ok": True, "events": undelivered_events}


@router.post("/audio-done")
async def recall_audio_done(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
    audio_id: str | None = Form(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    if user_id not in recall_sessions:
        return {"ok": True, "events": []}
    undelivered_events = []
    for event in consume_audio_done(user_id, audio_id):
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {"ok": True, "events": undelivered_events}
