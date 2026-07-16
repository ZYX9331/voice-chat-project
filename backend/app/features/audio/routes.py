import re
import uuid
from pathlib import Path

from fastapi import APIRouter, UploadFile, File, Form, HTTPException, Header
from fastapi.responses import FileResponse, StreamingResponse

from app.features.auth.service import (
    get_user_from_authorization,
    get_user_from_token,
    extract_bearer_token,
    is_admin,
)
from app.features.audio.service import (
    require_sauc_env,
    ensure_ffmpeg,
    convert_webm_to_wav,
    transcribe_wav_with_sauc,
    build_audio_paths,
    persist_uploaded_audio,
    build_public_audio_urls,
    build_audio_registry_item,
    cleanup_temp_audio_files,
)
from app.core.database import upsert_companion_audio_asset
from app.features.research.asset_models import ResearchAssetContext
from app.features.research.asset_service import ingest_audio_research_asset
from app.features.chat.service import (
    build_chat_messages as build_chat_messages_service,
    iter_ark_stream as iter_ark_stream_service,
    generate_reply_with_memory as generate_reply_with_memory_service,
    resolve_system_prompt,
    require_ark_env,
)
from app.features.chat.structured_reply import (
    build_structured_reply_meta,
    extract_streamed_patient_text,
    parse_structured_reply,
)
from app.core.config import (
    ARK_MODEL,
    AUDIO_DIR,
    COMPANION_AUDIO_DIR,
    AD_TEST_PATIENTS_DIR,
    TMP_DIR,
    MAX_HISTORY_ROUNDS,
)
from app.features.sessions.service import (
    append_chat_turn as append_chat_turn_service,
    get_session_detail as get_session_detail_service,
)
from app.core.storage import load_audio_registry, save_audio_registry
from app.core.utils import (
    sse_event,
    make_session_id,
    make_message_id,
    make_audio_id,
    make_user_message,
    shorten_title,
)

AUDIO_MEDIA_TYPES = {
    ".webm": "audio/webm",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
}


def get_audio_media_type(path: Path) -> str | None:
    return AUDIO_MEDIA_TYPES.get(path.suffix.lower())


