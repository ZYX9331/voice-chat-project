from fastapi import APIRouter, Header, HTTPException

from app.features.auth.service import (
    authenticate_user,
    get_user_from_authorization,
    issue_token,
    register_user,
    sanitize_user,
)
from app.core.models import LoginRequest, RegisterRequest


def get_router():
    router = APIRouter()

    @router.post("/auth/login")
    def login(payload: LoginRequest):
        username = (payload.username or "").strip()
        password = payload.password or ""
        if not username or not password:
            raise HTTPException(status_code=400, detail="username and password required")

        user = authenticate_user(username, password)
        if not user:
            raise HTTPException(status_code=401, detail="invalid credentials")

        token = issue_token(user.get("id"))
        return {"token": token, "user": sanitize_user(user)}

    @router.post("/auth/register")
    def register(payload: RegisterRequest):
        username = (payload.username or "").strip()
        password = payload.password or ""
        try:
            user = register_user(username, password)
        except ValueError as e:
            msg = str(e)
            status = 409 if "exists" in msg else 400
            raise HTTPException(status_code=status, detail=msg)

        token = issue_token(user.get("id"))
        return {"token": token, "user": sanitize_user(user)}

    @router.get("/auth/me")
    def me(authorization: str | None = Header(default=None)):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")

        return {"user": sanitize_user(user)}

    return router

