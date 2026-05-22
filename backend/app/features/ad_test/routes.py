import csv
import io
import os
import re
import uuid
import zipfile
from datetime import datetime

from fastapi import APIRouter, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse

from app.core.config import AD_TEST_PATIENTS_DIR, ASSESSMENT_BANKS_DIR, DATA_DIR
from app.core.models import (
    AdTestClickRequest,
    AdTestStageCompleteRequest,
    AdTestStageResultRequest,
    StartAdTestSessionRequest,
)
from app.core.storage import load_audio_registry, save_audio_registry
from app.core.utils import (
    make_audio_id,
    make_message_id,
    make_user_message,
    sse_event,
)
from app.features.ad_test.service import (
    delete_any_ad_test_patient,
    delete_any_ad_test_session,
    complete_ad_test_stage,
    get_active_ad_test_session,
    get_any_ad_test_report,
    get_ad_test_model_history,
    get_ad_test_patient_detail,
    get_ad_test_session_detail,
    get_stage3_snapshot,
    get_ad_test_report,
    get_any_ad_test_session_detail,
    list_ad_test_patients,
    list_ad_test_sessions_by_patient,
    list_all_ad_test_patients,
    list_all_ad_test_sessions,
    record_ad_test_chat_turn,
    record_ad_test_audio_metadata,
    record_ad_test_click,
    record_ad_test_stage_result,
    start_ad_test_session,
    store_ad_test_audio,
    update_ad_test_auto_score,
)
from app.features.ad_test.prompts import get_stage_system_prompt
from app.features.audio.service import (
    auc_submit_and_query,
    build_ad_test_audio_paths,
    build_audio_registry_item,
    build_public_audio_urls,
    cleanup_temp_audio_files,
    convert_webm_to_wav,
    ensure_ffmpeg,
    persist_uploaded_audio,
    require_auc_env,
    safe_storage_name,
)
from app.features.auth.service import get_user_from_authorization, is_admin
from app.features.chat.service import (
    build_chat_messages,
    iter_ark_stream,
    require_ark_env,
)
from app.features.research.asset_models import ResearchAssetContext
from app.features.research.asset_service import ingest_audio_research_asset


