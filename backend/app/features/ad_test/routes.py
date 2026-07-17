import asyncio
import csv
import io
import json
import os
import re
import shutil
import uuid
import zipfile
from datetime import datetime

from fastapi import APIRouter, File, Form, Header, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, StreamingResponse

from app.core.config import AD_TEST_PATIENTS_DIR, ASSESSMENT_BANKS_DIR, BASE_DIR, DATA_DIR
from app.core.models import (
    AdTestClickRequest,
    AdTestResultWebSocketStart,
    AdTestStageCompleteRequest,
    AdTestStageResultRequest,
    AudioStreamWebSocketStart,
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
    get_operator_start_prefill,
    get_start_prefill_defaults_for_role,
    get_stage3_snapshot,
    get_ad_test_report,
    get_any_ad_test_session_detail,
    list_ad_test_patients,
    list_ad_test_sessions_by_patient,
    list_all_ad_test_patients,
    list_all_ad_test_sessions,
    merge_ad_test_stage_result_fields,
    override_ad_test_stage_score,
    record_ad_test_chat_turn,
    record_ad_test_audio_metadata,
    record_ad_test_click,
    record_ad_test_stage_result,
    start_ad_test_session,
    store_ad_test_audio,
    set_ad_test_report_lock,
    update_moca_serial_sevens_runtime,
    update_ad_test_auto_score,
)
from app.features.ad_test.export_service import export_ad_test_session_audio_zip
from app.features.ad_test.prompts import get_stage_system_prompt
from app.features.audio.service import (
    build_ad_test_audio_paths,
    build_audio_registry_item,
    build_public_audio_urls,
    cleanup_temp_audio_files,
    convert_webm_to_wav,
    ensure_ffmpeg,
    persist_uploaded_audio,
    require_sauc_env,
    sauc_stream_realtime,
    sauc_submit_and_query_streaming,
    safe_storage_name,
)
from app.features.auth.service import (
    get_user_from_authorization,
    get_user_from_token,
    is_admin,
)
from app.features.chat.service import (
    build_chat_messages,
    iter_ark_stream,
    require_ark_env,
)
from app.features.chat.structured_reply import (
    build_structured_reply_meta,
    extract_streamed_patient_text,
    parse_structured_reply,
)
from app.features.research.asset_models import ResearchAssetContext
from app.features.research.asset_service import ingest_audio_research_asset


