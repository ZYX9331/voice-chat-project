from fastapi import APIRouter, Header, HTTPException

from app.features.auth.service import (
    authenticate_user,
    get_user_from_authorization,
    issue_token,
    register_user,
    sanitize_user,
)
from app.core.models import LoginRequest, RegisterRequest
from app.core.config import (
    AUTH_RATE_LIMIT_MAX_FAILURES,
    AUTH_RATE_LIMIT_WINDOW_SEC,
    TRUSTED_PROXY_IPS,
)
from app.features.auth.rate_limit import AuthFailureRateLimiter
from starlette.requests import Request

_LOGIN_FAILURE_DETAIL = "用户名或密码错误"
_RATE_LIMIT_DETAIL = "尝试过于频繁，请15分钟后再试"
_failure_limiter = AuthFailureRateLimiter(
    AUTH_RATE_LIMIT_MAX_FAILURES,
    AUTH_RATE_LIMIT_WINDOW_SEC,
)


def _get_client_ip(request: Request) -> str:
    client_ip = request.client.host if request.client else "unknown"
    if client_ip not in TRUSTED_PROXY_IPS:
        return client_ip
    forwarded_for = request.headers.get("x-forwarded-for", "")
    forwarded_ip = forwarded_for.split(",", 1)[0].strip()
    return forwarded_ip or client_ip


def _rate_limit_key(request: Request, username: str) -> tuple[str, str]:
    return _get_client_ip(request), (username or "").strip().lower()


def _ensure_not_rate_limited(key: tuple[str, str]):
    if _failure_limiter.is_limited(key):
        raise HTTPException(status_code=429, detail=_RATE_LIMIT_DETAIL)


def get_router():
    router = APIRouter()

    @router.post("/auth/login")
    def login(payload: LoginRequest, request: Request):
        username = (payload.username or "").strip()
        password = payload.password or ""
        rate_limit_key = _rate_limit_key(request, username)
        _ensure_not_rate_limited(rate_limit_key)
        if not username or not password:
            _failure_limiter.record_failure(rate_limit_key)
            raise HTTPException(status_code=401, detail=_LOGIN_FAILURE_DETAIL)

        user = authenticate_user(username, password)
        if not user:
            _failure_limiter.record_failure(rate_limit_key)
            raise HTTPException(status_code=401, detail=_LOGIN_FAILURE_DETAIL)

        _failure_limiter.reset(rate_limit_key)
        token = issue_token(user.get("id"))
        return {"token": token, "user": sanitize_user(user)}

    @router.post("/auth/register")
    def register(payload: RegisterRequest, request: Request):
        username = (payload.username or "").strip()
        password = payload.password or ""
        rate_limit_key = _rate_limit_key(request, username)
        _ensure_not_rate_limited(rate_limit_key)
        try:
            user = register_user(
                username,
                password,
                role=payload.role,
                organization=payload.organization,
            )
        except ValueError as e:
            _failure_limiter.record_failure(rate_limit_key)
            msg = str(e)
            status = 409 if "exists" in msg else 400
            raise HTTPException(status_code=status, detail=msg)

        _failure_limiter.reset(rate_limit_key)
        token = issue_token(user.get("id"))
        return {"token": token, "user": sanitize_user(user)}

    @router.get("/auth/me")
    def me(authorization: str | None = Header(default=None)):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")

        return {"user": sanitize_user(user)}

    return router

