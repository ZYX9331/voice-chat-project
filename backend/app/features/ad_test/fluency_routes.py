"""
Stage 8 — 词语流畅性 (Verbal Fluency)

SSE-backed vegetable recognition pipeline:
  ASR segments → batch buffer (6) → LLM → vegetable count
  sidebar: 60s countdown, reminder audio, stop_llm signal
"""
import asyncio
import json
import uuid
from fastapi import APIRouter, Query, HTTPException
from fastapi.responses import StreamingResponse
from sse_starlette.sse import EventSourceResponse
from app.features.ad_test.fluency_service import (
    apply_batch_result,
    fluency_sessions,
    FluencySession,
    create_fluency_session,
    persist_result_snapshot,
    process_batch,
    record_segment,
    VEG_TARGET,
)

router = APIRouter(prefix="/api/v1/ad-test/fluency", tags=["fluency"])


async def _require_user(token: str):
    if not token:
        raise HTTPException(status_code=401)
    from app.features.auth.service import get_user_from_token
    user = get_user_from_token(token)
    if not user:
        raise HTTPException(status_code=401)
    return user


@router.post("/segment")
async def receive_segment(token: str = Query(...), payload: dict = None):
    """Receive one ASR segment from the frontend."""
    user = await _require_user(token)
    sid = user.get("id", "anonymous")
    session = fluency_sessions.setdefault(sid, create_fluency_session())

    text = (payload or {}).get("text", "").strip()
    if not text:
        return {"ok": True}

    record_segment(session, text)
    session["batch_buffer"].append(text)

    if len(session["batch_buffer"]) >= 6:
        await _trigger_llm_batch(sid, session)

    return {"ok": True}


@router.post("/flush")
async def flush_segments(token: str = Query(...)):
    """60s done — flush remaining buffer."""
    user = await _require_user(token)
    sid = user.get("id", "anonymous")
    session = fluency_sessions.get(sid)
    if not session:
        return {"ok": True}

    if session["batch_buffer"]:
        await _trigger_llm_batch(sid, session, is_flush=True)

    # Final scoring
    veg_total = len(session["valid_vegetables"])
    score = 1 if veg_total >= VEG_TARGET else 0
    session["score"] = score
    persist_result_snapshot(sid, session)

    await _emit(sid, {"type": "task_complete", "veg_count": veg_total, "score": score})
    return {"ok": True, "veg_count": veg_total, "score": score}


@router.get("/stream")
async def fluency_sse(token: str = Query(...)):
    """SSE stream — frontend connects to receive play_audio/stop_llm/task_complete."""
    user = await _require_user(token)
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


async def _trigger_llm_batch(sid: str, session: FluencySession, is_flush: bool = False):
    """Process batch_buffer through LLM."""
    if session["reached_11"]:
        session["batch_buffer"] = []
        return

    batch = list(session["batch_buffer"])
    session["batch_buffer"] = []

    result = await process_batch(
        already_valid=session["valid_vegetables"],
        batch=batch,
        tail_is_nonveg=session["tail_is_nonveg"],
    )
    if not result:
        return

    apply_batch_result(session, result)

    # Check consecutive non-veg → reminder
    for w in result.get("word_results", []):
        if w.get("is_vegetable"):
            session["consecutive_nonveg"] = 0
        else:
            session["consecutive_nonveg"] += 1
            if session["consecutive_nonveg"] >= 2 and not session["reminder_given"]:
                session["reminder_given"] = True
                session["consecutive_nonveg"] = 0
                await _emit(sid, {"type": "play_audio", "file": "08-verbal-fluency-reminder.mp3"})

    # Check if reached target
    if len(session["valid_vegetables"]) >= VEG_TARGET:
        session["reached_11"] = True
        await _emit(sid, {"type": "stop_llm"})


# ---- SSE event emitter (in-memory) ----
_sse_queues: dict[str, asyncio.Queue] = {}

async def _emit(sid: str, event: dict):
    q = _sse_queues.get(sid)
    if q:
        await q.put(event)
