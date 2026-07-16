import copy
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("APP_ENV", "test")

from app.features.ad_test import service as ad_test_service


class LateStageAudioAuditTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        root = Path(self.temp_dir.name)
        self.store = {
            "patients": {},
            "sessions": {
                "session-1": {
                    "id": "session-1",
                    "title": "AD 筛查 · patient-1",
                    "patientId": "patient-1",
                    "userId": "operator-1",
                    "operatorUserId": "operator-1",
                    "messages": [],
                    "adTest": {
                        "patientId": "patient-1",
                        "metadata": {"testBattery": "moca-8.3-mandarin"},
                        "audioUploads": [],
                        "results": {"trackA": {}, "trackB": {}, "finalReport": None},
                    },
                }
            },
            "activeSessionByUserId": {"operator-1": "session-1"},
            "sessionIdsByPatientId": {},
            "operatorStartPrefills": {},
        }
        self.registry = {"items": []}
        self.saved_store = []
        self.saved_registry = []
        self.patches = [
            patch.object(ad_test_service, "AD_TEST_PATIENTS_DIR", root / "patients"),
            patch.object(ad_test_service, "BASE_DIR", root),
            patch.object(ad_test_service, "load_ad_test_store", lambda: self.store),
            patch.object(ad_test_service, "save_ad_test_store", self._save_store),
            patch.object(ad_test_service, "load_audio_registry", lambda: self.registry),
            patch.object(ad_test_service, "save_audio_registry", self._save_registry),
            patch.object(ad_test_service, "_mirror_patient_and_session", lambda *_args: None),
            patch.object(ad_test_service, "upsert_ad_audio_asset", lambda *_args, **_kwargs: None),
        ]
        for item in self.patches:
            item.start()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.temp_dir.cleanup()

    def _save_store(self, data):
        self.saved_store.append(copy.deepcopy(data))

    def _save_registry(self, data):
        self.saved_registry.append(copy.deepcopy(data))

    def test_persists_one_patient_message_and_playable_audio_for_a_late_stage_answer(self):
        stored = ad_test_service.persist_late_stage_audio_turn(
            "operator-1",
            10,
            "recall.webm",
            "audio/webm",
            b"webm-audio",
            "面包，丝绸。",
            "sauc_upload",
        )

        self.assertIsNotNone(stored)
        session = self.store["sessions"]["session-1"]
        upload = session["adTest"]["audioUploads"][0]
        message = session["messages"][0]

        self.assertEqual(upload["stage"], 10)
        self.assertEqual(upload["transcript"], "面包，丝绸。")
        self.assertEqual(upload["transcriptSource"], "sauc_upload")
        self.assertEqual(upload["messageId"], message["id"])
        self.assertEqual(message["text"], "面包，丝绸。")
        self.assertEqual(message["audioUrl"], upload["publicUrl"])
        self.assertEqual(len(self.registry["items"]), 1)
        self.assertTrue((Path(self.temp_dir.name) / upload["storedPath"]).is_file())
        self.assertTrue(self.saved_store)
        self.assertTrue(self.saved_registry)

    def test_backfill_keeps_formal_stage9_answers_and_skips_practice(self):
        ad_test = self.store["sessions"]["session-1"]["adTest"]
        ad_test["task9"] = {
            "answers": [
                {"mode": "practice", "label": "练习", "text": "水果"},
                {"mode": "pair1", "label": "题目 1", "text": "工具"},
            ]
        }

        added = ad_test_service.backfill_late_stage_transcript_audit("session-1")

        self.assertEqual(len(added), 1)
        self.assertEqual(added[0]["stage"], 9)
        self.assertEqual(added[0]["transcript"], "工具")
        self.assertTrue(added[0]["historicalTranscriptOnly"])
        self.assertFalse(added[0].get("publicUrl"))
        self.assertEqual(
            self.store["sessions"]["session-1"]["messages"][0]["text"],
            "工具",
        )

        self.assertEqual(
            ad_test_service.backfill_late_stage_transcript_audit("session-1"),
            [],
        )


if __name__ == "__main__":
    unittest.main()
