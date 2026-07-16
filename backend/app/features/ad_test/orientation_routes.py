"""Stage 11 orientation endpoints."""

from __future__ import annotations

import asyncio
import json
import time
import uuid

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, UploadFile
from sse_starlette.sse import EventSourceResponse

from app.core.config import TMP_DIR
from app.features.ad_test.late_stage_audit import (
    capture_audio_for_audit,
    persist_late_stage_audio_audit,
)
from app.features.ad_test.orientation_service import (
    consume_audio_done,
    initialize_session,
    orientation_sessions,
    process_transcription_failure,
    process_response,
    resume_session,
)
from app.features.audio.service import (
    cleanup_temp_audio_files,
    convert_webm_to_wav,
    require_sauc_env,
    transcribe_wav_with_sauc,
)

router = APIRouter(prefix="/api/v1/ad-test/orientation", tags=["orientation"])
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


async def _transcribe_audio(audio: UploadFile | None) -> str:
    if audio is None:
        return ""
    require_sauc_env()
    request_id = uuid.uuid4().hex
    webm_path = TMP_DIR / f"orientation-{request_id}.webm"
    wav_path = TMP_DIR / f"orientation-{request_id}.wav"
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
async def orientation_sse(
    ticket: str | None = Query(default=None), token: str | None = Query(default=None)
):
    user_id = resolve_sse_ticket(ticket) if ticket else None
    if not user_id:
        user = await _require_user(token or "")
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


@router.post("/stream-ticket")
async def issue_orientation_stream_ticket(authorization: str = Header(default="")):
    user = await _require_user(authorization.removeprefix("Bearer ").strip())
    ticket, expires_in = issue_sse_ticket(str(user.get("id") or "anonymous"))
    return {"ticket": ticket, "expiresIn": expires_in}


@router.post("/resume")
async def resume_orientation(authorization: str = Header(default="")):
    user = await _require_request_user(None, authorization)
    user_id = user.get("id", "anonymous")
    undelivered_events = []
    for event in resume_session(user_id):
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {"ok": True, "events": undelivered_events}


@router.post("/init")
async def init_orientation(
    token: str | None = Query(default=None), authorization: str | None = Header(default=None)
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    undelivered_events = []
    for event in initialize_session(user_id):
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {"ok": True, "events": undelivered_events}


@router.post("/respond")
async def orientation_respond(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
    audio: UploadFile | None = File(default=None),
    text: str | None = Form(default=None),
    transcriptSource: str | None = Form(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    audio_bytes = await capture_audio_for_audit(audio)
    transcript = ""
    transcript_source = (
        "sauc_realtime"
        if isinstance(transcriptSource, str) and transcriptSource.strip() == "sauc_realtime"
        else "sauc_upload"
    )
    if text is not None:
        transcript = text.strip()
        await persist_late_stage_audio_audit(
            operator_user_id=user_id,
            stage=11,
            audio=audio,
            audio_bytes=audio_bytes,
            transcript=transcript,
            transcript_source=transcript_source,
        )
        events = await process_response(user_id, transcript)
    elif audio is None:
        events = process_transcription_failure(user_id, "asr_error")
    else:
        try:
            transcript = await _transcribe_audio(audio)
        except Exception:
            events = process_transcription_failure(user_id, "asr_error")
        else:
            await persist_late_stage_audio_audit(
                operator_user_id=user_id,
                stage=11,
                audio=audio,
                audio_bytes=audio_bytes,
                transcript=transcript,
                transcript_source=transcript_source,
            )
            events = (
                await process_response(user_id, transcript)
                if transcript
                else process_transcription_failure(user_id, "asr_empty")
            )
    undelivered_events = []
    for event in events:
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {
        "ok": bool(transcript),
        "transcript": transcript,
        "retry": not bool(transcript) and text is None,
        "events": undelivered_events,
    }


@router.post("/audio-done")
async def orientation_audio_done(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
    audio_id: str | None = Form(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    if user_id not in orientation_sessions:
        return {"ok": True, "events": []}
    undelivered_events = []
    for event in consume_audio_done(user_id, audio_id):
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return {"ok": True, "events": undelivered_events}
