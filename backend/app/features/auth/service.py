import base64
import hashlib
import hmac
import json
import time

from app.core.config import APP_ENV
from app.features.auth.storage import (
    add_user,
    find_user_by_id,
    find_user_by_username,
    normalize_username,
    replace_password_hash,
)
from app.features.auth.passwords import (
    argon2id_needs_rehash,
    hash_password,
    verify_argon2id_password,
    verify_legacy_pbkdf2_password,
)
from app.core.config import AUTH_SECRET, AUTH_TOKEN_TTL_SEC

_TOKEN_PREFIX = "v1"
_MIN_USERNAME_LEN = 3
_MIN_PASSWORD_LEN = 6
_MAX_PASSWORD_LEN = 128
_PUBLIC_REGISTER_ROLES = {"user", "clinician"}
_PRODUCTION_DISABLED_USERNAMES = {"demo1", "demo2"}


def _is_disabled(user: dict | None) -> bool:
    if not user:
        return False
    if user.get("disabled"):
        return True
    username = normalize_username(str(user.get("username") or ""))
    return (
        APP_ENV not in {"development", "test"}
        and username in _PRODUCTION_DISABLED_USERNAMES
    )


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
    if not user or _is_disabled(user):
        return None
    stored_hash = str(user.get("passwordHash") or "")
    if user.get("passwordAlgorithm") == "argon2id":
        if not verify_argon2id_password(password, stored_hash):
            return None
        if argon2id_needs_rehash(stored_hash):
            return replace_password_hash(str(user.get("id") or ""), hash_password(password)) or user
        return user

    try:
        iterations = int(user.get("iterations") or 100000)
    except (TypeError, ValueError):
        return None
    if not verify_legacy_pbkdf2_password(
        password,
        stored_hash,
        str(user.get("salt") or ""),
        iterations,
    ):
        return None
    return replace_password_hash(str(user.get("id") or ""), hash_password(password)) or user


def validate_registration_input(username: str, password: str) -> tuple[bool, str, str, str]:
    norm = normalize_username(username)
    pwd = password or ""
    if not norm:
        return False, "username is required", "", ""
    if len(norm) < _MIN_USERNAME_LEN:
        return False, f"username must be at least {_MIN_USERNAME_LEN} characters", "", ""
    if not pwd:
        return False, "password is required", "", ""
    if len(pwd) < _MIN_PASSWORD_LEN or len(pwd) > _MAX_PASSWORD_LEN:
        return (
            False,
            f"password must be {_MIN_PASSWORD_LEN}-{_MAX_PASSWORD_LEN} characters",
            "",
            "",
        )
    return True, "", norm, pwd


def normalize_public_register_role(role: str | None) -> str:
    normalized = (role or "user").strip().lower()
    if normalized not in _PUBLIC_REGISTER_ROLES:
        raise ValueError("unsupported registration role")
    return normalized


def register_user(
    username: str,
    password: str,
    role: str | None = None,
    organization: str | None = None,
) -> dict:
    ok, msg, norm, pwd = validate_registration_input(username, password)
    if not ok:
        raise ValueError(msg)
    normalized_role = normalize_public_register_role(role)
    clean_organization = (organization or "").strip()
    if normalized_role == "clinician" and not clean_organization:
        raise ValueError("organization is required for clinician registration")
    if find_user_by_username(norm):
        raise ValueError("username already exists")
    return add_user(
        norm,
        hash_password(pwd),
        role=normalized_role,
        organization=clean_organization,
    )


def get_user_from_token(token: str) -> dict | None:
    user_id = parse_token(token)
    if not user_id:
        return None
    user = find_user_by_id(user_id)
    return None if _is_disabled(user) else user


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
    data = {
        "id": user.get("id"),
        "username": user.get("username"),
        "role": user.get("role") or "user",
    }
    if user.get("organization"):
        data["organization"] = user.get("organization")
    return data
