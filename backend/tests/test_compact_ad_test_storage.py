import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("APP_ENV", "test")

from app.core import storage
from app.features.ad_test import service


class CompactAdTestStorageTests(unittest.TestCase):
    def test_main_store_uses_compact_atomic_json(self):
        with tempfile.TemporaryDirectory() as root:
            store_file = Path(root) / "ad_test_store.json"
            data = {
                "patients": {"patient-1": {"name": "Test Patient"}},
                "sessions": {},
            }

            with patch.object(storage, "AD_TEST_STORE_FILE", store_file):
                storage.save_ad_test_store(data)

            raw = store_file.read_text(encoding="utf-8")
            self.assertNotIn("\n", raw)
            self.assertEqual(json.loads(raw), data)
            self.assertFalse(store_file.with_suffix(".tmp").exists())

    def test_patient_case_mirror_uses_compact_json(self):
        with tempfile.TemporaryDirectory() as root:
            patient_dir = Path(root)
            data = {
                "patients": {
                    "patient-1": {
                        "id": "patient-1",
                        "sessionIds": ["session-1"],
                    }
                },
                "sessions": {
                    "session-1": {
                        "id": "session-1",
                        "patientId": "patient-1",
                        "adTest": {"stage": 1},
                    }
                },
            }

            with patch.object(service, "AD_TEST_PATIENTS_DIR", patient_dir):
                service._write_patient_case_file(data, "patient-1")

            raw = (patient_dir / "patient-1.json").read_text(encoding="utf-8")
            self.assertNotIn("\n", raw)
            self.assertEqual(json.loads(raw)["patientId"], "patient-1")


if __name__ == "__main__":
    unittest.main()
