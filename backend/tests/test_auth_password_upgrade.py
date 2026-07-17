import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.requests import Request

os.environ.setdefault("APP_ENV", "test")

from app.features.auth import routes as auth_routes
from app.features.auth import service as auth_service
from app.features.auth import storage as auth_storage
from app.features.auth.rate_limit import AuthFailureRateLimiter


class PasswordUpgradeTests(unittest.TestCase):
    def setUp(self):
        self.data = {"users": []}
        self.storage_patches = [
            patch.object(auth_storage, "load_users", lambda: self.data),
            patch.object(auth_storage, "save_users", lambda _data: None),
        ]
        for item in self.storage_patches:
            item.start()

    def tearDown(self):
        for item in reversed(self.storage_patches):
            item.stop()

    def test_new_registration_uses_argon2id_without_legacy_fields(self):
        password = " leading passphrase"
        user = auth_service.register_user("new-user", password)

        self.assertEqual(user["passwordAlgorithm"], "argon2id")
        self.assertTrue(user["passwordHash"].startswith("$argon2id$"))
        self.assertNotIn("salt", user)
        self.assertNotIn("iterations", user)

        with patch.object(auth_service, "find_user_by_username", return_value=user):
            self.assertIsNotNone(auth_service.authenticate_user("new-user", password))
            self.assertIsNone(auth_service.authenticate_user("new-user", password.strip()))

    def test_legacy_pbkdf2_login_migrates_only_after_successful_verification(self):
        password = "legacy password"
        legacy_user = {
            "id": "legacy-user",
            "username": "legacy-user",
            "salt": "legacy-test-salt",
            "iterations": 100000,
            "passwordHash": auth_storage.compute_password_hash(
                password, "legacy-test-salt", 100000
            ),
            "role": "user",
        }
        self.data["users"].append(legacy_user)

        with patch.object(auth_service, "find_user_by_username", return_value=legacy_user):
            self.assertIsNone(auth_service.authenticate_user("legacy-user", "wrong password"))
        self.assertNotIn("passwordAlgorithm", legacy_user)
        self.assertIn("salt", legacy_user)

        with patch.object(auth_service, "find_user_by_username", return_value=legacy_user):
            migrated = auth_service.authenticate_user("legacy-user", password)

        self.assertEqual(migrated["passwordAlgorithm"], "argon2id")
        self.assertTrue(migrated["passwordHash"].startswith("$argon2id$"))
        self.assertNotIn("salt", migrated)
        self.assertNotIn("iterations", migrated)

    def test_disabled_user_cannot_login_or_reuse_an_existing_token(self):
        user = {
            "id": "disabled-user",
            "username": "disabled-user",
            "passwordAlgorithm": "argon2id",
            "passwordHash": auth_service.hash_password("password"),
            "role": "admin",
            "disabled": True,
        }

        with patch.object(auth_service, "find_user_by_username", return_value=user):
            self.assertIsNone(auth_service.authenticate_user("disabled-user", "password"))
        with (
            patch.object(auth_service, "parse_token", return_value=user["id"]),
            patch.object(auth_service, "find_user_by_id", return_value=user),
        ):
            self.assertIsNone(auth_service.get_user_from_token("existing-token"))

    def test_production_disables_built_in_demo_accounts(self):
        user = {
            "id": "u_demo_001",
            "username": "demo1",
            "passwordHash": "unused",
            "role": "admin",
        }

        with (
            patch.object(auth_service, "APP_ENV", "production"),
            patch.object(auth_service, "find_user_by_username", return_value=user),
        ):
            self.assertIsNone(auth_service.authenticate_user("demo1", "password"))
        with (
            patch.object(auth_service, "APP_ENV", "production"),
            patch.object(auth_service, "parse_token", return_value=user["id"]),
            patch.object(auth_service, "find_user_by_id", return_value=user),
        ):
            self.assertIsNone(auth_service.get_user_from_token("existing-token"))

    def test_password_length_boundaries_and_unicode_are_validated_without_trimming(self):
        self.assertFalse(auth_service.validate_registration_input("user", "a" * 5)[0])
        self.assertTrue(auth_service.validate_registration_input("user", "密" * 6)[0])
        self.assertTrue(auth_service.validate_registration_input("user", " " + "a" * 5)[0])
        self.assertTrue(auth_service.validate_registration_input("user", "a" * 128)[0])
        self.assertFalse(auth_service.validate_registration_input("user", "a" * 129)[0])

    def test_production_requires_password_pepper_at_startup(self):
        env = os.environ.copy()
        env["APP_ENV"] = "production"
        env["AUTH_SECRET"] = "test-auth-secret"
        env.pop("PASSWORD_PEPPER", None)
        result = subprocess.run(
            [sys.executable, "-c", "import app.core.config"],
            cwd=Path(__file__).resolve().parents[1],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("PASSWORD_PEPPER", result.stderr)


class AuthRateLimitTests(unittest.TestCase):
    def test_failure_limit_expires_and_success_reset_is_supported(self):
        limiter = AuthFailureRateLimiter(max_failures=5, window_seconds=900)
        key = ("127.0.0.1", "user")
        for timestamp in range(5):
            limiter.record_failure(key, now=float(timestamp))

        self.assertTrue(limiter.is_limited(key, now=5.0))
        limiter.reset(key)
        self.assertFalse(limiter.is_limited(key, now=5.0))
        for timestamp in range(5):
            limiter.record_failure(key, now=float(timestamp))
        self.assertFalse(limiter.is_limited(key, now=900.0))

    def test_login_returns_generic_error_then_429_after_limit(self):
        app = FastAPI()
        app.include_router(auth_routes.get_router())
        client = TestClient(app)
        limiter = AuthFailureRateLimiter(max_failures=5, window_seconds=900)

        with patch.object(auth_routes, "_failure_limiter", limiter):
            with patch.object(auth_routes, "authenticate_user", return_value=None):
                for _ in range(5):
                    response = client.post(
                        "/auth/login", json={"username": "missing", "password": "password"}
                    )
                    self.assertEqual(response.status_code, 401)
                    self.assertEqual(response.json()["detail"], "用户名或密码错误")

                response = client.post(
                    "/auth/login", json={"username": "missing", "password": "password"}
                )

        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.json()["detail"], "尝试过于频繁，请15分钟后再试")

    def test_forwarded_for_is_only_used_for_a_trusted_proxy(self):
        headers = [(b"x-forwarded-for", b"198.51.100.24, 10.0.0.10")]
        trusted_request = Request(
            {
                "type": "http",
                "method": "POST",
                "path": "/auth/login",
                "headers": headers,
                "client": ("127.0.0.1", 12345),
            }
        )
        untrusted_request = Request(
            {
                "type": "http",
                "method": "POST",
                "path": "/auth/login",
                "headers": headers,
                "client": ("203.0.113.10", 12345),
            }
        )

        with patch.object(auth_routes, "TRUSTED_PROXY_IPS", frozenset({"127.0.0.1"})):
            self.assertEqual(auth_routes._get_client_ip(trusted_request), "198.51.100.24")
            self.assertEqual(auth_routes._get_client_ip(untrusted_request), "203.0.113.10")


if __name__ == "__main__":
    unittest.main()
