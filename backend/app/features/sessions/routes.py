from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, File, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse

from app.core.config import (
    ARK_API_KEY,
    ARK_BASE_URL,
    ARK_MODEL,
    STORE_FILE,
    TMP_DIR,
    VOLC_ACCESS_TOKEN,
    VOLC_APP_ID,
)
from app.core.models import SessionSettingsRequest
from app.core.storage import load_store
from app.features.auth.service import get_user_from_authorization
from app.features.sessions.package_service import (
    export_companion_session_package,
    import_companion_session_package,
)
from app.features.sessions.service import (
    delete_session_data as delete_session_data_service,
    get_session_detail as get_session_detail_service,
    list_sessions_meta as list_sessions_meta_service,
    update_session_settings as update_session_settings_service,
)


def get_router(store_lock):
    router = APIRouter()

    def require_user(authorization: str | None):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        return user

    @router.get("/health")
    def health():
        data = load_store()
        return {
            "ok": True,
            "tmp_dir": str(TMP_DIR),
            "store_file": str(STORE_FILE),
            "session_count": len(data.get("sessions", {})),
            "has_auc_env": bool(VOLC_APP_ID and VOLC_ACCESS_TOKEN),
            "has_chat_model": bool(ARK_API_KEY and ARK_MODEL and ARK_BASE_URL),
        }

    @router.get("/sessions")
    async def get_sessions(authorization: str | None = Header(default=None)):
        user = require_user(authorization)
        async with store_lock:
            return {"items": list_sessions_meta_service(user.get("id"))}

    @router.get("/sessions/{session_id}")
    async def get_session(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        async with store_lock:
            session = get_session_detail_service(session_id, user.get("id"))
        if not session:
            raise HTTPException(status_code=404, detail="session not found")
        return session

    @router.delete("/sessions/{session_id}")
    async def delete_session(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        async with store_lock:
            ok = delete_session_data_service(session_id, user.get("id"))
        if not ok:
            raise HTTPException(status_code=404, detail="session not found")
        return {"ok": True}

    @router.patch("/sessions/{session_id}/settings")
    async def patch_session_settings(
        session_id: str,
        payload: SessionSettingsRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        async with store_lock:
            session = update_session_settings_service(
                session_id,
                user.get("id"),
                payload.model_dump(exclude_none=True),
            )
        if not session:
            raise HTTPException(status_code=404, detail="session not found")
        return {"ok": True}

    @router.get("/sessions/{session_id}/package.zip")
    async def export_session_package(
        session_id: str,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        try:
            async with store_lock:
                result = export_companion_session_package(session_id, user.get("id"))
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        zip_path = Path(result["zip_path"])
        return FileResponse(
            path=str(zip_path),
            media_type="application/zip",
            filename=result.get("zip_name") or zip_path.name,
        )

    @router.post("/sessions/import-package")
    async def import_session_package(
        package: UploadFile = File(...),
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        if Path(package.filename or "").suffix.lower() != ".zip":
            raise HTTPException(status_code=400, detail="package must be a zip file")
        tmp_path = TMP_DIR / f"companion_import_{uuid4().hex}.zip"
        try:
            tmp_path.write_bytes(await package.read())
            async with store_lock:
                result = import_companion_session_package(tmp_path, user.get("id"))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        finally:
            tmp_path.unlink(missing_ok=True)
        return {"ok": True, **result}

    return router
