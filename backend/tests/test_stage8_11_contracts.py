import asyncio
import unittest
from contextlib import contextmanager

from app.features.ad_test import (
    abstraction_service,
    service as ad_test_service,
    fluency_routes,
    orientation_service,
    recall_service,
)
from app.features.ad_test.fluency_service import VEG_TARGET, create_fluency_session


@contextmanager
def patched(module, name, value):
    original = getattr(module, name)
    setattr(module, name, value)
    try:
        yield
    finally:
        setattr(module, name, original)


class Stage8To11ContractTests(unittest.TestCase):
    def tearDown(self):
        abstraction_service.abstraction_sessions.clear()
        recall_service.recall_sessions.clear()
        orientation_service.orientation_sessions.clear()

    def test_stage8_emits_stop_llm_when_valid_word_target_is_reached(self):
        session = create_fluency_session()
        session["valid_vegetables"] = [f"veg{i}" for i in range(VEG_TARGET - 1)]
        session["batch_buffer"] = ["青菜"]
        emitted: list[dict] = []

        async def fake_process_batch(*, already_valid, batch, tail_is_nonveg):
            self.assertEqual(batch, ["青菜"])
            return {
                "new_vegetable_words": ["青菜"],
                "word_results": [{"word": "青菜", "is_vegetable": True}],
                "invalid_terms": [],
                "tail_is_nonveg": False,
            }

        async def fake_emit(_sid: str, event: dict):
            emitted.append(event)

        with patched(fluency_routes, "process_batch", fake_process_batch):
            with patched(fluency_routes, "_emit", fake_emit):
                asyncio.run(fluency_routes._trigger_llm_batch("contract-user", session))

        self.assertTrue(session["reached_11"])
        self.assertIn("stop_llm", [event.get("type") for event in emitted])

    def test_stage9_hint_audio_can_only_be_triggered_once_per_hint_context(self):
        cases = [
            ("practice", "PRACTICE_WAIT"),
            ("pair1", "PAIR1_WAIT"),
            ("pair2", "PAIR2_WAIT"),
        ]

        for mode, state in cases:
            with self.subTest(mode=mode):
                session = abstraction_service.create_session()
                session["state"] = state

                first_events = abstraction_service.transition_after_incorrect(session, mode)
                second_events = abstraction_service.transition_after_incorrect(session, mode)

                self.assertTrue(session["hint_given"])
                self.assertEqual(self._hint_event_count(first_events), 1)
                self.assertEqual(self._hint_event_count(second_events), 0)

    def test_stage10_mis_total_uses_free_category_and_multiple_choice_weights(self):
        session = recall_service.create_session(
            alternate_cues_needed=[],
            target_words=["面孔", "天鹅绒", "教堂", "菊花", "红色"],
        )
        session["free_recalled"] = ["面孔", "红色"]
        session["category_cued"] = ["教堂"]
        session["mc_cued"] = ["菊花"]
        session["not_recalled"] = ["天鹅绒"]

        with patched(recall_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            with patched(recall_service, "persist_result_snapshot", lambda *_args, **_kwargs: None):
                events = recall_service.finalize_done("contract-user", session)

        expected_mis = 2 * 3 + 1 * 2 + 1
        self.assertEqual(session["free_score"], 2)
        self.assertEqual(session["mis_total"], expected_mis)
        self.assertEqual(events[0]["type"], "task_complete")
        self.assertEqual(events[0]["mis_total"], expected_mis)

    def test_stage10_cued_flow_completion_populates_mis_total(self):
        session = recall_service.create_session(
            alternate_cues_needed=[],
            target_words=["腿", "棉布"],
        )
        session["phase"] = "cued_recall"
        session["free_recalled"] = ["腿"]
        session["category_cued"] = ["棉布"]
        session["cued_sequence"] = ["棉布"]
        session["cued_current_index"] = 0

        events = recall_service.advance_cued_flow(session)

        self.assertEqual(session["phase"], "done")
        self.assertEqual(session["mis_total"], 1 * 3 + 1 * 2)
        self.assertEqual(events[0]["type"], "task_complete")
        self.assertEqual(events[0]["mis_total"], 5)

    def test_stage10_mis_audio_assets_exist_for_all_referenced_prompts(self):
        from pathlib import Path

        asset_dir = (
            Path(__file__).resolve().parents[2]
            / "assessment-banks"
            / "moca-8.3-mandarin"
            / "assets"
            / "tts-audio"
        )
        referenced_files = {"10-mis-intro.mp3"}
        for word_cfg in recall_service.WORD_CONFIG:
            referenced_files.add(str(word_cfg["category_file"]))
            referenced_files.add(str(word_cfg["mc_file"]))
            referenced_files.add(str(word_cfg["mc_alt_file"]))

        missing = sorted(
            filename
            for filename in referenced_files
            if not (asset_dir / filename).is_file()
        )
        self.assertEqual(missing, [])

    def test_stage5_learning_persistence_feeds_stage10_target_words(self):
        target_words = [str(item["target"]) for item in recall_service.WORD_CONFIG]
        ad_test: dict = {}

        first_entry = ad_test_service._merge_moca_stage5_learning(
            ad_test,
            {
                "id": "audio-round-1",
                "messageId": "message-round-1",
                "transcript": f"{target_words[0]} {target_words[3]}",
                "createdAt": "2026-07-05T00:00:00+08:00",
                "submissionMeta": {
                    "stageKind": "moca_stage5_immediate_memory",
                    "targetWords": target_words,
                    "round": 1,
                },
            },
        )
        second_entry = ad_test_service._merge_moca_stage5_learning(
            ad_test,
            {
                "id": "audio-round-2",
                "messageId": "message-round-2",
                "transcript": f"{target_words[1]} {target_words[2]}",
                "createdAt": "2026-07-05T00:01:00+08:00",
                "submissionMeta": {
                    "stageKind": "moca_stage5_immediate_memory",
                    "targetWords": target_words,
                    "round": 2,
                },
            },
        )

        self.assertIsNotNone(first_entry)
        self.assertIsNotNone(second_entry)
        self.assertEqual(ad_test["task5"]["target_words"], target_words)
        self.assertEqual(len(ad_test["task5"]["trials"]), 2)
        self.assertEqual(ad_test["task5"]["trials"][0]["rawAnswer"], f"{target_words[0]} {target_words[3]}")
        self.assertEqual(ad_test["task5"]["trials"][1]["rawAnswer"], f"{target_words[1]} {target_words[2]}")
        stage5_result = second_entry["result"]
        self.assertEqual(stage5_result["targetWords"], target_words)
        self.assertEqual(stage5_result["learnedWords"], target_words[:4])

        with patched(
            recall_service,
            "get_active_ad_test_session",
            lambda _user_id: {"adTest": ad_test},
        ):
            self.assertEqual(
                recall_service.get_target_words_from_session("contract-user"),
                target_words,
            )

    def test_stage11_missing_date_goes_to_followup_and_missing_location_scores_zero(self):
        async def fake_evaluate_date_open(_text: str):
            return {
                "year": {"mentioned": True, "score": 1},
                "month": {"mentioned": False, "score": 0},
                "day": {"mentioned": False, "score": 0},
                "weekday": {"mentioned": False, "score": 0},
                "all_mentioned": False,
            }

        with patched(orientation_service, "evaluate_date_open", fake_evaluate_date_open):
            with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                orientation_service.initialize_session("contract-user")
                events = asyncio.run(
                    orientation_service.process_response("contract-user", "今年是2026年")
                )

        session = orientation_service.orientation_sessions["contract-user"]
        self.assertEqual(session["state"], "DATE_FOLLOWUP")
        self.assertTrue(
            any(
                event.get("type") == "play_audio" and event.get("state") == "DATE_FOLLOWUP"
                for event in events
            )
        )
        with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            timeout_events = asyncio.run(orientation_service.process_response("contract-user", ""))
        self.assertEqual(session["state"], "LOCATION")
        self.assertTrue(
            any(
                event.get("type") == "play_audio" and event.get("state") == "LOCATION"
                for event in timeout_events
            )
        )
        self.assertEqual(
            orientation_service.local_evaluate_location("上海市第一医院", ("", "")),
            {"place": 0, "city": 0},
        )

    @staticmethod
    def _hint_event_count(events: list[dict]) -> int:
        return sum(
            1
            for event in events
            if event.get("type") == "play_audio"
            and event.get("files") == abstraction_service.HINT_FILES
        )


if __name__ == "__main__":
    unittest.main()
