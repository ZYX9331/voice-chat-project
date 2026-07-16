import hashlib
import hmac

from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.core.config import PASSWORD_PEPPER

_PASSWORD_HASHER = PasswordHasher(
    time_cost=2,
    memory_cost=19456,
    parallelism=1,
    hash_len=32,
    salt_len=16,
    type=Type.ID,
)


def _peppered_password(password: str) -> bytes:
    return hmac.new(
        PASSWORD_PEPPER.encode("utf-8"),
        password.encode("utf-8"),
        hashlib.sha256,
    ).digest()


def hash_password(password: str) -> str:
    return _PASSWORD_HASHER.hash(_peppered_password(password))


def verify_argon2id_password(password: str, password_hash: str) -> bool:
    try:
        return _PASSWORD_HASHER.verify(password_hash, _peppered_password(password))
    except (InvalidHashError, VerificationError, VerifyMismatchError):
        return False


def argon2id_needs_rehash(password_hash: str) -> bool:
    try:
        return _PASSWORD_HASHER.check_needs_rehash(password_hash)
    except InvalidHashError:
        return True


def verify_legacy_pbkdf2_password(
    password: str,
    password_hash: str,
    salt: str,
    iterations: int,
) -> bool:
    derived = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        iterations,
    ).hex()
    return hmac.compare_digest(derived, password_hash)
