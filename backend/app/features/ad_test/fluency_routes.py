"""
Stage 8 — 词语流畅性 (Verbal Fluency)

SSE-backed vegetable recognition pipeline:
  stable ASR deltas → local vocabulary → unknown-term LLM fallback → vegetable count
  sidebar: 60s countdown, reminder audio, stop_llm signal
"""
import asyncio
import json
import time
import uuid
from fastapi import APIRouter, Header, HTTPException, Query
from sse_starlette.sse import EventSourceResponse
from app.features.ad_test.fluency_service import (
    apply_batch_result,
    fluency_sessions,
    FluencySession,
    create_fluency_session,
    persist_result_snapshot,
    process_batch,
    process_local_segment,
    LLM_UNKNOWN_BATCH_SIZE,
    VEG_TARGET,
)

router = APIRouter(prefix="/api/v1/ad-test/fluency", tags=["fluency"])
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


@router.post("/init")
async def initialize_fluency(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
):
    """Start a fresh Stage 8 runtime for the current assessment attempt."""
    user = await _require_request_user(token, authorization)
    sid = user.get("id", "anonymous")
    fluency_sessions[sid] = create_fluency_session()
    return {"ok": True}


@router.post("/segment")
async def receive_segment(
    payload: dict | None = None,
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
):
    """Receive one ASR segment from the frontend."""
    user = await _require_request_user(token, authorization)
    sid = user.get("id", "anonymous")
    session = fluency_sessions.setdefault(sid, create_fluency_session())
    if session["finalize_requested"]:
        return {"ok": True, "finalizing": True}

    text = (payload or {}).get("text", "").strip()
    if not text:
        return {"ok": True}

    local_result = process_local_segment(session, text)
    if local_result["word_results"]:
        await _apply_result_and_emit(sid, session, local_result)

    if len(session["batch_buffer"]) >= LLM_UNKNOWN_BATCH_SIZE:
        _schedule_llm_batch(sid, session)

    return {"ok": True}


@router.post("/flush")
async def flush_segments(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
):
    """60s done — flush remaining buffer."""
    user = await _require_request_user(token, authorization)
    sid = user.get("id", "anonymous")
    session = fluency_sessions.get(sid)
    if not session:
        return {"ok": True}

    if session["finalized"]:
        return {"ok": True, "finalizing": False}

    session["finalize_requested"] = True
    persist_result_snapshot(sid, session, grading_status="pending")
    _schedule_finalization(sid, session)
    return {"ok": True, "finalizing": True}


@router.get("/stream")
async def fluency_sse(
    ticket: str | None = Query(default=None),
    token: str | None = Query(default=None),
):
    """SSE stream — frontend connects to receive play_audio/stop_llm/task_complete."""
    sid = resolve_sse_ticket(ticket) if ticket else None
    if not sid:
        user = await _require_user(token or "")
        sid = user.get("id", "anonymous")

    async def events():
        q: asyncio.Queue = asyncio.Queue()
        _sse_queues[sid] = q
        try:
            while True:
                event = await q.get()
                yield {"event": event["type"], "data": json.dumps(event, ensure_ascii=False)}
        except asyncio.CancelledError:
            pass
        finally:
            _sse_queues.pop(sid, None)

    return EventSourceResponse(events())


@router.post("/stream-ticket")
async def issue_fluency_stream_ticket(authorization: str = Header(default="")):
    user = await _require_user(authorization.removeprefix("Bearer ").strip())
    ticket, expires_in = issue_sse_ticket(str(user.get("id") or "anonymous"))
    return {"ticket": ticket, "expiresIn": expires_in}


async def _trigger_llm_batch(sid: str, session: FluencySession):
    """Process batch_buffer through LLM."""
    async with session["llm_lock"]:
        batch = list(session["batch_buffer"])
        session["batch_buffer"] = []
        if not batch:
            return

        result = await process_batch(
            already_valid=session["valid_vegetables"],
            batch=batch,
            tail_is_nonveg=session["tail_is_nonveg"],
        )
        if not result:
            return

        await _apply_result_and_emit(sid, session, result)


def _schedule_llm_batch(sid: str, session: FluencySession) -> None:
    """Keep LLM latency off the realtime ASR request path."""
    task = asyncio.create_task(_trigger_llm_batch(sid, session))
    session["llm_tasks"].add(task)
    task.add_done_callback(session["llm_tasks"].discard)


async def _wait_for_llm_batches(session: FluencySession) -> None:
    while session["llm_tasks"]:
        await asyncio.gather(*list(session["llm_tasks"]), return_exceptions=True)


def _schedule_finalization(sid: str, session: FluencySession) -> None:
    task = session["finalization_task"]
    if task and not task.done():
        return
    task = asyncio.create_task(_finalize_after_llm(sid, session))
    session["finalization_task"] = task


async def _finalize_after_llm(sid: str, session: FluencySession) -> None:
    if session["batch_buffer"]:
        _schedule_llm_batch(sid, session)
    await _wait_for_llm_batches(session)

    veg_total = len(session["valid_vegetables"])
    score = 1 if veg_total >= VEG_TARGET else 0
    session["score"] = score
    session["finalized"] = True
    persist_result_snapshot(sid, session)
    await _emit(sid, {"type": "task_complete", "veg_count": veg_total, "score": score})


async def _apply_result_and_emit(sid: str, session: FluencySession, result: dict):
    apply_batch_result(session, result)

    # Check consecutive non-veg → reminder
    for w in result.get("word_results", []):
        if w.get("is_vegetable"):
            session["consecutive_nonveg"] = 0
        elif w.get("source") == "unresolved":
            continue
        else:
            session["consecutive_nonveg"] += 1
            if session["consecutive_nonveg"] >= 2 and not session["reminder_given"]:
                session["reminder_given"] = True
                session["consecutive_nonveg"] = 0
                await _emit(sid, {"type": "play_audio", "file": "08-verbal-fluency-reminder.mp3"})

    # Check if reached target
    if len(session["valid_vegetables"]) >= VEG_TARGET and not session["reached_11"]:
        session["reached_11"] = True
        await _emit(sid, {"type": "stop_llm"})


# ---- SSE event emitter (in-memory) ----
_sse_queues: dict[str, asyncio.Queue] = {}

async def _emit(sid: str, event: dict):
    q = _sse_queues.get(sid)
    if q:
        await q.put(event)