def get_router(store_lock):
    router = APIRouter()

    async def persist_stage_result(user: dict, payload: AdTestStageResultRequest):
        async with store_lock:
            return record_ad_test_stage_result(
                user.get("id"),
                payload.stage,
                payload.track,
                payload.result,
                session_id=payload.sessionId,
            )
    ad_test_exports_dir = DATA_DIR / "ad_test_exports"
    ad_test_exports_dir.mkdir(parents=True, exist_ok=True)

    def require_user(authorization: str | None):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        return user

    def get_ad_test_role(user: dict) -> str:
        return str(user.get("role") or "").strip().lower()

    def require_ad_test_operator(authorization: str | None):
        user = require_user(authorization)
        if get_ad_test_role(user) not in {"user", "clinician", "admin"}:
            raise HTTPException(status_code=403, detail="ad test access required")
        return user

    def is_self_assessment_user(user: dict) -> bool:
        return get_ad_test_role(user) == "user"

    def get_self_assessment_patient_id(user: dict) -> str:
        patient_id = str(user.get("id") or "").strip()
        if not patient_id:
            raise HTTPException(status_code=401, detail="invalid token")
        return patient_id

    def resolve_session_patient_id(user: dict, requested_patient_id: str) -> str:
        if is_self_assessment_user(user):
            return get_self_assessment_patient_id(user)
        patient_id = (requested_patient_id or "").strip()
        if not patient_id:
            raise HTTPException(status_code=400, detail="participant ID is required")
        return patient_id

    def require_patient_access(user: dict, patient_id: str) -> str:
        normalized_patient_id = (patient_id or "").strip()
        if is_self_assessment_user(user):
            own_patient_id = get_self_assessment_patient_id(user)
            if normalized_patient_id != own_patient_id:
                raise HTTPException(status_code=403, detail="self assessment access required")
        return normalized_patient_id

    def require_admin(authorization: str | None):
        user = require_user(authorization)
        if not is_admin(user):
            raise HTTPException(status_code=403, detail="admin required")
        return user

    def should_skip_ad_test_llm(stage: int, battery: str) -> bool:
        return battery == "moca-8.3-mandarin" and stage in {4, 5, 6, 7, 8}

    def parse_stage_complete_flag(system_text: str) -> bool | None:
        text = (system_text or "").strip()
        if not text:
            return None
        lowered = text.lower()
        match = re.search(r"stage_complete\s*[:=]\s*(true|false)", lowered)
        if match:
            return match.group(1) == "true"
        try:
            payload = json.loads(text)
        except Exception:
            return None
        if isinstance(payload, dict) and isinstance(payload.get("stage_complete"), bool):
            return bool(payload["stage_complete"])
        return None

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
        assistant_meta: dict | None,
        system_prompt: str,
    ) -> dict | None:
        async with store_lock:
            return record_ad_test_chat_turn(
                user_id,
                session_id,
                user_message,
                assistant_text,
                assistant_meta,
                system_prompt,
            )

    @router.post("/api/v1/ad-test/session/start")
    async def start_session(
        payload: StartAdTestSessionRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_ad_test_operator(authorization)
        try:
            async with store_lock:
                metadata = payload.model_dump(exclude={"userId"}, exclude_none=True)
                prefill_defaults = get_start_prefill_defaults_for_role(user.get("role"))
                if is_self_assessment_user(user):
                    for field, value in prefill_defaults.items():
                        metadata[field] = str(metadata.get(field) or "").strip() or value
                if metadata.get("testBattery") == "moca-8.3-mandarin":
                    if not str(metadata.get("orientationLocationName") or "").strip():
                        raise HTTPException(
                            status_code=400,
                            detail="开始 MoCA 8.3 前，请先填写定向题地点名称。",
                        )
                    if not str(metadata.get("orientationLocationCity") or "").strip():
                        raise HTTPException(
                            status_code=400,
                            detail="开始 MoCA 8.3 前，请先填写定向题所在城市。",
                        )
                    from datetime import datetime
                    from zoneinfo import ZoneInfo

                    now = datetime.now(ZoneInfo("Asia/Shanghai"))
                    weekday_map = {0: "一", 1: "二", 2: "三", 3: "四", 4: "五", 5: "六", 6: "日"}
                    metadata["orientationYear"] = now.year
                    metadata["orientationMonth"] = now.month
                    metadata["orientationDate"] = now.day
                    metadata["orientationWeekday"] = weekday_map[now.weekday()]
                session = start_ad_test_session(
                    user.get("id"),
                    resolve_session_patient_id(user, payload.userId),
                    metadata=metadata,
                    prefill_defaults=prefill_defaults,
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        return {
            "ok": True,
            "sessionId": session["id"],
            "title": session.get("title", "AD 筛查"),
            "patientId": session.get("patientId"),
        }

    @router.get("/api/v1/ad-test/operator-start-prefill")
    async def get_operator_start_prefill_route(
        authorization: str | None = Header(default=None),
    ):
        user = require_ad_test_operator(authorization)
        async with store_lock:
            prefill = get_operator_start_prefill(
                str(user.get("id") or ""),
                get_start_prefill_defaults_for_role(user.get("role")),
            )
        return {"ok": True, "prefill": prefill}

    @router.get("/api/v1/ad-test/session/{session_id}")
    async def get_session(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        user = require_ad_test_operator(authorization)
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
        user = require_ad_test_operator(authorization)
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
        user = require_ad_test_operator(authorization)
        patient_id = require_patient_access(user, patient_id)
        try:
            async with store_lock:
                items = list_ad_test_sessions_by_patient(user.get("id"), patient_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        return {"ok": True, "patientId": patient_id, "items": items}

    @router.get("/api/v1/ad-test/patients")
    async def list_patients(authorization: str | None = Header(default=None)):
        user = require_ad_test_operator(authorization)
        async with store_lock:
            items = list_ad_test_patients(user.get("id"))
        return {"ok": True, "items": items}

    @router.get("/api/v1/ad-test/banks/{battery}/assets/{asset_path:path}")
    @router.head("/api/v1/ad-test/banks/{battery}/assets/{asset_path:path}")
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
        user = require_ad_test_operator(authorization)
        patient_id = require_patient_access(user, patient_id)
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

    @router.post("/admin/ad-test/sessions/{session_id}/stages/{stage}/score-override")
    async def admin_override_stage_score(
        session_id: str,
        stage: int,
        payload: dict,
        authorization: str | None = Header(default=None),
    ):
        user = require_admin(authorization)
        try:
            async with store_lock:
                session = override_ad_test_stage_score(
                    session_id,
                    stage,
                    payload.get("overrideScore", payload.get("score")),
                    payload.get("reason") or "",
                    user.get("id"),
                    user.get("username"),
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not session:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **session}

    @router.post("/admin/ad-test/sessions/{session_id}/report-lock")
    async def admin_set_report_lock(
        session_id: str,
        payload: dict,
        authorization: str | None = Header(default=None),
    ):
        user = require_admin(authorization)
        try:
            async with store_lock:
                session = set_ad_test_report_lock(
                    session_id,
                    payload.get("locked", True),
                    payload.get("reason") or "",
                    user.get("id"),
                    user.get("username"),
                )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not session:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {"ok": True, **session}

    @router.get("/admin/ad-test/sessions/{session_id}/audio-export.zip")
    async def admin_export_session_audio(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        async with store_lock:
            session = get_any_ad_test_session_detail(session_id)
        if not session:
            raise HTTPException(status_code=404, detail="ad test session not found")
        try:
            result = export_ad_test_session_audio_zip(session)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"audio export failed: {exc}")
        return FileResponse(
            result["zip_path"],
            media_type="application/zip",
            filename=result["zip_name"],
        )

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
        user = require_ad_test_operator(authorization)
        try:
            session = await persist_stage_result(user, payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not session:
            raise HTTPException(status_code=404, detail="ad test session not found")
        return {
            "ok": True,
            "sessionId": session.get("id"),
            "stage": payload.stage,
        }

    @router.websocket("/api/v1/ad-test/result/ws")
    async def record_stage_result_ws(websocket: WebSocket):
        await websocket.accept()

        try:
            try:
                message = await asyncio.wait_for(websocket.receive_json(), timeout=10)
                start = AdTestResultWebSocketStart.model_validate(message)
            except Exception:
                await websocket.send_json(
                    {"type": "error", "message": "invalid WebSocket start message"}
                )
                await websocket.close(code=4000, reason="invalid start message")
                return

            user = get_user_from_token(start.token)
            if not user or get_ad_test_role(user) not in {"user", "clinician", "admin"}:
                await websocket.send_json({"type": "error", "message": "invalid token"})
                await websocket.close(code=4001, reason="unauthorized")
                return

            await websocket.send_json({"type": "ready"})

            while True:
                message = await websocket.receive_json()
                message_type = message.get("type")
                if message_type == "ping":
                    await websocket.send_json({"type": "pong"})
                    continue

                request_id = str(message.get("requestId") or "")
                if message_type != "save" or not request_id:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "requestId": request_id,
                            "message": "invalid save message",
                        }
                    )
                    continue

                try:
                    payload = AdTestStageResultRequest.model_validate(message.get("payload"))
                    session = await persist_stage_result(user, payload)
                except ValueError as exc:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "requestId": request_id,
                            "message": str(exc),
                        }
                    )
                    continue
                except Exception:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "requestId": request_id,
                            "message": "failed to save ad test result",
                        }
                    )
                    continue

                if not session:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "requestId": request_id,
                            "message": "ad test session not found",
                        }
                    )
                    continue

                await websocket.send_json(
                    {
                        "type": "saved",
                        "requestId": request_id,
                        "sessionId": session.get("id"),
                        "stage": payload.stage,
                    }
                )
        except WebSocketDisconnect:
            return

    @router.post("/api/v1/ad-test/click")
    async def report_click(
        payload: AdTestClickRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_ad_test_operator(authorization)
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
        user = require_ad_test_operator(authorization)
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
        user = require_ad_test_operator(authorization)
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
        user = require_ad_test_operator(authorization)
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
        interactionMode: str | None = Form(default=None),
        systemPromptOverride: str | None = Form(default=None),
        authorization: str | None = Header(default=None),
        transcriptText: str | None = Form(default=None),
        transcriptSource: str | None = Form(default=None),
        submissionMeta: str | None = Form(default=None),
        segmentMeta: str | None = Form(default=None),
    ):
        user = require_ad_test_operator(authorization)
        if stage not in range(1, 12):
            raise HTTPException(status_code=400, detail="stage must be between 1 and 11")

        async with store_lock:
            active_session = get_active_ad_test_session(user.get("id"))
        if not active_session:
            raise HTTPException(status_code=404, detail="active ad test session not found")

        session_id = active_session["id"]
        ad_test_payload = active_session.get("adTest") or {}
        ad_test_metadata = ad_test_payload.get("metadata") or {}
        battery = (ad_test_metadata.get("testBattery") or "").strip() or "ad-voice-7-baseline"
        patient_id = (
            ad_test_payload.get("patientId")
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
        serial_mode = (
            battery == "moca-8.3-mandarin"
            and stage == 6
            and (interactionMode or "").strip() == "serial_sevens"
        )

        async def event_stream():
            assistant_parts: list[str] = []
            streamed_patient_text = ""
            try:
                require_sauc_env()
                skip_llm = should_skip_ad_test_llm(stage, battery)
                if not skip_llm:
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

                stream_transcript = (transcriptText or "").strip()
                if isinstance(transcriptSource, str) and transcriptSource.strip() == "sauc_realtime":
                    transcript = stream_transcript
                    transcript_source = "sauc_realtime"
                else:
                    transcript, _asr_debug = await sauc_submit_and_query_streaming(
                        wav_path,
                        language="zh-CN",
                    )
                    transcript_source = "sauc_upload"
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

                system_prompt = get_stage_system_prompt(
                    stage,
                    battery=battery,
                    metadata=ad_test_metadata,
                    system_prompt_override=systemPromptOverride,
                )
                if skip_llm:
                    structured_reply = parse_structured_reply("")
                    assistant_text = ""
                    stage_complete = None
                else:
                    messages = await build_chat_messages(
                        session_id=session_id,
                        user_text=transcript,
                        history_provider=lambda sid: get_model_history(sid, user.get("id"), stage),
                        system_prompt=system_prompt,
                    )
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
                            yield sse_event({"type": "delta", "content": streamed_delta})

                    raw_assistant_text = "".join(assistant_parts).strip()
                    structured_reply = parse_structured_reply(raw_assistant_text)
                    assistant_text = structured_reply.patient_text
                    stage_complete = parse_stage_complete_flag(structured_reply.system_text)
                    if assistant_text and assistant_text != streamed_patient_text:
                        if assistant_text.startswith(streamed_patient_text):
                            streamed_delta = assistant_text[len(streamed_patient_text) :]
                        else:
                            streamed_delta = assistant_text
                        if streamed_delta:
                            yield sse_event({"type": "delta", "content": streamed_delta})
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
                    build_structured_reply_meta(structured_reply),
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
                    "transcriptSource": transcript_source,
                    "assistantReply": assistant_text,
                    "quality": {
                        "sizeBytes": stored_size,
                        "flags": quality_flags,
                        "status": "needs_review" if quality_flags else "ok",
                    },
                    "createdAt": registry_item["createdAt"],
                }
                if submissionMeta:
                    try:
                        parsed_submission_meta = json.loads(submissionMeta)
                        if isinstance(parsed_submission_meta, dict):
                            ad_test_audio_item["submissionMeta"] = parsed_submission_meta
                    except (json.JSONDecodeError, TypeError):
                        pass
                if stream_transcript:
                    ad_test_audio_item["streamTranscript"] = stream_transcript
                if serial_mode:
                    ad_test_audio_item["serialSevensMeta"] = {
                        "hasStreamText": bool(stream_transcript),
                        "sessionId": session_id,
                        "messageId": message_id,
                        "stage": stage,
                    }
                    if segmentMeta:
                        try:
                            parsed_segments = json.loads(segmentMeta)
                            ad_test_audio_item["segmentMeta"] = parsed_segments
                        except (json.JSONDecodeError, TypeError):
                            ad_test_audio_item["segmentMeta"] = []
                serial_state = None
                prompt_audio_item = None
                async with store_lock:
                    record_ad_test_audio_metadata(
                        user.get("id"),
                        stage,
                        ad_test_audio_item,
                    )
                    if serial_mode:
                        serial_state = update_moca_serial_sevens_runtime(
                            user.get("id"),
                            transcript,
                        )
                        action = str((serial_state or {}).get("action") or "").strip()
                        if action == "replay_guidance":
                            prompt_asset_name = "06-4-serial-sevens.mp3"
                            source_asset = (
                                ASSESSMENT_BANKS_DIR
                                / "moca-8.3-mandarin"
                                / "assets"
                                / "tts-audio"
                                / prompt_asset_name
                            )
                            if source_asset.exists():
                                prompt_filename = (
                                    f"stage{stage}_prompt_{action}_{uuid.uuid4().hex}.mp3"
                                )
                                prompt_path = stored_path.parent / prompt_filename
                                shutil.copyfile(source_asset, prompt_path)
                                prompt_public_url = (
                                    f"/ad-screening-audio/"
                                    f"{prompt_path.relative_to(AD_TEST_PATIENTS_DIR).as_posix()}"
                                )
                                prompt_audio_item = {
                                    "id": f"prompt_audio_{uuid.uuid4().hex}",
                                    "messageId": message_id,
                                    "stage": stage,
                                    "originalFilename": prompt_asset_name,
                                    "storedFilename": prompt_filename,
                                    "storedPath": prompt_path.relative_to(BASE_DIR).as_posix(),
                                    "publicUrl": prompt_public_url,
                                    "contentType": "audio/mpeg",
                                    "sizeBytes": prompt_path.stat().st_size,
                                    "transcript": "",
                                    "assistantReply": "",
                                    "quality": {
                                        "sizeBytes": prompt_path.stat().st_size,
                                        "flags": [],
                                        "status": "ok",
                                    },
                                    "createdAt": registry_item["createdAt"],
                                    "promptAction": action,
                                }
                                record_ad_test_audio_metadata(
                                    user.get("id"),
                                    stage,
                                    prompt_audio_item,
                                )
                    update_ad_test_auto_score(user.get("id"), stage)
                    if (structured_reply.report_text or "").strip():
                        merge_ad_test_stage_result_fields(
                            user.get("id"),
                            stage,
                            {
                                "llmReport": structured_reply.report_text.strip(),
                                "llmSystem": (structured_reply.system_text or "").strip(),
                                "llmPatient": (structured_reply.patient_text or "").strip(),
                                "llmStageComplete": (
                                    bool(stage_complete) if stage_complete is not None else None
                                ),
                            },
                        )

                try:
                    if prompt_audio_item:
                        await append_audio_registry_item(
                            {
                                "audioId": prompt_audio_item["id"],
                                "sessionId": session_id,
                                "messageId": message_id,
                                "sessionTitle": session.get("title", "AD 筛查"),
                                "inputType": "ad_test_prompt_audio",
                                "originalFilename": prompt_audio_item["originalFilename"],
                                "storedFilename": prompt_audio_item["storedFilename"],
                                "storedPath": prompt_audio_item["storedPath"],
                                "publicUrl": prompt_audio_item["publicUrl"],
                                "contentType": "audio/mpeg",
                                "sizeBytes": prompt_audio_item["sizeBytes"],
                                "transcript": "",
                                "assistantReply": "",
                                "createdAt": prompt_audio_item["createdAt"],
                                "isOrphaned": False,
                                "userId": user.get("id"),
                                "promptMode": "screening",
                                "isPersisted": True,
                            }
                        )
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

                serial_payload = None
                if serial_mode:
                    if isinstance(serial_state, dict):
                        serial_payload = {
                            **serial_state,
                            "mode": "serial_sevens",
                            "transcript": transcript,
                        }
                    else:
                        serial_payload = {
                            "mode": "serial_sevens",
                            "action": "continue_listening",
                            "heardNumbers": [],
                            "acceptedNumbers": [],
                            "validCount": 0,
                            "repeatUsed": False,
                            "isComplete": False,
                            "classification": "noise",
                            "shouldAdvanceStage": False,
                            "transcript": transcript,
                        }

                yield sse_event(
                    {
                        "type": "done",
                        "stage": stage,
                        "stageComplete": (
                            bool(serial_payload.get("shouldAdvanceStage"))
                            if serial_mode and isinstance(serial_payload, dict)
                            else (
                                bool(stage_complete)
                                if stage_complete is not None
                                else False
                            )
                        ),
                        "suppressAssistantPlaceholder": bool(serial_mode),
                        "serialSevens": serial_payload,
                    }
                )
            except Exception as exc:
                yield sse_event({"type": "error", "message": str(exc)})
            finally:
                cleanup_temp_audio_files(webm_path, wav_path)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @router.websocket("/api/v1/ad-test/audio/stream-ws")
    async def stream_audio_ws(
        websocket: WebSocket,
        stage: int = 6,
    ):
        """实时流式 ASR WebSocket: 前端发送 PCM 二进制帧, 返回识别文本 JSON。"""
        await websocket.accept()

        try:
            message = await asyncio.wait_for(websocket.receive_json(), timeout=10)
            start = AudioStreamWebSocketStart.model_validate(message)
        except WebSocketDisconnect:
            return
        except Exception:
            await websocket.send_json(
                {"type": "error", "message": "invalid WebSocket start message"}
            )
            await websocket.close(code=4000, reason="invalid start message")
            return

        user = get_user_from_token(start.token)
        if not user:
            await websocket.send_json({"type": "error", "message": "invalid token"})
            await websocket.close(code=4001, reason="unauthorized")
            return

        # 创建接收 PCM 的 async generator
        pcm_queue: asyncio.Queue = asyncio.Queue()
        recv_done = asyncio.Event()
        received_chunk_count = 0

        async def pcm_chunks_from_ws():
            while True:
                item = await pcm_queue.get()
                if item is None:
                    break
                yield item

        async def recv_loop():
            nonlocal received_chunk_count
            try:
                while True:
                    data = await websocket.receive()
                    if "text" in data:
                        msg = json.loads(data["text"])
                        if msg.get("type") == "done":
                            break
                    elif "bytes" in data:
                        received_chunk_count += 1
                        await pcm_queue.put(data["bytes"])
                        if received_chunk_count % 5 == 0:
                            await websocket.send_json({
                                "type": "debug",
                                "chunkCount": received_chunk_count,
                            })
            except WebSocketDisconnect:
                pass
            finally:
                await pcm_queue.put(None)
                recv_done.set()

        recv_task = asyncio.create_task(recv_loop())

        try:
            async for result in sauc_stream_realtime(
                pcm_chunks_from_ws(), language="zh-CN"
            ):
                await websocket.send_json({
                    "type": "transcript",
                    "text": result["text"],
                    "isFinal": result["is_final"],
                })
        except Exception as exc:
            import traceback, sys
            print(f"[stream-ws] SAUC stream failed: {exc}", file=sys.stderr)
            traceback.print_exc(file=sys.stderr)
            err_msg = str(exc)[:500]
            await websocket.send_json({
                "type": "error",
                "message": f"SAUC: {err_msg}",
            })
            # 给浏览器一点时间接收 error 消息，再关 WS
            await asyncio.sleep(0.2)
        finally:
            recv_task.cancel()
            try:
                await websocket.close()
            except Exception:
                pass

    return router