def get_router(store_lock):
    router = APIRouter()
    ad_test_exports_dir = DATA_DIR / "ad_test_exports"
    ad_test_exports_dir.mkdir(parents=True, exist_ok=True)

    def require_user(authorization: str | None):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        return user

    def require_admin(authorization: str | None):
        user = require_user(authorization)
        if not is_admin(user):
            raise HTTPException(status_code=403, detail="admin required")
        return user

    def build_all_ad_audio_export_zip() -> tuple[str, str]:
        timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        archive_name = f"ad-audio-export-{timestamp}.zip"
        archive_path = ad_test_exports_dir / archive_name
        audio_exts = {".wav", ".mp3", ".m4a", ".aac", ".ogg", ".webm", ".flac"}
        stage_pattern = re.compile(r"stage(\d+)", re.IGNORECASE)
        rows: list[dict[str, str]] = []
        files: list[tuple[str, str]] = []

        for audio_path in AD_TEST_PATIENTS_DIR.rglob("*"):
            if not audio_path.is_file():
                continue
            if audio_path.suffix.lower() not in audio_exts:
                continue
            try:
                rel = audio_path.relative_to(AD_TEST_PATIENTS_DIR)
            except ValueError:
                continue
            rel_posix = rel.as_posix()
            parts = rel.parts
            patient_id = parts[0] if len(parts) >= 1 else ""
            session_id = parts[1] if len(parts) >= 2 else ""
            stage_match = stage_pattern.search(audio_path.name)
            stage = stage_match.group(1) if stage_match else ""
            rows.append(
                {
                    "patient_id": patient_id,
                    "session_id": session_id,
                    "stage": stage,
                    "filename": audio_path.name,
                    "relative_path": rel_posix,
                }
            )
            files.append((str(audio_path), f"audio/{rel_posix}"))

        manifest_buffer = io.StringIO()
        writer = csv.DictWriter(
            manifest_buffer,
            fieldnames=["patient_id", "session_id", "stage", "filename", "relative_path"],
        )
        writer.writeheader()
        writer.writerows(rows)

        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.csv", manifest_buffer.getvalue())
            for src, arcname in files:
                zf.write(src, arcname)

        return str(archive_path), archive_name

    def build_patient_export_zip(patient_id: str) -> tuple[str, str] | None:
        patient_id = (patient_id or "").strip()
        if not patient_id:
            return None
        safe_patient_id = safe_storage_name(patient_id)
        patient_dir = AD_TEST_PATIENTS_DIR / safe_patient_id
        patient_json = AD_TEST_PATIENTS_DIR / f"{safe_patient_id}.json"
        if not patient_dir.exists() and not patient_json.exists():
            return None

        timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        archive_name = f"ad-patient-{patient_id}-{timestamp}.zip"
        archive_path = ad_test_exports_dir / archive_name

        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            if patient_json.exists():
                zf.write(patient_json, patient_json.name)
            if patient_dir.exists():
                for path in patient_dir.rglob("*"):
                    if not path.is_file():
                        continue
                    zf.write(path, path.relative_to(AD_TEST_PATIENTS_DIR).as_posix())
        return str(archive_path), archive_name

    async def append_audio_registry_item(item: dict):
        async with store_lock:
            data = load_audio_registry()
            items = data.setdefault("items", [])
            items.append(item)
            save_audio_registry(data)

    async def get_model_history(
        session_id: str,
        user_id: str,
        stage: int | None = None,
    ) -> list[dict[str, str]]:
        async with store_lock:
            return get_ad_test_model_history(user_id, session_id, stage=stage)

    async def append_ad_test_chat_turn(
        session_id: str,
        user_id: str,
        user_message: dict,
        assistant_text: str,
        system_prompt: str,
    ) -> dict | None:
        async with store_lock:
            return record_ad_test_chat_turn(
                user_id, session_id, user_message, assistant_text, system_prompt
            )

    @router.post("/api/v1/ad-test/session/start")
    async def start_session(
        payload: StartAdTestSessionRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        try:
            async with store_lock:
                metadata = payload.dict(exclude={"userId"}, exclude_none=True)
                session = start_ad_test_session(
                    user.get("id"),
                    payload.userId,
                    metadata=metadata,
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        return {
            "ok": True,
            "sessionId": session["id"],
            "title": session.get("title", "AD 筛查"),
            "patientId": session.get("patientId"),
        }

    @router.get("/api/v1/ad-test/session/{session_id}")
    async def get_session(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        async with store_lock:
            session = get_ad_test_session_detail(user.get("id"), session_id)
        if not session:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **session}

    @router.get("/api/v1/ad-test/session/{session_id}/report")
    async def get_session_report(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        async with store_lock:
            report = get_ad_test_report(user.get("id"), session_id)
        if not report:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **report}

    @router.get("/api/v1/ad-test/patient/{patient_id}/sessions")
    async def list_patient_sessions(
        patient_id: str,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        try:
            async with store_lock:
                items = list_ad_test_sessions_by_patient(user.get("id"), patient_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        return {"ok": True, "patientId": patient_id, "items": items}

    @router.get("/api/v1/ad-test/patients")
    async def list_patients(authorization: str | None = Header(default=None)):
        user = require_user(authorization)
        async with store_lock:
            items = list_ad_test_patients(user.get("id"))
        return {"ok": True, "items": items}

    @router.get("/api/v1/ad-test/banks/{battery}/assets/{asset_path:path}")
    async def get_assessment_bank_asset(battery: str, asset_path: str):
        battery_dir = (ASSESSMENT_BANKS_DIR / battery).resolve()
        assets_dir = (battery_dir / "assets").resolve()
        target_path = (assets_dir / asset_path).resolve()
        assets_dir_key = os.path.normcase(str(assets_dir))
        target_path_key = os.path.normcase(str(target_path))

        if not battery_dir.exists() or not target_path_key.startswith(assets_dir_key):
            raise HTTPException(status_code=404, detail="asset not found")
        if not target_path.is_file():
            raise HTTPException(status_code=404, detail="asset not found")
        return FileResponse(target_path)

    @router.get("/api/v1/ad-test/patient/{patient_id}")
    async def get_patient_detail(
        patient_id: str,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        async with store_lock:
            patient = get_ad_test_patient_detail(user.get("id"), patient_id)
        if not patient:
            raise HTTPException(status_code=404, detail="ad test patient not found")
        return {"ok": True, **patient}

    @router.get("/admin/ad-test/patients")
    async def admin_list_patients(
        operator_user_id: str | None = None,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        async with store_lock:
            items = list_all_ad_test_patients(operator_user_id)
        return {"ok": True, "items": items}

    @router.get("/admin/ad-test/sessions")
    async def admin_list_sessions(
        operator_user_id: str | None = None,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        async with store_lock:
            items = list_all_ad_test_sessions(operator_user_id)
        return {"ok": True, "items": items}

    @router.get("/admin/ad-test/sessions/{session_id}")
    async def admin_get_session(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        async with store_lock:
            session = get_any_ad_test_session_detail(session_id)
        if not session:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **session}

    @router.get("/admin/ad-test/sessions/{session_id}/report")
    async def admin_get_session_report(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        async with store_lock:
            report = get_any_ad_test_report(session_id)
        if not report:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **report}

    @router.get("/admin/ad-test/audio-export.zip")
    async def admin_export_all_audio(authorization: str | None = Header(default=None)):
        require_admin(authorization)
        archive_path, archive_name = build_all_ad_audio_export_zip()
        return FileResponse(
            archive_path,
            media_type="application/zip",
            filename=archive_name,
        )

    @router.delete("/admin/ad-test/sessions/{session_id}")
    async def admin_delete_session(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        async with store_lock:
            ok = delete_any_ad_test_session(session_id)
        if not ok:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True}

    @router.get("/admin/ad-test/patients/{patient_id}/export.zip")
    async def admin_export_patient(
        patient_id: str,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        built = build_patient_export_zip(patient_id)
        if not built:
            raise HTTPException(status_code=404, detail="ad test patient not found")
        archive_path, archive_name = built
        return FileResponse(
            archive_path,
            media_type="application/zip",
            filename=archive_name,
        )

    @router.delete("/admin/ad-test/patients/{patient_id}")
    async def admin_delete_patient(
        patient_id: str,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        async with store_lock:
            ok = delete_any_ad_test_patient(patient_id)
        if not ok:
            raise HTTPException(status_code=404, detail="ad test patient not found")
        return {"ok": True}

    @router.post("/api/v1/ad-test/result")
    async def record_stage_result(
        payload: AdTestStageResultRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        try:
            async with store_lock:
                session = record_ad_test_stage_result(
                    user.get("id"),
                    payload.stage,
                    payload.track,
                    payload.result,
                    session_id=payload.sessionId,
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not session:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **session}

    @router.post("/api/v1/ad-test/click")
    async def report_click(
        payload: AdTestClickRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        try:
            async with store_lock:
                session = record_ad_test_click(
                    user.get("id"),
                    payload.clicked,
                    payload.stage,
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        if not session:
            raise HTTPException(status_code=404, detail="active ad test session not found")

        return {"ok": True, "sessionId": session["id"]}

    @router.get("/api/v1/ad-test/stage3/snapshot")
    async def fetch_stage3_snapshot(
        session_id: str | None = None,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        async with store_lock:
            payload = get_stage3_snapshot(user.get("id"), session_id)
        if not payload:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **payload}

    @router.post("/api/v1/ad-test/stage/complete")
    async def complete_stage(
        payload: AdTestStageCompleteRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        try:
            async with store_lock:
                session = complete_ad_test_stage(
                    user.get("id"),
                    payload.stage,
                    session_id=payload.sessionId,
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not session:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **session}

    @router.post("/api/v1/ad-test/audio")
    async def upload_audio(
        audio: UploadFile = File(...),
        stage: int = Form(...),
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        audio_bytes = await audio.read()

        try:
            async with store_lock:
                stored_audio = store_ad_test_audio(
                    user.get("id"),
                    stage,
                    audio.filename,
                    audio.content_type,
                    audio_bytes,
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        if not stored_audio:
            raise HTTPException(status_code=404, detail="active ad test session not found")

        return {"ok": True, **stored_audio}

    @router.post("/api/v1/ad-test/audio/stream")
    async def upload_audio_stream(
        audio: UploadFile = File(...),
        stage: int = Form(...),
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        if stage not in range(1, 12):
            raise HTTPException(status_code=400, detail="stage must be between 1 and 11")

        async with store_lock:
            active_session = get_active_ad_test_session(user.get("id"))
        if not active_session:
            raise HTTPException(status_code=404, detail="active ad test session not found")

        session_id = active_session["id"]
        patient_id = (
            (active_session.get("adTest") or {}).get("patientId")
            or active_session.get("patientId")
            or "unknown"
        )
        request_id = str(uuid.uuid4())
        message_id = make_message_id()
        audio_id = make_audio_id()
        audio_paths = build_ad_test_audio_paths(
            patient_id,
            session_id,
            request_id,
            message_id,
            stage,
        )
        stored_filename = audio_paths["stored_filename"]
        stored_path = audio_paths["stored_path"]
        webm_path = audio_paths["webm_path"]
        wav_path = audio_paths["wav_path"]

        async def event_stream():
            assistant_parts: list[str] = []
            try:
                require_auc_env()
                require_ark_env()
                ensure_ffmpeg()

                data = await audio.read()
                if not data:
                    raise RuntimeError("audio file is empty")

                persist_uploaded_audio(data, stored_path, webm_path)
                convert_webm_to_wav(webm_path, wav_path)
                _public_wav_url, public_audio_url = build_public_audio_urls(
                    wav_path,
                    stored_path,
                )

                transcript, _asr_debug = await auc_submit_and_query(wav_path)
                transcript = (transcript or "").strip() or "（未识别到清晰语音）"

                yield sse_event(
                    {
                        "type": "start",
                        "sessionId": session_id,
                        "sessionTitle": active_session.get("title", "AD 筛查"),
                        "transcript": transcript,
                        "stage": stage,
                    }
                )

                system_prompt = get_stage_system_prompt(stage)
                messages = await build_chat_messages(
                    session_id=session_id,
                    user_text=transcript,
                    history_provider=lambda sid: get_model_history(sid, user.get("id"), stage),
                    system_prompt=system_prompt,
                )
                async for delta in iter_ark_stream(messages):
                    assistant_parts.append(delta)
                    yield sse_event({"type": "delta", "content": delta})

                assistant_text = "".join(assistant_parts).strip()
                user_message = make_user_message(
                    transcript,
                    input_type="ad_test_audio",
                    message_id=message_id,
                    audio_id=audio_id,
                    audio_url=public_audio_url,
                )

                session = await append_ad_test_chat_turn(
                    session_id,
                    user.get("id"),
                    user_message,
                    assistant_text,
                    system_prompt,
                )
                if not session:
                    raise RuntimeError("active ad test session not found")

                registry_item = build_audio_registry_item(
                    audio_id=audio_id,
                    session_id=session_id,
                    message_id=message_id,
                    session_title=session.get("title", "AD 筛查"),
                    input_type="ad_test_audio",
                    original_filename=audio.filename or "recording.webm",
                    stored_filename=stored_filename,
                    stored_path=stored_path,
                    public_url=public_audio_url,
                    content_type=audio.content_type or "audio/webm",
                    transcript=transcript,
                    assistant_reply=assistant_text,
                    user_id=user.get("id"),
                    prompt_mode="screening",
                    is_persisted=True,
                )
                await append_audio_registry_item(registry_item)

                stored_size = stored_path.stat().st_size if stored_path.exists() else 0
                quality_flags = []
                if stored_size < 1024:
                    quality_flags.append("very_small_audio_file")
                if transcript == "（未识别到清晰语音）":
                    quality_flags.append("asr_no_clear_speech")
                ad_test_audio_item = {
                    "id": audio_id,
                    "messageId": message_id,
                    "stage": stage,
                    "originalFilename": audio.filename or "recording.webm",
                    "storedFilename": stored_filename,
                    "storedPath": registry_item["storedPath"],
                    "publicUrl": public_audio_url,
                    "contentType": audio.content_type or "audio/webm",
                    "sizeBytes": stored_size,
                    "transcript": transcript,
                    "assistantReply": assistant_text,
                    "quality": {
                        "sizeBytes": stored_size,
                        "flags": quality_flags,
                        "status": "needs_review" if quality_flags else "ok",
                    },
                    "createdAt": registry_item["createdAt"],
                }
                async with store_lock:
                    record_ad_test_audio_metadata(
                        user.get("id"),
                        stage,
                        ad_test_audio_item,
                    )
                    update_ad_test_auto_score(user.get("id"), stage)

                try:
                    ingest_audio_research_asset(
                        ResearchAssetContext(
                            user_id=user.get("id"),
                            session_id=session_id,
                            message_id=message_id,
                            audio_id=audio_id,
                            created_at=user_message.get("createdAt"),
                            prompt_mode="screening",
                            input_type="ad_test_audio",
                            session_title=session.get("title", "AD 筛查"),
                            transcript_text=transcript,
                            stored_path=stored_path,
                        )
                    )
                except Exception as exc:
                    print(
                        "ad_test_research_asset_export_failed",
                        {
                            "session_id": session_id,
                            "message_id": message_id,
                            "audio_id": audio_id,
                            "error_type": type(exc).__name__,
                            "error": str(exc),
                        },
                    )

                yield sse_event({"type": "done", "stage": stage})
            except Exception as exc:
                yield sse_event({"type": "error", "message": str(exc)})
            finally:
                cleanup_temp_audio_files(webm_path, wav_path)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return router
