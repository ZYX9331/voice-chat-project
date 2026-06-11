import base64
import hashlib
import hmac
import json
import secrets
import time

from app.features.auth.storage import (
    DEFAULT_HASH_ITERATIONS,
    add_user,
    compute_password_hash,
    find_user_by_id,
    find_user_by_username,
    normalize_username,
)
from app.core.config import AUTH_SECRET, AUTH_TOKEN_TTL_SEC

_TOKEN_PREFIX = "v1"
_MIN_USERNAME_LEN = 3
_MIN_PASSWORD_LEN = 6


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("utf-8").rstrip("=")


def _b64decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _sign(data: str) -> str:
    return hmac.new(
        AUTH_SECRET.encode("utf-8"),
        data.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def issue_token(user_id: str) -> str:
    now = int(time.time())
    payload = {
        "sub": user_id,
        "iat": now,
        "exp": now + AUTH_TOKEN_TTL_SEC,
    }
    payload_json = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode(
        "utf-8"
    )
    payload_b64 = _b64encode(payload_json)
    sig = _sign(payload_b64)
    return f"{_TOKEN_PREFIX}.{payload_b64}.{sig}"


def parse_token(token: str) -> str | None:
    parts = (token or "").split(".")
    if len(parts) != 3 or parts[0] != _TOKEN_PREFIX:
        return None
    payload_b64, sig = parts[1], parts[2]
    expected = _sign(payload_b64)
    if not hmac.compare_digest(expected, sig):
        return None

    try:
        payload = json.loads(_b64decode(payload_b64))
    except Exception:
        return None

    exp = payload.get("exp")
    if exp is not None and int(exp) < int(time.time()):
        return None

    return payload.get("sub")


def authenticate_user(username: str, password: str) -> dict | None:
    user = find_user_by_username(normalize_username(username))
    if not user:
        return None
    salt = user.get("salt") or ""
    stored_hash = user.get("passwordHash") or ""
    iterations = int(user.get("iterations") or DEFAULT_HASH_ITERATIONS)
    computed = compute_password_hash(password, salt, iterations)
    if not hmac.compare_digest(computed, stored_hash):
        return None
    return user


def validate_registration_input(username: str, password: str) -> tuple[bool, str, str, str]:
    norm = normalize_username(username)
    pwd = (password or "").strip()
    if not norm:
        return False, "username is required", "", ""
    if len(norm) < _MIN_USERNAME_LEN:
        return False, f"username must be at least {_MIN_USERNAME_LEN} characters", "", ""
    if not pwd:
        return False, "password is required", "", ""
    if len(pwd) < _MIN_PASSWORD_LEN:
        return False, f"password must be at least {_MIN_PASSWORD_LEN} characters", "", ""
    return True, "", norm, pwd


def register_user(username: str, password: str) -> dict:
    ok, msg, norm, pwd = validate_registration_input(username, password)
    if not ok:
        raise ValueError(msg)
    if find_user_by_username(norm):
        raise ValueError("username already exists")
    salt = secrets.token_hex(16)
    password_hash = compute_password_hash(pwd, salt, DEFAULT_HASH_ITERATIONS)
    return add_user(norm, salt, password_hash, DEFAULT_HASH_ITERATIONS, role="admin")


def get_user_from_token(token: str) -> dict | None:
    user_id = parse_token(token)
    if not user_id:
        return None
    return find_user_by_id(user_id)


def extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split()
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1]


def get_user_from_authorization(authorization: str | None) -> dict | None:
    token = extract_bearer_token(authorization)
    if not token:
        return None
    return get_user_from_token(token)

def is_admin(user: dict | None) -> bool:
    if not user:
        return False
    return (user.get("role") or "").lower() == "admin"


def sanitize_user(user: dict) -> dict:
    return {
        "id": user.get("id"),
        "username": user.get("username"),
        "role": user.get("role") or "user",
    }
