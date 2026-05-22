from fastapi import APIRouter, HTTPException, Header

from app.features.auth.service import get_user_from_authorization, is_admin, sanitize_user
from app.features.auth.storage import load_users
from app.core.storage import load_audio_registry
from app.features.sessions.service import list_all_sessions_meta, get_any_session_detail


def get_router(store_lock):
    router = APIRouter()

    def require_admin(authorization: str | None):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        if not is_admin(user):
            raise HTTPException(status_code=403, detail="admin required")
        return user

    @router.get("/admin/users")
    async def list_users(authorization: str | None = Header(default=None)):
        require_admin(authorization)
        data = load_users()
        items = [sanitize_user(u) for u in data.get("users", [])]
        return {"items": items}

    @router.get("/admin/sessions")
    async def list_sessions(
        user_id: str | None = None,
        authorization: str | None = Header(default=None),
    ):
        require_admin(authorization)
        async with store_lock:
            items = list_all_sessions_meta()
        if user_id:
            items = [item for item in items if item.get("userId") == user_id]
        return {"items": items}

    @router.get("/admin/sessions/{session_id}")
    async def get_session(session_id: str, authorization: str | None = Header(default=None)):
        require_admin(authorization)
        async with store_lock:
            session = get_any_session_detail(session_id)
        if not session:
            raise HTTPException(status_code=404, detail="session not found")
        return session

    @router.get("/admin/audio-registry")
    async def get_audio_registry(authorization: str | None = Header(default=None)):
        require_admin(authorization)
        async with store_lock:
            return load_audio_registry()

    return router

