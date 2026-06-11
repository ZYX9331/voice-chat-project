import asyncio
import base64
import uuid

from fastapi import APIRouter, HTTPException, Header
from fastapi.responses import StreamingResponse

from app.features.auth.service import get_user_from_authorization
from app.features.chat.service import (
    build_chat_messages as build_chat_messages_service,
    iter_ark_stream as iter_ark_stream_service,
    generate_reply_with_memory as generate_reply_with_memory_service,
    resolve_system_prompt,
)
from app.features.chat.structured_reply import (
    build_structured_reply_meta,
    extract_streamed_patient_text,
    parse_structured_reply,
)
from app.core.config import (
    ARK_MODEL,
    MAX_HISTORY_ROUNDS,
    TTS_ENCODING,
)
from app.core.models import TextChatRequest
from app.features.sessions.service import (
    append_chat_turn as append_chat_turn_service,
    get_session_detail as get_session_detail_service,
)
from app.features.tts.service import has_tts_sse_env, stream_tts_v3_sse
from app.core.utils import (
    sse_event,
    make_session_id,
    make_user_message,
    shorten_title,
)


def get_router(store_lock):
    router = APIRouter()

    def require_user(authorization: str | None):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        return user

    async def get_session_detail(session_id: str, user_id: str) -> dict | None:
        async with store_lock:
            return get_session_detail_service(session_id, user_id)

    async def append_chat_turn(
        session_id: str,
        user_id: str,
        user_message: dict,
        assistant_text: str,
        assistant_meta: dict | None = None,
        prompt_mode: str | None = None,
        system_prompt_snapshot: str | None = None,
    ) -> dict | None:
        async with store_lock:
            return append_chat_turn_service(
                session_id,
                user_id,
                user_message,
                assistant_text,
                assistant_meta=assistant_meta,
                prompt_mode=prompt_mode,
                system_prompt_snapshot=system_prompt_snapshot,
            )

    async def get_model_history(session_id: str, user_id: str) -> list[dict[str, str]]:
        session = await get_session_detail(session_id, user_id)
        if not session:
            return []

        raw_messages = session.get("messages", [])
        history = []
        for item in raw_messages[-MAX_HISTORY_ROUNDS * 2 :]:
            role = item.get("role")
            text = (item.get("text") or "").strip()
            if role in ("user", "assistant") and text:
                history.append({"role": role, "content": text})
        return history

    async def resolve_session_title(session_id: str, user_id: str, fallback_text: str) -> str:
        session = await get_session_detail(session_id, user_id)
        title = (session or {}).get("title") if session else None
        if title:
            return title
        return shorten_title(fallback_text) if fallback_text else "New Chat"

    @router.post("/chat/text")
    async def chat_text(payload: TextChatRequest, authorization: str | None = Header(default=None)):
        user = require_user(authorization)
        user_text = (payload.text or "").strip()
        if not user_text:
            raise HTTPException(status_code=400, detail="text is required")

        sid = payload.sessionId or make_session_id()
        rid = str(uuid.uuid4())
        prompt_mode = payload.promptMode
        if payload.sessionId:
            existing = await get_session_detail(payload.sessionId, user.get("id"))
            if not existing:
                raise HTTPException(status_code=404, detail="session not found")
            if existing.get("promptMode"):
                prompt_mode = existing.get("promptMode")

        prompt_mode, system_prompt = resolve_system_prompt(
            prompt_mode, payload.systemPromptOverride, payload.stage
        )

        try:
            assistant_text, session = await generate_reply_with_memory_service(
                session_id=sid,
                user_text=user_text,
                history_provider=lambda session_id: get_model_history(session_id, user.get("id")),
                append_chat_turn_func=lambda session_id, user_message, assistant_text, assistant_meta: append_chat_turn(
                    session_id,
                    user.get("id"),
                    user_message,
                    assistant_text,
                    assistant_meta,
                    prompt_mode=prompt_mode,
                    system_prompt_snapshot=system_prompt,
                ),
                system_prompt=system_prompt,
            )
            if not session:
                raise HTTPException(status_code=404, detail="session not found")

            return {
                "requestId": rid,
                "sessionId": sid,
                "sessionTitle": session.get("title", "New Chat"),
                "userText": user_text,
                "assistantText": assistant_text,
                "debug": {
                    "ark_model": ARK_MODEL,
                    "history_rounds": len(session.get("messages", [])) // 2,
                },
            }
        except RuntimeError as e:
            raise HTTPException(status_code=500, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"未处理异常：{str(e)}")

    @router.post("/chat/text/stream")
    async def chat_text_stream(
        payload: TextChatRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        user_text = (payload.text or "").strip()
        if not user_text:
            raise HTTPException(status_code=400, detail="text is required")

        sid = payload.sessionId or make_session_id()
        prompt_mode = payload.promptMode
        if payload.sessionId:
            existing = await get_session_detail(payload.sessionId, user.get("id"))
            if not existing:
                raise HTTPException(status_code=404, detail="session not found")
            if existing.get("promptMode"):
                prompt_mode = existing.get("promptMode")
        session_title = await resolve_session_title(sid, user.get("id"), user_text)
        user_message = make_user_message(user_text, input_type="text")
        prompt_mode, system_prompt = resolve_system_prompt(
            prompt_mode, payload.systemPromptOverride, payload.stage
        )

        async def event_stream():
            assistant_parts: list[str] = []
            streamed_patient_text = ""
            try:
                yield sse_event(
                    {
                        "type": "start",
                        "sessionId": sid,
                        "sessionTitle": session_title,
                        "transcript": user_text,
                    }
                )

                messages = await build_chat_messages_service(
                    session_id=sid,
                    user_text=user_text,
                    history_provider=lambda session_id: get_model_history(
                        session_id, user.get("id")
                    ),
                    system_prompt=system_prompt,
                )
                async for delta in iter_ark_stream_service(messages):
                    assistant_parts.append(delta)
                    patient_text = extract_streamed_patient_text("".join(assistant_parts))
                    if not patient_text:
                        continue
                    if patient_text.startswith(streamed_patient_text):
                        streamed_delta = patient_text[len(streamed_patient_text) :]
                    else:
                        streamed_delta = patient_text
                    if streamed_delta:
                        streamed_patient_text = patient_text
                        yield sse_event({"type": "delta", "content": streamed_delta})

                raw_assistant_text = "".join(assistant_parts).strip()
                structured_reply = parse_structured_reply(raw_assistant_text)
                assistant_text = structured_reply.patient_text
                if assistant_text and assistant_text != streamed_patient_text:
                    if assistant_text.startswith(streamed_patient_text):
                        streamed_delta = assistant_text[len(streamed_patient_text) :]
                    else:
                        streamed_delta = assistant_text
                    if streamed_delta:
                        yield sse_event({"type": "delta", "content": streamed_delta})
                session = await append_chat_turn(
                    sid,
                    user.get("id"),
                    user_message,
                    assistant_text,
                    assistant_meta=build_structured_reply_meta(structured_reply),
                    prompt_mode=prompt_mode,
                    system_prompt_snapshot=system_prompt,
                )
                if not session:
                    raise HTTPException(status_code=404, detail="session not found")

                yield sse_event({"type": "done"})
            except Exception as e:
                yield sse_event({"type": "error", "message": str(e)})

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @router.post("/chat/text/stream-tts")
    async def chat_text_stream_tts(
        payload: TextChatRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        user_text = (payload.text or "").strip()
        if not user_text:
            raise HTTPException(status_code=400, detail="text is required")

        sid = payload.sessionId or make_session_id()
        prompt_mode = payload.promptMode
        if payload.sessionId:
            existing = await get_session_detail(payload.sessionId, user.get("id"))
            if not existing:
                raise HTTPException(status_code=404, detail="session not found")
            if existing.get("promptMode"):
                prompt_mode = existing.get("promptMode")
        session_title = await resolve_session_title(sid, user.get("id"), user_text)
        user_message = make_user_message(user_text, input_type="text")
        prompt_mode, system_prompt = resolve_system_prompt(
            prompt_mode, payload.systemPromptOverride, payload.stage
        )

        async def event_stream():
            queue: asyncio.Queue[dict | None] = asyncio.Queue()
            tts_enabled = has_tts_sse_env()

            async def producer():
                assistant_parts: list[str] = []
                streamed_patient_text = ""

                try:
                    await queue.put(
                        {
                            "type": "start",
                            "sessionId": sid,
                            "sessionTitle": session_title,
                            "transcript": user_text,
                        }
                    )

                    messages = await build_chat_messages_service(
                        session_id=sid,
                        user_text=user_text,
                        history_provider=lambda session_id: get_model_history(
                            session_id, user.get("id")
                        ),
                        system_prompt=system_prompt,
                    )
                    async for delta in iter_ark_stream_service(messages):
                        assistant_parts.append(delta)
                        patient_text = extract_streamed_patient_text("".join(assistant_parts))
                        if not patient_text:
                            continue
                        if patient_text.startswith(streamed_patient_text):
                            streamed_delta = patient_text[len(streamed_patient_text) :]
                        else:
                            streamed_delta = patient_text
                        if streamed_delta:
                            streamed_patient_text = patient_text
                            await queue.put({"type": "delta", "content": streamed_delta})

                    raw_assistant_text = "".join(assistant_parts).strip()
                    structured_reply = parse_structured_reply(raw_assistant_text)
                    assistant_text = structured_reply.patient_text
                    if assistant_text and assistant_text != streamed_patient_text:
                        if assistant_text.startswith(streamed_patient_text):
                            streamed_delta = assistant_text[len(streamed_patient_text) :]
                        else:
                            streamed_delta = assistant_text
                        if streamed_delta:
                            await queue.put({"type": "delta", "content": streamed_delta})
                    session = await append_chat_turn(
                        sid,
                        user.get("id"),
                        user_message,
                        assistant_text,
                        assistant_meta=build_structured_reply_meta(structured_reply),
                        prompt_mode=prompt_mode,
                        system_prompt_snapshot=system_prompt,
                    )
                    if not session:
                        raise HTTPException(status_code=404, detail="session not found")

                    if tts_enabled and assistant_text:
                        index = 0
                        try:
                            async for audio in stream_tts_v3_sse(assistant_text, sid):
                                index += 1
                                audio_b64 = base64.b64encode(audio).decode("utf-8")
                                print(
                                    "emit audio_segment "
                                    f"idx={index} raw_bytes_len={len(audio)} "
                                    f"base64_len={len(audio_b64)}"
                                )
                                payload = {
                                    "type": "audio_segment",
                                    "segmentId": f"seg_{index:03d}",
                                    "index": index,
                                    "encoding": TTS_ENCODING,
                                    "audio": audio_b64,
                                }
                                await queue.put(payload)
                        except Exception as e:
                            print(f"SSE stream failed, fallback to /tts/full: {e}")
                        finally:
                            print(f"emit audio_done total_segments={index}")
                            await queue.put({"type": "audio_done"})
                    else:
                        print("emit audio_done total_segments=0")
                        await queue.put({"type": "audio_done"})

                    await queue.put({"type": "done"})
                except Exception as e:
                    await queue.put({"type": "error", "message": str(e)})
                finally:
                    await queue.put(None)

            producer_task = asyncio.create_task(producer())
            try:
                while True:
                    item = await queue.get()
                    if item is None:
                        break
                    yield sse_event(item)
            finally:
                producer_task.cancel()

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return router

