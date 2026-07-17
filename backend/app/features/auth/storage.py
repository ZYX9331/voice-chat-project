import hashlib
import json
import uuid

from app.core.config import APP_ENV, USERS_FILE

DEFAULT_HASH_ITERATIONS = 100000
DEFAULT_ROLE = "user"

_DEMO_USERS = [
    {
        "id": "u_demo_001",
        "username": "demo1",
        "salt": "9f2c6f0f5c1c8f3f2a4b9e5d7c1a6b8f",
        "passwordHash": "13f92f169d8e1496f716a298b7b27fb98f5b45bebaaacaa6bee75397ddcf0ee0",
        "iterations": DEFAULT_HASH_ITERATIONS,
        "role": "admin",
    },
    {
        "id": "u_demo_002",
        "username": "demo2",
        "salt": "f0a4d50813f83b9a04431051702f9dd6",
        "passwordHash": "7f29c58bde9539ac9a0f0164bee3d08a79ced5070a8c99e2a19495ae2910a1d4",
        "iterations": DEFAULT_HASH_ITERATIONS,
        "role": "user",
    },
]


def _default_users() -> list[dict]:
    if APP_ENV not in {"development", "test"}:
        return []
    return [dict(user) for user in _DEMO_USERS]


def normalize_username(value: str) -> str:
    return (value or "").strip().lower()


def compute_password_hash(password: str, salt: str, iterations: int) -> str:
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        iterations,
    )
    return dk.hex()


def ensure_users_file():
    if not USERS_FILE.exists():
        USERS_FILE.write_text(
            json.dumps({"users": _default_users()}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )


def ensure_demo_users(data: dict) -> bool:
    users = data.setdefault("users", [])
    existing = {normalize_username(u.get("username", "")) for u in users}
    changed = False
    for demo in _DEMO_USERS:
        if normalize_username(demo.get("username", "")) in existing:
            continue
        users.append(demo)
        existing.add(normalize_username(demo.get("username", "")))
        changed = True
    return changed


def ensure_user_roles(data: dict) -> bool:
    users = data.setdefault("users", [])
    changed = False
    for user in users:
        role = (user.get("role") or "").strip()
        if not role:
            user["role"] = DEFAULT_ROLE
            changed = True
    return changed


def load_users() -> dict:
    ensure_users_file()
    try:
        data = json.loads(USERS_FILE.read_text(encoding="utf-8"))
        changed = ensure_demo_users(data) if APP_ENV in {"development", "test"} else False
        if ensure_user_roles(data):
            changed = True
        if changed:
            save_users(data)
        return data
    except Exception:
        data = {"users": _default_users()}
        USERS_FILE.write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return data


def save_users(data: dict):
    tmp_path = USERS_FILE.with_suffix(".tmp")
    tmp_path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    tmp_path.replace(USERS_FILE)


def find_user_by_username(username: str) -> dict | None:
    target = normalize_username(username)
    if not target:
        return None
    data = load_users()
    for user in data.get("users", []):
        if normalize_username(user.get("username", "")) == target:
            return user
    return None


def find_user_by_id(user_id: str) -> dict | None:
    data = load_users()
    for user in data.get("users", []):
        if user.get("id") == user_id:
            return user
    return None


def add_user(
    username: str,
    password_hash: str,
    role: str = DEFAULT_ROLE,
    organization: str | None = None,
) -> dict:
    data = load_users()
    users = data.setdefault("users", [])
    if find_user_by_username(username):
        raise ValueError("username already exists")
    user = {
        "id": f"u_{uuid.uuid4().hex}",
        "username": normalize_username(username),
        "passwordAlgorithm": "argon2id",
        "passwordHash": password_hash,
        "role": role or DEFAULT_ROLE,
    }
    if organization:
        user["organization"] = organization.strip()
    users.append(user)
    save_users(data)
    return user


def replace_password_hash(user_id: str, password_hash: str) -> dict | None:
    data = load_users()
    for user in data.get("users", []):
        if user.get("id") != user_id:
            continue
        user["passwordAlgorithm"] = "argon2id"
        user["passwordHash"] = password_hash
        user.pop("salt", None)
        user.pop("iterations", None)
        save_users(data)
        return user
    return None