def get_router(store_lock):
    router = APIRouter()

    def require_user(authorization: str | None, token: str | None = None):
        user = get_user_from_authorization(authorization)
        if not user and token:
            user = get_user_from_token(token)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        return user

    def require_admin(authorization: str | None, token: str | None = None):
        user = require_user(authorization, token)
        if not is_admin(user):
            raise HTTPException(status_code=403, detail="admin required")
        return user

    def append_token(url: str, token: str | None) -> str:
        if not token:
            return url
        sep = "&" if "?" in url else "?"
        return f"{url}{sep}token={token}"

    async def append_audio_registry_item(item: dict):
        async with store_lock:
            data = load_audio_registry()
            items = data.setdefault("items", [])
            items.append(item)
            save_audio_registry(data)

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
        assistant_message_id: str | None = None,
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
                assistant_message_id=assistant_message_id,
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

    @router.get("/download/{filename}")
    def download_file(
        filename: str,
        authorization: str | None = Header(default=None),
        token: str | None = None,
    ):
        require_user(authorization, token)
        if Path(filename).name != filename:
            raise HTTPException(status_code=400, detail="invalid filename")

        if not re.fullmatch(r"[a-f0-9\-]+\.wav", filename):
            raise HTTPException(status_code=400, detail="invalid wav filename")

        path = TMP_DIR / filename
        if not path.exists():
            raise HTTPException(status_code=404, detail="file not found")

        return FileResponse(
            path=str(path),
            media_type="audio/wav",
            filename=filename,
        )

    @router.get("/audio/{subpath:path}")
    def get_audio_file(
        subpath: str,
        authorization: str | None = Header(default=None),
        token: str | None = None,
    ):
        require_user(authorization, token)
        if ".." in subpath:
            raise HTTPException(status_code=400, detail="invalid path")

        full_path = (AUDIO_DIR / subpath).resolve()
        base_path = AUDIO_DIR.resolve()

        if base_path not in full_path.parents and full_path != base_path:
            raise HTTPException(status_code=400, detail="invalid path")

        if full_path.suffix.lower() != ".webm":
            raise HTTPException(status_code=400, detail="invalid audio type")

        if not full_path.exists():
            raise HTTPException(status_code=404, detail="file not found")

        return FileResponse(
            path=str(full_path),
            media_type="audio/webm",
            filename=full_path.name,
        )

    def serve_domain_audio(base_dir: Path, subpath: str):
        if ".." in subpath:
            raise HTTPException(status_code=400, detail="invalid path")

        full_path = (base_dir / subpath).resolve()
        base_path = base_dir.resolve()
        if base_path not in full_path.parents and full_path != base_path:
            raise HTTPException(status_code=400, detail="invalid path")
        media_type = get_audio_media_type(full_path)
        if not media_type:
            raise HTTPException(status_code=400, detail="invalid audio type")
        if not full_path.exists():
            raise HTTPException(status_code=404, detail="file not found")
        return FileResponse(
            path=str(full_path),
            media_type=media_type,
            filename=full_path.name,
        )

    @router.get("/companion-audio/{subpath:path}")
    def get_companion_audio_file(
        subpath: str,
        authorization: str | None = Header(default=None),
        token: str | None = None,
    ):
        require_user(authorization, token)
        return serve_domain_audio(COMPANION_AUDIO_DIR, subpath)

    @router.get("/ad-screening-audio/{subpath:path}")
    def get_ad_screening_audio_file(
        subpath: str,
        authorization: str | None = Header(default=None),
        token: str | None = None,
    ):
        require_user(authorization, token)
        return serve_domain_audio(AD_TEST_PATIENTS_DIR, subpath)

    @router.get("/audio-registry")
    def get_audio_registry(authorization: str | None = Header(default=None)):
        require_admin(authorization)
        return load_audio_registry()

    @router.post("/chat/audio")
    async def chat_audio(
        audio: UploadFile = File(...),
        sessionId: str | None = Form(default=None),
        deviceLabel: str | None = Form(default=None),
        promptMode: str | None = Form(default=None),
        systemPromptOverride: str | None = Form(default=None),
        assistantMessageId: str | None = Form(default=None),
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        require_sauc_env()
        require_ark_env()
        ensure_ffmpeg()

        sid = sessionId or make_session_id()
        rid = str(uuid.uuid4())
        message_id = make_message_id()
        audio_id = make_audio_id()
        prompt_mode = promptMode
        if sessionId:
            existing = await get_session_detail(sessionId, user.get("id"))
            if not existing:
                raise HTTPException(status_code=404, detail="session not found")
            if existing.get("promptMode"):
                prompt_mode = existing.get("promptMode")
        prompt_mode, system_prompt = resolve_system_prompt(prompt_mode, systemPromptOverride)

        audio_paths = build_audio_paths(sid, rid, message_id)
        stored_filename = audio_paths["stored_filename"]
        stored_path = audio_paths["stored_path"]
        webm_path = audio_paths["webm_path"]
        wav_path = audio_paths["wav_path"]

        try:
            data = await audio.read()
            persist_uploaded_audio(data, stored_path, webm_path)

            convert_webm_to_wav(webm_path, wav_path)

            public_wav_url, public_audio_url = build_public_audio_urls(
                wav_path, stored_path
            )
            public_wav_url = append_token(
                public_wav_url, extract_bearer_token(authorization)
            )

            final_text, asr_debug = await transcribe_wav_with_sauc(
                wav_path,
                language="zh-CN",
            )
            final_text = (final_text or "").strip()
            if not final_text:
                final_text = "（未识别到清晰语音）"

            user_message = make_user_message(
                final_text,
                input_type="audio",
                message_id=message_id,
                audio_id=audio_id,
                audio_url=public_audio_url,
            )

            assistant_text, session = await generate_reply_with_memory_service(
                session_id=sid,
                user_text=final_text,
                history_provider=lambda session_id: get_model_history(session_id, user.get("id")),
                append_chat_turn_func=lambda session_id, user_message, assistant_text, assistant_meta: append_chat_turn(
                    session_id,
                    user.get("id"),
                    user_message,
                    assistant_text,
                    assistant_meta,
                    prompt_mode=prompt_mode,
                    system_prompt_snapshot=system_prompt,
                    assistant_message_id=assistantMessageId,
                ),
                user_message=user_message,
                system_prompt=system_prompt,
            )
            if not session:
                raise HTTPException(status_code=404, detail="session not found")

            registry_item = build_audio_registry_item(
                audio_id=audio_id,
                session_id=sid,
                message_id=message_id,
                session_title=session.get("title", "New Chat"),
                input_type="audio",
                original_filename=audio.filename or "recording.webm",
                stored_filename=stored_filename,
                stored_path=stored_path,
                public_url=public_audio_url,
                content_type=audio.content_type or "audio/webm",
                transcript=final_text,
                assistant_reply=assistant_text,
                user_id=user.get("id"),
                prompt_mode=prompt_mode,
                is_persisted=True,
            )
            await append_audio_registry_item(registry_item)
            if prompt_mode == "companion":
                upsert_companion_audio_asset(registry_item)

            try:
                context = ResearchAssetContext(
                    user_id=user.get("id"),
                    session_id=sid,
                    message_id=message_id,
                    audio_id=audio_id,
                    created_at=user_message.get("createdAt"),
                    prompt_mode=prompt_mode,
                    input_type="audio",
                    session_title=session.get("title", "New Chat"),
                    transcript_text=final_text,
                    stored_path=stored_path,
                )
                ingest_audio_research_asset(context)
            except Exception as e:
                print(
                    "research_asset_export_failed",
                    {
                        "session_id": sid,
                        "message_id": message_id,
                        "audio_id": audio_id,
                        "error_type": type(e).__name__,
                        "error": str(e),
                    },
                )

            return {
                "requestId": rid,
                "sessionId": sid,
                "sessionTitle": session.get("title", "New Chat"),
                "transcript": final_text,
                "assistantText": assistant_text,
                "debug": {
                    "upload_content_type": audio.content_type,
                    "webm_file": webm_path.name,
                    "wav_file": wav_path.name,
                    "public_wav_url": public_wav_url,
                    "deviceLabel": deviceLabel,
                    "asr": asr_debug,
                    "ark_model": ARK_MODEL,
                    "history_rounds": len(session.get("messages", [])) // 2,
                },
            }

        except RuntimeError as e:
            raise HTTPException(status_code=500, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"未处理异常：{str(e)}")
        finally:
            cleanup_temp_audio_files(webm_path, wav_path)

    @router.post("/chat/audio/stream")
    async def chat_audio_stream(
        audio: UploadFile = File(...),
        sessionId: str | None = Form(default=None),
        deviceLabel: str | None = Form(default=None),
        promptMode: str | None = Form(default=None),
        systemPromptOverride: str | None = Form(default=None),
        assistantMessageId: str | None = Form(default=None),
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        sid = sessionId or make_session_id()
        rid = str(uuid.uuid4())
        message_id = make_message_id()
        audio_id = make_audio_id()
        prompt_mode = promptMode
        if sessionId:
            existing = await get_session_detail(sessionId, user.get("id"))
            if not existing:
                raise HTTPException(status_code=404, detail="session not found")
            if existing.get("promptMode"):
                prompt_mode = existing.get("promptMode")
        prompt_mode, system_prompt = resolve_system_prompt(prompt_mode, systemPromptOverride)

        audio_paths = build_audio_paths(sid, rid, message_id)
        stored_filename = audio_paths["stored_filename"]
        stored_path = audio_paths["stored_path"]
        webm_path = audio_paths["webm_path"]
        wav_path = audio_paths["wav_path"]

        async def event_stream():
            assistant_parts: list[str] = []
            streamed_patient_text = ""
            try:
                require_sauc_env()
                require_ark_env()
                ensure_ffmpeg()

                data = await audio.read()
                persist_uploaded_audio(data, stored_path, webm_path)

                convert_webm_to_wav(webm_path, wav_path)

                public_wav_url, public_audio_url = build_public_audio_urls(
                    wav_path, stored_path
                )
                public_wav_url = append_token(
                    public_wav_url, extract_bearer_token(authorization)
                )

                final_text, asr_debug = await transcribe_wav_with_sauc(
                    wav_path,
                    language="zh-CN",
                )
                final_text = (final_text or "").strip()
                if not final_text:
                    final_text = "（未识别到清晰语音）"

                session_title = await resolve_session_title(sid, user.get("id"), final_text)

                yield sse_event(
                    {
                        "type": "start",
                        "sessionId": sid,
                        "sessionTitle": session_title,
                        "transcript": final_text,
                    }
                )

                messages = await build_chat_messages_service(
                    session_id=sid,
                    user_text=final_text,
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

                user_message = make_user_message(
                    final_text,
                    input_type="audio",
                    message_id=message_id,
                    audio_id=audio_id,
                    audio_url=public_audio_url,
                )

                session = await append_chat_turn(
                    sid,
                    user.get("id"),
                    user_message,
                    assistant_text,
                    assistant_meta=build_structured_reply_meta(structured_reply),
                    prompt_mode=prompt_mode,
                    system_prompt_snapshot=system_prompt,
                    assistant_message_id=assistantMessageId,
                )
                if not session:
                    raise HTTPException(status_code=404, detail="session not found")

                registry_item = build_audio_registry_item(
                    audio_id=audio_id,
                    session_id=sid,
                    message_id=message_id,
                    session_title=session.get("title", "New Chat"),
                    input_type="audio",
                    original_filename=audio.filename or "recording.webm",
                    stored_filename=stored_filename,
                    stored_path=stored_path,
                    public_url=public_audio_url,
                    content_type=audio.content_type or "audio/webm",
                    transcript=final_text,
                    assistant_reply=assistant_text,
                    user_id=user.get("id"),
                    prompt_mode=prompt_mode,
                    is_persisted=True,
                )
                await append_audio_registry_item(registry_item)
                if prompt_mode == "companion":
                    upsert_companion_audio_asset(registry_item)

                try:
                    context = ResearchAssetContext(
                        user_id=user.get("id"),
                        session_id=sid,
                        message_id=message_id,
                        audio_id=audio_id,
                        created_at=user_message.get("createdAt"),
                        prompt_mode=prompt_mode,
                        input_type="audio",
                        session_title=session.get("title", "New Chat"),
                        transcript_text=final_text,
                        stored_path=stored_path,
                    )
                    ingest_audio_research_asset(context)
                except Exception as e:
                    print(
                        "research_asset_export_failed",
                        {
                            "session_id": sid,
                            "message_id": message_id,
                            "audio_id": audio_id,
                            "error_type": type(e).__name__,
                            "error": str(e),
                        },
                    )

                yield sse_event({"type": "done"})
            except Exception as e:
                yield sse_event({"type": "error", "message": str(e)})
            finally:
                cleanup_temp_audio_files(webm_path, wav_path)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return router


