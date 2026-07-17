"""Stage 9 abstraction SSE + REST endpoints."""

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
from app.features.ad_test.abstraction_service import (
    abstraction_sessions,
    consume_audio_done,
    initialize_session,
    process_response,
    resolve_label_for_state,
    resume_session,
    terminate_session,
)
from app.features.audio.service import (
    cleanup_temp_audio_files,
    convert_webm_to_wav,
    require_sauc_env,
    transcribe_wav_with_sauc,
)

router = APIRouter(prefix="/api/v1/ad-test/abstraction", tags=["abstraction"])
_sse_queues: dict[str, asyncio.Queue] = {}
_sse_tickets: dict[str, tuple[str, float]] = {}
_SSE_TICKET_TTL_SECONDS = 300
STAGE9_ASR_TIMEOUT_SECONDS = 20
STAGE9_RESPONSE_TIMEOUT_SECONDS = 15
STAGE9_CONVERSION_TIMEOUT_SECONDS = 8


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
    header_value = authorization if isinstance(authorization, str) else ""
    header_token = header_value.removeprefix("Bearer ").strip()
    return await _require_user(header_token or (token or ""))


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


async def _emit(user_id: str, event: dict) -> bool:
    queue = _sse_queues.get(user_id)
    if queue is None:
        return False
    await queue.put(event)
    return True


async def _transcribe_audio(audio: UploadFile | None) -> str:
    if audio is None:
        return ""
    require_sauc_env()
    request_id = uuid.uuid4().hex
    webm_path = TMP_DIR / f"abstraction-{request_id}.webm"
    wav_path = TMP_DIR / f"abstraction-{request_id}.wav"
    try:
        data = await audio.read()
        if not data:
            return ""
        webm_path.write_bytes(data)
        convert_webm_to_wav(
            webm_path,
            wav_path,
            timeout_seconds=STAGE9_CONVERSION_TIMEOUT_SECONDS,
        )
        transcript, _debug = await asyncio.wait_for(
            transcribe_wav_with_sauc(wav_path, language="zh-CN"),
            timeout=STAGE9_ASR_TIMEOUT_SECONDS,
        )
        return (transcript or "").strip()
    except asyncio.TimeoutError as exc:
        raise RuntimeError("Stage 9 speech recognition timed out") from exc
    finally:
        cleanup_temp_audio_files(webm_path, wav_path)


async def _emit_undelivered_events(user_id: str, events: list[dict]) -> list[dict]:
    undelivered_events = []
    for event in events:
        if not await _emit(user_id, event):
            undelivered_events.append(event)
    return undelivered_events


async def _retry_response(user_id: str, error: str) -> dict:
    return {
        "ok": False,
        "retry": True,
        "error": error,
        "events": await _emit_undelivered_events(user_id, resume_session(user_id)),
    }


@router.get("/stream")
async def abstraction_sse(
    ticket: str | None = Query(default=None),
    token: str | None = Query(default=None),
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
            if _sse_queues.get(user_id) is queue:
                _sse_queues.pop(user_id, None)

    return EventSourceResponse(events())


@router.post("/stream-ticket")
async def issue_abstraction_stream_ticket(authorization: str = Header(default="")):
    user = await _require_user(authorization.removeprefix("Bearer ").strip())
    ticket, expires_in = issue_sse_ticket(str(user.get("id") or "anonymous"))
    return {"ticket": ticket, "expiresIn": expires_in}


@router.post("/init")
async def init_abstraction(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    return {
        "ok": True,
        "events": await _emit_undelivered_events(user_id, initialize_session(user_id)),
    }


@router.post("/resume")
async def resume_abstraction(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    return {
        "ok": True,
        "events": await _emit_undelivered_events(user_id, resume_session(user_id)),
    }


@router.post("/respond")
async def receive_respond(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
    audio: UploadFile | None = File(default=None),
    text: str | None = Form(default=None),
    transcriptSource: str | None = Form(default=None),
    submission_action: str | None = Form(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    if submission_action == "status":
        return {
            "ok": True,
            "events": await _emit_undelivered_events(user_id, resume_session(user_id)),
        }
    audio_bytes = await capture_audio_for_audit(audio)
    transcript = (text or "").strip()
    is_realtime_transcript = isinstance(transcriptSource, str) and transcriptSource.strip() == "sauc_realtime"
    transcript_source = "sauc_realtime" if is_realtime_transcript else "sauc_upload"
    current_state = str((abstraction_sessions.get(user_id) or {}).get("state") or "")
    try:
        if not transcript and not is_realtime_transcript:
            transcript = await _transcribe_audio(audio)
        if current_state in {"PAIR1_WAIT", "PAIR2_WAIT"}:
            await persist_late_stage_audio_audit(
                operator_user_id=user_id,
                stage=9,
                audio=audio,
                audio_bytes=audio_bytes,
                transcript=transcript,
                transcript_source=transcript_source,
                submission_label=resolve_label_for_state(current_state),
                submission_kind="formal",
            )
        events = await asyncio.wait_for(
            process_response(user_id, transcript),
            timeout=STAGE9_RESPONSE_TIMEOUT_SECONDS,
        )
    except asyncio.TimeoutError:
        return await _retry_response(user_id, "本题处理超时，请重试作答。")
    except Exception:
        return await _retry_response(user_id, "音频识别暂时不可用，请重试作答。")
    return {
        "ok": True,
        "transcript": transcript,
        "events": await _emit_undelivered_events(user_id, events),
    }


@router.post("/audio-done")
async def audio_done(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
    audio_id: str | None = Form(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    if user_id not in abstraction_sessions:
        return {"ok": True, "events": []}
    return {
        "ok": True,
        "events": await _emit_undelivered_events(user_id, consume_audio_done(user_id, audio_id)),
    }


@router.post("/stop")
async def stop_abstraction(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
):
    user = await _require_request_user(token, authorization)
    user_id = user.get("id", "anonymous")
    if user_id not in abstraction_sessions:
        return {"ok": True, "events": []}
    return {
        "ok": True,
        "events": await _emit_undelivered_events(user_id, terminate_session(user_id)),
    }
