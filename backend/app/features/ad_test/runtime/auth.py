"""Authentication helpers shared by AD test runtime routes."""

from __future__ import annotations

from fastapi import HTTPException


async def require_user(token: str) -> dict:
    if not token:
        raise HTTPException(status_code=401)
    from app.features.auth.service import get_user_from_token

    user = get_user_from_token(token)
    if not user:
        raise HTTPException(status_code=401)
    return user


async def require_user_id(token: str) -> str:
    user = await require_user(token)
    return user.get("id", "anonymous")
