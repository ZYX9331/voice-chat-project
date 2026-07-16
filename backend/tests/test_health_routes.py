import os
import unittest

from fastapi.testclient import TestClient

os.environ.setdefault("APP_ENV", "test")

from app.main import app


class HealthRouteTests(unittest.TestCase):
    def test_health_reports_capabilities_without_filesystem_paths(self):
        response = TestClient(app).get("/health")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["ok"])
        self.assertIn("has_sauc_env", payload)
        self.assertIn("has_chat_model", payload)
        self.assertIn("has_tts_env", payload)
        self.assertNotIn("tmp_dir", payload)
        self.assertNotIn("store_file", payload)


if __name__ == "__main__":
    unittest.main()
