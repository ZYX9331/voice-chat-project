import base64
from collections.abc import AsyncIterator, Awaitable, Callable

from app.core.config import TTS_ENCODING
from app.features.chat.service import iter_ark_stream
from app.features.chat.structured_reply import (
    build_structured_reply_meta,
    extract_streamed_patient_text,
    parse_structured_reply,
)
from app.features.tts.service import stream_tts_v3_sse

MessageProvider = Callable[[], Awaitable[list[dict[str, str]]]]
PersistTurn = Callable[[str, dict], Awaitable[dict | None]]


async def iter_text_chat_tts_events(
    *,
    session_id: str,
    session_title: str,
    transcript: str,
    message_provider: MessageProvider,
    persist_turn: PersistTurn,
    tts_enabled: bool,
) -> AsyncIterator[dict]:
    assistant_parts: list[str] = []
    streamed_patient_text = ""

    try:
        yield {
            "type": "start",
            "sessionId": session_id,
            "sessionTitle": session_title,
            "transcript": transcript,
        }

        messages = await message_provider()
        async for delta in iter_ark_stream(messages):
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
                yield {"type": "delta", "content": streamed_delta}

        raw_assistant_text = "".join(assistant_parts).strip()
        structured_reply = parse_structured_reply(raw_assistant_text)
        assistant_text = structured_reply.patient_text
        if assistant_text and assistant_text != streamed_patient_text:
            if assistant_text.startswith(streamed_patient_text):
                streamed_delta = assistant_text[len(streamed_patient_text) :]
            else:
                streamed_delta = assistant_text
            if streamed_delta:
                yield {"type": "delta", "content": streamed_delta}

        session = await persist_turn(
            assistant_text,
            build_structured_reply_meta(structured_reply),
        )
        if not session:
            raise RuntimeError("session not found")

        if tts_enabled and assistant_text:
            index = 0
            try:
                async for audio in stream_tts_v3_sse(assistant_text, session_id):
                    index += 1
                    yield {
                        "type": "audio_segment",
                        "segmentId": f"seg_{index:03d}",
                        "index": index,
                        "encoding": TTS_ENCODING,
                        "audio": base64.b64encode(audio).decode("utf-8"),
                    }
            except Exception as exc:
                print(f"TTS stream failed, fallback to /tts/full: {exc}")

        yield {"type": "audio_done"}
        yield {"type": "done"}
    except Exception as exc:
        yield {"type": "error", "message": str(exc)}
