import asyncio
import json
import os
import sys
import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

os.environ.setdefault("APP_ENV", "test")

from app.features.ad_test import (
    abstraction_routes,
    abstraction_service,
    orientation_routes,
    recall_routes,
    service as ad_test_service,
    fluency_routes,
    orientation_service,
    recall_service,
)
from app.features.ad_test.fluency_service import VEG_TARGET, create_fluency_session, fluency_sessions
from app.features.ad_test.fluency_lexicon import split_fluency_terms
from app.features.ad_test.moca_scoring import build_moca_full_report, score_moca_stage
from app.core import config as core_config
from app.main import app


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
        fluency_sessions.clear()
        abstraction_service.abstraction_sessions.clear()
        abstraction_routes._sse_queues.clear()
        recall_service.recall_sessions.clear()
        recall_routes._sse_tickets.clear()
        recall_routes._sse_queues.clear()
        orientation_service.orientation_sessions.clear()
        orientation_routes._sse_tickets.clear()
        orientation_routes._sse_queues.clear()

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

    def test_stage8_local_vocabulary_classifies_known_vegetables_without_llm(self):
        local_terms, unknown_terms = split_fluency_terms("白菜、西红柿、土豆")

        self.assertEqual(unknown_terms, [])
        self.assertEqual(
            [(item["word"], item["canonical"], item["source"]) for item in local_terms],
            [("白菜", "白菜", "local"), ("西红柿", "番茄", "local"), ("土豆", "土豆", "local")],
        )

        async def fake_require_user(_token: str):
            return {"id": "contract-user", "role": "clinician"}

        with patched(fluency_routes, "_require_user", fake_require_user):
            result = asyncio.run(
                fluency_routes.receive_segment(
                    token="test-token", payload={"text": "白菜、西红柿、土豆"}
                )
            )

        session = fluency_sessions["contract-user"]
        self.assertEqual(result, {"ok": True})
        self.assertEqual(session["valid_vegetables"], ["白菜", "番茄", "土豆"])
        self.assertEqual(session["batch_buffer"], [])
        self.assertTrue(all(item["source"] == "local" for item in session["word_results"]))

    def test_stage8_extended_market_vocabulary_stays_local(self):
        local_terms, unknown_terms = split_fluency_terms(
            "娃娃菜、抱子甘蓝、红薯叶、蒜苔、茭白、甜菜根、贝贝南瓜、"
            "樱桃番茄、荷兰豆、芦笋、罗马花椰菜、羊肚菌、苹果"
        )

        self.assertEqual(
            [item["canonical"] for item in local_terms],
            [
                "娃娃菜",
                "抱子甘蓝",
                "红薯叶",
                "蒜薹",
                "茭白",
                "甜菜根",
                "贝贝南瓜",
                "樱桃番茄",
                "荷兰豆",
                "芦笋",
                "罗马花椰菜",
                "羊肚菌",
            ],
        )
        self.assertEqual(unknown_terms, ["苹果"])

    def test_stage8_sends_only_unknown_terms_to_llm_in_small_batches(self):
        calls: list[list[str]] = []

        async def fake_require_user(_token: str):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_process_batch(*, already_valid, batch, tail_is_nonveg):
            calls.append(batch)
            self.assertEqual(already_valid, [])
            self.assertFalse(tail_is_nonveg)
            return {
                "new_vegetable_words": [],
                "word_results": [
                    {
                        "word": word,
                        "is_vegetable": False,
                        "canonical": None,
                        "source": "llm",
                    }
                    for word in batch
                ],
                "tail_is_nonveg": True,
            }

        async def receive_unknown_terms():
            await fluency_routes.receive_segment(token="test-token", payload={"text": "苹果"})
            await fluency_routes.receive_segment(token="test-token", payload={"text": "香蕉"})
            await fluency_routes._wait_for_llm_batches(fluency_sessions["contract-user"])

        with patched(fluency_routes, "_require_user", fake_require_user):
            with patched(fluency_routes, "process_batch", fake_process_batch):
                asyncio.run(receive_unknown_terms())

        session = fluency_sessions["contract-user"]
        self.assertEqual(calls, [["苹果", "香蕉"]])
        self.assertEqual(session["invalid_terms"], ["苹果", "香蕉"])
        self.assertEqual(session["unresolved_terms"], [])

    def test_stage8_flush_returns_immediately_while_llm_finalizes_in_background(self):
        session = create_fluency_session()
        session["batch_buffer"] = ["苹果"]
        fluency_sessions["contract-user"] = session
        llm_release = asyncio.Event()
        persisted_statuses: list[str] = []

        async def fake_require_user(_token: str):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_process_batch(*, already_valid, batch, tail_is_nonveg):
            await llm_release.wait()
            return {
                "new_vegetable_words": [],
                "word_results": [
                    {
                        "word": batch[0],
                        "is_vegetable": False,
                        "canonical": None,
                        "source": "llm",
                    }
                ],
                "tail_is_nonveg": True,
            }

        def fake_persist(_sid: str, _session, *, grading_status="completed"):
            persisted_statuses.append(grading_status)

        async def fake_emit(_sid: str, _event: dict):
            return None

        async def flush_and_finish_background_work():
            result = await fluency_routes.flush_segments(token="test-token")
            self.assertEqual(result, {"ok": True, "finalizing": True})
            self.assertEqual(persisted_statuses, ["pending"])
            self.assertFalse(session["finalized"])
            llm_release.set()
            finalization_task = session["finalization_task"]
            self.assertIsNotNone(finalization_task)
            await finalization_task

        with patched(fluency_routes, "_require_user", fake_require_user):
            with patched(fluency_routes, "process_batch", fake_process_batch):
                with patched(fluency_routes, "persist_result_snapshot", fake_persist):
                    with patched(fluency_routes, "_emit", fake_emit):
                        asyncio.run(flush_and_finish_background_work())

        self.assertTrue(session["finalized"])
        self.assertEqual(session["invalid_terms"], ["苹果"])
        self.assertEqual(persisted_statuses, ["pending", "completed"])

    def test_stage8_fallback_scoring_uses_the_same_local_vocabulary(self):
        scored = score_moca_stage(
            8,
            {
                "metadata": {"testBattery": "moca-8.3-mandarin"},
                "audioUploads": [
                    {"stage": 8, "transcript": "白菜、西红柿、苹果"},
                ],
            },
        )

        self.assertIsNotNone(scored)
        _, result = scored
        self.assertEqual(result["validTerms"], ["白菜", "番茄"])
        self.assertEqual(result["invalidTerms"], ["苹果"])

    def test_stage8_init_replaces_prior_runtime_for_the_same_operator(self):
        previous = create_fluency_session()
        previous["valid_vegetables"] = ["白菜"]
        fluency_sessions["contract-user"] = previous

        async def fake_require_user(_token: str):
            return {"id": "contract-user", "role": "clinician"}

        with patched(fluency_routes, "_require_user", fake_require_user):
            result = asyncio.run(fluency_routes.initialize_fluency(token="test-token"))

        current = fluency_sessions["contract-user"]
        self.assertEqual(result, {"ok": True})
        self.assertIsNot(current, previous)
        self.assertEqual(current["valid_vegetables"], [])

    def test_stage9_starts_with_only_the_practice_prompt(self):
        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            events = abstraction_service.initialize_session("contract-user")
            rejected_before_audio_done = asyncio.run(
                abstraction_service.process_response("contract-user", "水果")
            )
            missing_audio_id = abstraction_service.consume_audio_done("contract-user", None)
            after_practice_audio = abstraction_service.consume_audio_done(
                "contract-user", events[0]["audio_id"]
            )

        session = abstraction_service.abstraction_sessions["contract-user"]
        self.assertEqual(session["state"], "PRACTICE_WAIT")
        self.assertEqual(events[0]["files"], abstraction_service.PRACTICE_FILES)
        self.assertNotIn("09-abstraction-example-intro.mp3", events[0]["files"])
        self.assertEqual(rejected_before_audio_done, [])
        self.assertEqual(missing_audio_id, [])
        self.assertEqual(session["answers"], [])
        self.assertEqual(after_practice_audio[0]["type"], "start_recording")
        self.assertEqual(after_practice_audio[0]["label"], abstraction_service.PRACTICE_LABEL)

    def test_late_stage_emit_reports_whether_an_sse_queue_received_the_event(self):
        event = {"type": "play_audio", "audio_id": "audio-1"}
        for route_module in (abstraction_routes, recall_routes, orientation_routes):
            self.assertFalse(asyncio.run(route_module._emit("contract-user", event)))
            queue: asyncio.Queue = asyncio.Queue()
            route_module._sse_queues["contract-user"] = queue
            self.assertTrue(asyncio.run(route_module._emit("contract-user", event)))
            self.assertEqual(asyncio.run(queue.get()), event)

    def test_stage9_init_returns_the_prompt_when_sse_queue_is_not_ready(self):
        initial_events = [{"type": "play_audio", "files": ["09-intro.mp3"]}]

        async def fake_require_user(_token: str):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_emit(_user_id: str, _event: dict):
            return False

        with patched(abstraction_routes, "_require_user", fake_require_user):
            with patched(abstraction_routes, "initialize_session", lambda _user_id: initial_events):
                with patched(abstraction_routes, "_emit", fake_emit):
                    result = asyncio.run(abstraction_routes.init_abstraction(token="test-token"))

        self.assertEqual(result, {"ok": True, "events": initial_events})

    def test_stage9_rest_actions_return_events_when_sse_is_not_ready(self):
        emitted_events = [{"type": "start_recording", "label": "practice"}]

        async def fake_require_user(_token: str):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_emit(_user_id: str, _event: dict):
            return False

        async def fake_process_response(_user_id: str, _transcript: str):
            return emitted_events

        with patched(abstraction_routes, "_require_user", fake_require_user):
            with patched(abstraction_routes, "_emit", fake_emit):
                with patched(abstraction_routes, "process_response", fake_process_response):
                    respond_result = asyncio.run(
                        abstraction_routes.receive_respond(token="test-token", text="answer")
                    )

                abstraction_service.abstraction_sessions["contract-user"] = (
                    abstraction_service.create_session()
                )
                with patched(abstraction_routes, "consume_audio_done", lambda *_args: emitted_events):
                    audio_done_result = asyncio.run(
                        abstraction_routes.audio_done(token="test-token", audio_id="audio-1")
                    )
                with patched(abstraction_routes, "terminate_session", lambda *_args: emitted_events):
                    stop_result = asyncio.run(abstraction_routes.stop_abstraction(token="test-token"))

        self.assertEqual(
            respond_result,
            {"ok": True, "transcript": "answer", "events": emitted_events},
        )
        self.assertEqual(audio_done_result, {"ok": True, "events": emitted_events})
        self.assertEqual(stop_result, {"ok": True, "events": emitted_events})

    def test_stage9_submission_status_only_resumes_without_recording_a_timeout_answer(self):
        resumed_events = [{"type": "start_recording", "label": "practice"}]

        async def fake_require_user(_token: str):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_emit(_user_id: str, _event: dict):
            return False

        async def fail_if_called(_user_id: str, _transcript: str):
            raise AssertionError("status recovery must not process a new answer")

        with patched(abstraction_routes, "_require_user", fake_require_user):
            with patched(abstraction_routes, "_emit", fake_emit):
                with patched(abstraction_routes, "resume_session", lambda _user_id: resumed_events):
                    with patched(abstraction_routes, "process_response", fail_if_called):
                        result = asyncio.run(
                            abstraction_routes.receive_respond(
                                token="test-token",
                                submission_action="status",
                            )
                        )

        self.assertEqual(result, {"ok": True, "events": resumed_events})

    def test_stage9_timeout_returns_retry_and_resumes_the_same_question(self):
        resumed_events = [{"type": "start_recording", "label": "practice"}]

        async def fake_require_user(_token: str):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_emit(_user_id: str, _event: dict):
            return False

        async def slow_process_response(_user_id: str, _transcript: str):
            await asyncio.sleep(0.02)
            return []

        with patched(abstraction_routes, "_require_user", fake_require_user):
            with patched(abstraction_routes, "_emit", fake_emit):
                with patched(abstraction_routes, "resume_session", lambda _user_id: resumed_events):
                    with patched(
                        abstraction_routes,
                        "process_response",
                        slow_process_response,
                    ):
                        with patched(
                            abstraction_routes,
                            "STAGE9_RESPONSE_TIMEOUT_SECONDS",
                            0.001,
                        ):
                            result = asyncio.run(
                                abstraction_routes.receive_respond(
                                    token="test-token",
                                    text="answer",
                                )
                            )

        self.assertFalse(result["ok"])
        self.assertTrue(result["retry"])
        self.assertEqual(result["events"], resumed_events)

    def test_stage9_resume_accepts_the_sse_authorization_header(self):
        resumed_events = [{"type": "start_recording", "label": "practice"}]

        async def fake_require_request_user(token, authorization):
            self.assertIsNone(token)
            self.assertEqual(authorization, "Bearer test-token")
            return {"id": "contract-user", "role": "clinician"}

        async def fake_emit(_user_id: str, _event: dict):
            return False

        with patched(abstraction_routes, "_require_request_user", fake_require_request_user):
            with patched(abstraction_routes, "_emit", fake_emit):
                with patched(abstraction_routes, "resume_session", lambda _user_id: resumed_events):
                    result = asyncio.run(
                        abstraction_routes.resume_abstraction(
                            token=None,
                            authorization="Bearer test-token",
                        )
                    )

        self.assertEqual(result, {"ok": True, "events": resumed_events})

    def test_stage10_init_omits_prompt_when_sse_queue_received_it(self):
        initial_events = [{"type": "play_audio", "audio_id": "audio-1"}]

        async def fake_require_request_user(_token, _authorization):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_emit(_user_id: str, _event: dict):
            return True

        with patched(recall_routes, "_require_request_user", fake_require_request_user):
            with patched(recall_routes, "initialize_session", lambda _user_id: initial_events):
                with patched(recall_routes, "_emit", fake_emit):
                    result = asyncio.run(recall_routes.init_recall(token="test-token"))

        self.assertEqual(result, {"ok": True, "events": []})

    def test_stage11_init_returns_the_prompt_when_sse_queue_is_not_ready(self):
        initial_events = [{"type": "play_audio", "audio_id": "audio-1"}]

        async def fake_require_request_user(_token, _authorization):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_emit(_user_id: str, _event: dict):
            return False

        with patched(orientation_routes, "_require_request_user", fake_require_request_user):
            with patched(orientation_routes, "initialize_session", lambda _user_id: initial_events):
                with patched(orientation_routes, "_emit", fake_emit):
                    result = asyncio.run(orientation_routes.init_orientation(token="test-token"))

        self.assertEqual(result, {"ok": True, "events": initial_events})

    def test_stage10_and_11_mutations_return_events_when_sse_is_not_ready(self):
        emitted_events = [{"type": "task_complete"}]

        async def fake_require_request_user(_token, _authorization):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_emit(_user_id: str, _event: dict):
            return False

        async def fake_process_segment(_user_id: str, _transcript: str):
            return emitted_events

        async def fake_process_response(_user_id: str, _transcript: str):
            return emitted_events

        with patched(recall_routes, "_require_request_user", fake_require_request_user):
            with patched(recall_routes, "_emit", fake_emit):
                with patched(recall_routes, "process_segment", fake_process_segment):
                    recall_result = asyncio.run(
                        recall_routes.recall_segment(token="test-token", text="answer")
                    )
                with patched(recall_routes, "resume_session", lambda _user_id: emitted_events):
                    recall_resume = asyncio.run(recall_routes.resume_recall("Bearer test-token"))

        with patched(orientation_routes, "_require_request_user", fake_require_request_user):
            with patched(orientation_routes, "_emit", fake_emit):
                with patched(orientation_routes, "process_response", fake_process_response):
                    orientation_result = asyncio.run(
                        orientation_routes.orientation_respond(token="test-token", text="answer")
                    )
                with patched(orientation_routes, "resume_session", lambda _user_id: emitted_events):
                    orientation_resume = asyncio.run(
                        orientation_routes.resume_orientation("Bearer test-token")
                    )

        self.assertEqual(
            recall_result,
            {"ok": True, "transcript": "answer", "events": emitted_events},
        )
        self.assertEqual(
            orientation_result,
            {
                "ok": True,
                "transcript": "answer",
                "retry": False,
                "events": emitted_events,
            },
        )
        self.assertEqual(recall_resume, {"ok": True, "events": emitted_events})
        self.assertEqual(orientation_resume, {"ok": True, "events": emitted_events})

    def test_stage11_resume_replays_task_complete_after_a_lost_sse_event(self):
        orientation_service.orientation_sessions["contract-user"] = {"state": "DONE"}

        self.assertEqual(
            orientation_service.resume_session("contract-user"),
            [{"type": "task_complete"}],
        )

    def test_stage9_practice_true_plays_the_new_correct_feedback_before_pair1(self):
        async def fake_call_llm(mode: str, _text: str):
            self.assertEqual(mode, "practice")
            return self._verdict("T")

        session = abstraction_service.create_session()
        session["state"] = "PRACTICE_WAIT"
        abstraction_service.abstraction_sessions["contract-user"] = session
        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            with patched(abstraction_service, "call_llm", fake_call_llm):
                correct_feedback = asyncio.run(
                    abstraction_service.process_response("contract-user", "水果")
                )
            pair1_audio = abstraction_service.consume_audio_done(
                "contract-user", correct_feedback[0]["audio_id"]
            )
            pair1_recording = abstraction_service.consume_audio_done(
                "contract-user", pair1_audio[0]["audio_id"]
            )

        session = abstraction_service.abstraction_sessions["contract-user"]
        self.assertEqual(correct_feedback[0]["files"], abstraction_service.PRACTICE_CORRECT_FILES)
        self.assertEqual(session["answers"][0]["verdict"], "T")
        self.assertEqual(pair1_audio[0]["files"], abstraction_service.PAIR1_FILES)
        self.assertEqual(pair1_recording[0]["type"], "start_recording")
        self.assertEqual(session["state"], "PAIR1_WAIT")

    def test_stage9_practice_false_uses_one_hint_then_reveals_after_second_false(self):
        async def fake_call_llm(mode: str, _text: str):
            self.assertEqual(mode, "practice")
            return self._verdict("F")

        session = abstraction_service.create_session()
        session["state"] = "PRACTICE_WAIT"
        abstraction_service.abstraction_sessions["contract-user"] = session
        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            with patched(abstraction_service, "call_llm", fake_call_llm):
                first_feedback = asyncio.run(
                    abstraction_service.process_response("contract-user", "能吃")
                )
                second_recording = abstraction_service.consume_audio_done(
                    "contract-user", first_feedback[0]["audio_id"]
                )
                second_feedback = asyncio.run(
                    abstraction_service.process_response("contract-user", "甜")
                )

        session = abstraction_service.abstraction_sessions["contract-user"]
        self.assertEqual(first_feedback[0]["files"], abstraction_service.PRACTICE_HINT_FILES)
        self.assertEqual(second_recording[0]["type"], "start_recording")
        self.assertEqual(second_feedback[0]["files"], abstraction_service.PRACTICE_REVEAL_FILES)
        self.assertEqual(session["state"], "PRACTICE_REVEAL_WAIT")
        self.assertEqual([item["attempt"] for item in session["answers"]], [1, 2])
        self.assertEqual([item["verdict"] for item in session["answers"]], ["F", "F"])

    def test_stage9_practice_timeout_is_false_and_uses_the_single_hint(self):
        session = abstraction_service.create_session()
        session["state"] = "PRACTICE_WAIT"
        abstraction_service.abstraction_sessions["contract-user"] = session
        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            events = asyncio.run(abstraction_service.process_response("contract-user", ""))

        session = abstraction_service.abstraction_sessions["contract-user"]
        self.assertEqual(events[0]["files"], abstraction_service.PRACTICE_HINT_FILES)
        self.assertEqual(session["state"], "PRACTICE_HINT_WAIT")
        self.assertEqual(session["answers"][0]["verdict"], "F")
        self.assertEqual(session["answers"][0]["answer_type"], "timeout")

    def test_stage9_formal_answers_advance_without_hint_or_retry_and_score_silently(self):
        called_modes: list[str] = []

        async def fake_call_llm(mode: str, _text: str):
            called_modes.append(mode)
            return self._verdict("T" if mode == "pair2" else "F")

        session = abstraction_service.create_session()
        session["state"] = "PAIR1_WAIT"
        abstraction_service.abstraction_sessions["contract-user"] = session
        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            with patched(abstraction_service, "persist_result_snapshot", lambda *_args, **_kwargs: None):
                with patched(abstraction_service, "call_llm", fake_call_llm):
                    pair2_audio = asyncio.run(
                        abstraction_service.process_response("contract-user", "金属")
                    )
                    self.assertEqual(called_modes, [])
                    pair2_recording = abstraction_service.consume_audio_done(
                        "contract-user", pair2_audio[0]["audio_id"]
                    )
                    complete = asyncio.run(
                        abstraction_service.process_response("contract-user", "照明")
                    )

        self.assertEqual(pair2_audio[0]["files"], abstraction_service.PAIR2_FILES)
        self.assertEqual(pair2_recording[0]["type"], "start_recording")
        self.assertEqual(complete[0]["type"], "task_complete")
        self.assertTrue(complete[0]["grading_pending"])
        self.assertEqual(called_modes, [])
        self.assertEqual([item["verdict"] for item in session["answers"]], [None, None])
        self.assertNotIn("scores", pair2_audio[0])
        self.assertFalse(
            any(
                "09-abstraction-hint.mp3" in event.get("files", [])
                for event in [*pair2_audio, *pair2_recording, *complete]
            )
        )

    def test_stage9_formal_timeout_records_zero_and_advances_without_hint(self):
        session = abstraction_service.create_session()
        session["state"] = "PAIR1_WAIT"
        abstraction_service.abstraction_sessions["contract-user"] = session
        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            events = asyncio.run(abstraction_service.process_response("contract-user", ""))

        self.assertEqual(events[0]["files"], abstraction_service.PAIR2_FILES)
        self.assertEqual(session["scores"]["pair1"], 0)
        self.assertEqual(session["state"], "PAIR2_AUDIO_WAIT")
        self.assertEqual(session["answers"][0]["answer_type"], "timeout")
        self.assertFalse(any("09-abstraction-hint.mp3" in event.get("files", []) for event in events))

    def test_stage9_formal_job_captures_immutable_session_and_run_snapshot(self):
        scheduled_jobs: list[dict] = []
        session = abstraction_service.create_session("session-original")
        session["state"] = "PAIR1_WAIT"
        abstraction_service.abstraction_sessions["contract-user"] = session

        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            with patched(
                abstraction_service,
                "schedule_formal_evaluation",
                lambda **kwargs: scheduled_jobs.append(kwargs),
            ):
                events = asyncio.run(abstraction_service.process_response("contract-user", "answer"))

        self.assertEqual(events[0]["files"], abstraction_service.PAIR2_FILES)
        self.assertEqual(len(scheduled_jobs), 1)
        self.assertEqual(scheduled_jobs[0]["session_id"], "session-original")
        self.assertEqual(scheduled_jobs[0]["run_id"], session["run_id"])
        self.assertEqual(scheduled_jobs[0]["job"]["mode"], "pair1")
        self.assertEqual(session["answers"][0]["grading_status"], "pending")
        self.assertIsNone(session["answers"][0]["verdict"])

    def test_stage9_late_formal_job_never_mutates_a_new_run_for_the_same_operator(self):
        old_session = abstraction_service.create_session("session-original")
        old_session["state"] = "PAIR1_WAIT"
        job = abstraction_service.record_formal_pending_answer(old_session, "PAIR1_WAIT", "answer")
        new_session = abstraction_service.create_session("session-next")
        abstraction_service.abstraction_sessions["contract-user"] = new_session
        settled_calls: list[tuple] = []

        async def fake_call_llm(_mode: str, _text: str):
            return self._verdict("T")

        def fake_settle(*args):
            settled_calls.append(args)
            return "discarded"

        with patched(abstraction_service, "call_llm", fake_call_llm):
            with patched(abstraction_service, "settle_stage9_formal_job", fake_settle):
                asyncio.run(
                    abstraction_service.evaluate_formal_job(
                        user_id="contract-user",
                        session_id="session-original",
                        run_id=old_session["run_id"],
                        job_id=job["jobId"],
                        mode="pair1",
                        transcript="answer",
                    )
                )

        self.assertEqual(len(settled_calls), 1)
        self.assertEqual(settled_calls[0][1], "session-original")
        self.assertEqual(settled_calls[0][2], old_session["run_id"])
        self.assertEqual(new_session["answers"], [])

    def test_stage9_cas_settlement_requires_the_original_session_run_and_pending_job(self):
        store = {
            "sessions": {
                "session-original": {
                    "id": "session-original",
                    "userId": "contract-user",
                    "patientId": "patient-original",
                    "messages": [],
                    "adTest": {
                        "isActive": True,
                        "results": {"trackA": {}, "trackB": {}, "finalReport": None},
                        "task9": {
                            "runId": "run-original",
                            "scores": {"pair1": None, "pair2": 0},
                            "answers": [
                                {
                                    "mode": "pair1",
                                    "job_id": "job-original",
                                    "text": "answer",
                                    "grading_status": "pending",
                                }
                            ],
                            "formalJobs": {
                                "pair1": {"jobId": "job-original", "status": "pending"}
                            },
                        },
                    },
                },
                "session-next": {
                    "id": "session-next",
                    "userId": "contract-user",
                    "patientId": "patient-next",
                    "messages": [],
                    "adTest": {"isActive": True, "results": {"trackA": {}, "trackB": {}}},
                },
            },
            "activeSessionByUserId": {"contract-user": "session-next"},
        }

        with patched(ad_test_service, "load_ad_test_store", lambda: store):
            with patched(ad_test_service, "_persist_ad_test_session", lambda *_args: "patient-original"):
                settled = ad_test_service.settle_stage9_formal_job(
                    "contract-user",
                    "session-original",
                    "run-original",
                    "job-original",
                    "pair1",
                    self._verdict("T"),
                )
                discarded = ad_test_service.settle_stage9_formal_job(
                    "contract-user",
                    "session-original",
                    "run-next",
                    "job-original",
                    "pair1",
                    self._verdict("F"),
                )

        original = store["sessions"]["session-original"]["adTest"]
        self.assertEqual(settled, "settled")
        self.assertEqual(discarded, "discarded")
        self.assertEqual(original["task9"]["scores"], {"pair1": 1, "pair2": 0})
        self.assertEqual(original["task9"]["gradingStatus"], "complete")
        self.assertEqual(original["results"]["trackA"]["9"]["result"]["score"], 1)
        self.assertEqual(store["sessions"]["session-next"]["adTest"]["results"]["trackA"], {})

    def test_stage9_completed_session_settles_pending_jobs_and_refreshes_final_report(self):
        task9 = {
            "runId": "run-completed",
            "scores": {"pair1": None, "pair2": None},
            "answers": [
                {"mode": "pair1", "job_id": "job-pair1", "text": "工具", "grading_status": "pending"},
                {"mode": "pair2", "job_id": "job-pair2", "text": "照明", "grading_status": "pending"},
            ],
            "formalJobs": {
                "pair1": {"jobId": "job-pair1", "status": "pending", "transcript": "工具"},
                "pair2": {"jobId": "job-pair2", "status": "pending", "transcript": "照明"},
            },
            "gradingStatus": "pending",
        }
        ad_test = {
            "isActive": False,
            "results": {
                "trackA": {
                    "9": {
                        "result": {
                            "score": None,
                            "maxScore": 2,
                            "gradingStatus": "pending",
                        }
                    }
                },
                "trackB": {},
                "finalReport": None,
            },
            "task9": task9,
        }
        ad_test["results"]["finalReport"] = build_moca_full_report(ad_test)
        store = {
            "sessions": {
                "session-completed": {
                    "id": "session-completed",
                    "userId": "contract-user",
                    "patientId": "patient-completed",
                    "messages": [],
                    "adTest": ad_test,
                }
            },
            "activeSessionByUserId": {},
        }

        with patched(ad_test_service, "load_ad_test_store", lambda: store):
            with patched(ad_test_service, "_persist_ad_test_session", lambda *_args: "patient-completed"):
                self.assertEqual(
                    ad_test_service.settle_stage9_formal_job(
                        "contract-user", "session-completed", "run-completed", "job-pair1", "pair1", self._verdict("T")
                    ),
                    "settled",
                )
                self.assertEqual(
                    ad_test_service.settle_stage9_formal_job(
                        "contract-user", "session-completed", "run-completed", "job-pair2", "pair2", self._verdict("F")
                    ),
                    "settled",
                )

        exact = ad_test["results"]["finalReport"]["scale"]["mocaExact"]
        self.assertEqual(task9["gradingStatus"], "complete")
        self.assertEqual(task9["scores"], {"pair1": 1, "pair2": 0})
        self.assertEqual(exact["total_30"], 1)
        self.assertEqual(exact["gradingPendingStages"], [])
        self.assertTrue(exact["isMoCAExact"])

    def test_stage9_restart_recovery_includes_completed_session_pending_jobs(self):
        store = {
            "sessions": {
                "session-completed": {
                    "id": "session-completed",
                    "userId": "contract-user",
                    "adTest": {
                        "isActive": False,
                        "results": {"trackA": {}, "trackB": {}},
                        "task9": {
                            "runId": "run-completed",
                            "formalJobs": {
                                "pair1": {
                                    "jobId": "job-pair1",
                                    "status": "pending",
                                    "transcript": "工具",
                                }
                            },
                        },
                    },
                }
            },
            "activeSessionByUserId": {},
        }
        with patched(ad_test_service, "load_ad_test_store", lambda: store):
            pending = ad_test_service.list_pending_stage9_formal_jobs()

        self.assertEqual(len(pending), 1)
        self.assertEqual(pending[0]["session_id"], "session-completed")
        self.assertEqual(pending[0]["run_id"], "run-completed")

    def test_stage9_superseded_session_rejects_late_jobs_and_recovery(self):
        store = {
            "sessions": {
                "session-superseded": {
                    "id": "session-superseded",
                    "userId": "contract-user",
                    "adTest": {
                        "isActive": False,
                        "supersededAt": "2026-07-13T00:00:00+08:00",
                        "results": {"trackA": {}, "trackB": {}},
                        "task9": {
                            "runId": "run-old",
                            "formalJobs": {
                                "pair1": {
                                    "jobId": "job-old",
                                    "status": "pending",
                                    "transcript": "工具",
                                }
                            },
                        },
                    },
                }
            },
            "activeSessionByUserId": {"contract-user": "session-new"},
        }
        with patched(ad_test_service, "load_ad_test_store", lambda: store):
            self.assertEqual(ad_test_service.list_pending_stage9_formal_jobs(), [])
            self.assertEqual(
                ad_test_service.settle_stage9_formal_job(
                    "contract-user", "session-superseded", "run-old", "job-old", "pair1", self._verdict("T")
                ),
                "discarded",
            )

    def test_stage9_restart_recovery_reschedules_persisted_pending_jobs(self):
        scheduled_jobs: list[dict] = []
        pending = [
            {
                "operator_user_id": "contract-user",
                "session_id": "session-original",
                "run_id": "run-original",
                "job_id": "job-original",
                "mode": "pair1",
                "transcript": "answer",
            }
        ]
        with patched(abstraction_service, "list_pending_stage9_formal_jobs", lambda: pending):
            with patched(
                abstraction_service,
                "schedule_formal_evaluation",
                lambda **kwargs: scheduled_jobs.append(kwargs),
            ):
                count = asyncio.run(abstraction_service.recover_pending_formal_jobs())

        self.assertEqual(count, 1)
        self.assertEqual(scheduled_jobs[0]["session_id"], "session-original")
        self.assertEqual(scheduled_jobs[0]["run_id"], "run-original")

    def test_stage9_duplicate_audio_done_cannot_start_the_next_recording_early(self):
        async def fake_call_llm(_mode: str, _text: str):
            return self._verdict("T")

        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            practice_audio = abstraction_service.initialize_session("contract-user")[0]
            abstraction_service.consume_audio_done("contract-user", practice_audio["audio_id"])
            with patched(abstraction_service, "call_llm", fake_call_llm):
                correct_feedback = asyncio.run(
                    abstraction_service.process_response("contract-user", "水果")
                )
            pair1_audio = abstraction_service.consume_audio_done(
                "contract-user", correct_feedback[0]["audio_id"]
            )
            duplicate_events = abstraction_service.consume_audio_done(
                "contract-user", correct_feedback[0]["audio_id"]
            )

        session = abstraction_service.abstraction_sessions["contract-user"]
        self.assertEqual(pair1_audio[0]["files"], abstraction_service.PAIR1_FILES)
        self.assertEqual(duplicate_events, [])
        self.assertEqual(session["state"], "PAIR1_AUDIO_WAIT")
        self.assertEqual(session["awaiting_audio_id"], pair1_audio[0]["audio_id"])

    def test_stage9_termination_marks_unanswered_formal_items_skipped_and_completes(self):
        session = abstraction_service.create_session()
        session["state"] = "PAIR1_WAIT"
        abstraction_service.abstraction_sessions["contract-user"] = session
        with patched(abstraction_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            with patched(abstraction_service, "persist_result_snapshot", lambda *_args, **_kwargs: None):
                events = abstraction_service.terminate_session("contract-user")

        self.assertEqual(events[0]["type"], "task_complete")
        self.assertTrue(events[0]["terminated"])
        self.assertEqual(session["scores"], {"pair1": 0, "pair2": 0})
        self.assertEqual(session["state"], "DONE")
        formal_answers = [
            answer for answer in session["answers"] if answer["mode"] in {"pair1", "pair2"}
        ]
        self.assertEqual([answer["answer_type"] for answer in formal_answers], ["skipped", "skipped"])

    def test_stage9_local_fallback_rejects_negation_questions_and_prompt_echoes(self):
        for text in ("不是水果", "水果吗？", "桔子和香蕉属于哪一类"):
            with self.subTest(text=text):
                result = abstraction_service.evaluate_transcript_locally("practice", text)
                self.assertEqual(result["verdict"], "F")
                self.assertFalse(result["is_correct"])

    def test_stage9_llm_prompts_are_independent_and_send_only_current_asr(self):
        expected_prompts = {
            "practice": "题干对象：桔子、香蕉。T：水果或等价共同类别。F：具体描述、其他答案、否定、反问、题干复述。仅输出大写 T 或 F。",
            "pair1": "题干对象：锤子、螺丝刀。T：工具或等价共同类别。F：具体描述、其他答案、否定、反问、题干复述。仅输出大写 T 或 F。",
            "pair2": "题干对象：火柴、台灯。T：光、照明或等价共同类别。F：具体描述、其他答案、否定、反问、题干复述。仅输出大写 T 或 F。",
        }
        leaked_words = {
            "practice": ("锤子", "螺丝刀", "火柴", "台灯"),
            "pair1": ("桔子", "香蕉", "火柴", "台灯"),
            "pair2": ("桔子", "香蕉", "锤子", "螺丝刀"),
        }
        requests: list[dict] = []

        class FakeResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {"choices": [{"message": {"content": "T"}}]}

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, _url, **kwargs):
                requests.append(kwargs["json"])
                return FakeResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    for mode in ("practice", "pair1", "pair2"):
                        self.assertEqual(
                            abstraction_service.LLM_VERDICT_PROMPTS[mode], expected_prompts[mode]
                        )
                        self.assertIn("否定、反问", expected_prompts[mode])
                        for leaked_word in leaked_words[mode]:
                            self.assertNotIn(leaked_word, expected_prompts[mode])
                        self.assertEqual(
                            asyncio.run(abstraction_service.call_llm(mode, f"{mode} ASR 原文"))["verdict"],
                            "T",
                        )

        self.assertEqual(len(requests), 3)
        for mode, request in zip(("practice", "pair1", "pair2"), requests):
            self.assertEqual(request["temperature"], 0)
            self.assertEqual(request["max_tokens"], 1)
            self.assertEqual(
                request["messages"],
                [
                    {"role": "system", "content": expected_prompts[mode]},
                    {"role": "user", "content": f"{mode} ASR 原文"},
                ],
            )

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
        self.assertEqual(events[0], {"type": "task_complete", "phase": "done"})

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
        self.assertEqual(events[0], {"type": "task_complete", "phase": "done"})

    def test_stage10_free_recall_waits_for_explicit_stop_and_sse_hides_answers(self):
        targets = [str(item["target"]) for item in recall_service.WORD_CONFIG]
        with patched(recall_service, "compute_alternate_cues_needed", lambda _user_id: []):
            with patched(recall_service, "get_target_words_from_session", lambda _user_id: targets):
                with patched(recall_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                    initial = recall_service.initialize_session("contract-user")

                    self.assertEqual(
                        set(initial[0]),
                        {"type", "audio_key", "audio_id", "phase"},
                    )
                    self.assertEqual(initial[0]["audio_key"], "stage10_delayed_recall")
                    self.assertNotIn("target_words", initial[0])
                    self.assertNotIn("files", initial[0])

                    after_intro = recall_service.consume_audio_done(
                        "contract-user", initial[0]["audio_id"]
                    )
                    self.assertEqual(
                        [event["type"] for event in after_intro],
                        ["show_stop_button", "start_recording"],
                    )
                    self.assertNotIn("timeout_seconds", after_intro[1])

                    session = recall_service.recall_sessions["contract-user"]
                    session["free_recalled"] = list(targets)
                    updates = asyncio.run(
                        recall_service.process_segment("contract-user", "已说出全部词语")
                    )
                    self.assertEqual(session["phase"], "free_recall")
                    self.assertEqual(updates[-1]["type"], "start_recording")
                    self.assertNotIn("timeout_seconds", updates[-1])

    def test_stage10_audio_done_rejects_duplicate_and_stale_audio_ids(self):
        targets = [str(item["target"]) for item in recall_service.WORD_CONFIG]
        with patched(recall_service, "compute_alternate_cues_needed", lambda _user_id: []):
            with patched(recall_service, "get_target_words_from_session", lambda _user_id: targets):
                with patched(recall_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                    initial = recall_service.initialize_session("contract-user")
                    audio_id = initial[0]["audio_id"]
                    self.assertEqual(len(recall_service.consume_audio_done("contract-user", audio_id)), 2)
                    self.assertEqual(recall_service.consume_audio_done("contract-user", audio_id), [])

                    transition = asyncio.run(recall_service.process_stop("contract-user"))
                    intro_audio = transition[-1]
                    self.assertEqual(intro_audio["type"], "play_audio")
                    self.assertEqual(recall_service.consume_audio_done("contract-user", audio_id), [])

                    category_audio = recall_service.consume_audio_done(
                        "contract-user", intro_audio["audio_id"]
                    )[0]
                    self.assertEqual(category_audio["type"], "play_audio")
                    self.assertNotIn("target", category_audio)
                    self.assertNotIn("label", category_audio)

    def test_stage10_rejects_non_boolean_llm_cued_verdict(self):
        class FakeResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "choices": [
                        {
                            "message": {
                                "content": '<report_facing>{"is_correct":"false"}</report_facing>'
                            }
                        }
                    ]
                }

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                return FakeResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    verdict = asyncio.run(
                        recall_service.evaluate_cued_recall(
                            target_word=str(recall_service.WORD_CONFIG[0]["target"]),
                            step="category",
                            text="任意回答",
                            options=[],
                            category_hint="身体的一部分",
                        )
                    )

        self.assertFalse(verdict["is_correct"])
        self.assertEqual(verdict["evaluation_source"], "llm_invalid")
        self.assertTrue(verdict["review_required"])
        self.assertEqual(verdict["review_reason"], "llm_invalid")

    def test_stage10_llm_requests_are_minimal_and_use_bounded_json_tokens(self):
        requests: list[dict] = []

        class FakeResponse:
            def __init__(self, content: str):
                self.content = content

            def raise_for_status(self):
                return None

            def json(self):
                return {"choices": [{"message": {"content": self.content}}]}

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **kwargs):
                requests.append(kwargs["json"])
                if kwargs["json"]["max_tokens"] == 64:
                    return FakeResponse(
                        '<report_facing>{"newly_recalled":[],"review_required":false}</report_facing>'
                    )
                return FakeResponse(
                    '<report_facing>{"is_correct":false,"review_required":false}</report_facing>'
                )

        target = str(recall_service.WORD_CONFIG[0]["target"])
        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    asyncio.run(recall_service.match_free_recall("回答", [], [target]))
                    asyncio.run(
                        recall_service.evaluate_cued_recall(
                            target_word=target,
                            step="category",
                            text="回答",
                            options=[],
                            category_hint="身体的一部分",
                        )
                    )
                    asyncio.run(
                        recall_service.evaluate_cued_recall(
                            target_word=target,
                            step="multiple_choice",
                            text="回答",
                            options=[target, "错误一", "错误二"],
                            category_hint=None,
                        )
                    )

        self.assertEqual([request["temperature"] for request in requests], [0, 0, 0])
        self.assertEqual([request["max_tokens"] for request in requests], [64, 32, 32])
        payloads = [json.loads(request["messages"][1]["content"]) for request in requests]
        self.assertEqual(set(payloads[0]), {"target_words", "aliases", "text", "already_recalled"})
        self.assertEqual(set(payloads[1]), {"target_word", "aliases", "category_hint", "text"})
        self.assertEqual(set(payloads[2]), {"target_word", "aliases", "options", "text"})
        for payload in payloads:
            self.assertNotIn("mode", payload)
            self.assertNotIn("spoken_prompt", payload)
            self.assertNotIn("step", payload)

    def test_stage10_free_recall_never_scores_without_valid_llm_json(self):
        targets = [str(recall_service.WORD_CONFIG[1]["target"]), str(recall_service.WORD_CONFIG[4]["target"])]
        with patched(core_config, "ARK_API_KEY", ""):
            with patched(core_config, "ARK_MODEL", ""):
                unavailable = asyncio.run(
                    recall_service.match_free_recall("白天公布", [], targets)
                )

        self.assertEqual(unavailable["newly_recalled"], [])
        self.assertTrue(unavailable["review_required"])
        self.assertEqual(unavailable["review_reason"], "llm_unavailable")

        class InvalidResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {"choices": [{"message": {"content": "not-json"}}]}

        class InvalidClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                return InvalidResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=InvalidClient)}):
                    invalid = asyncio.run(
                        recall_service.match_free_recall("白天公布", [], targets)
                    )

        self.assertEqual(invalid["newly_recalled"], [])
        self.assertTrue(invalid["review_required"])
        self.assertEqual(invalid["review_reason"], "llm_invalid")

    def test_stage10_free_recall_requires_boolean_review_required(self):
        class FakeResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "choices": [
                        {
                            "message": {
                                "content": '<report_facing>{"newly_recalled":[],"review_required":"false"}</report_facing>'
                            }
                        }
                    ]
                }

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                return FakeResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    result = asyncio.run(
                        recall_service.match_free_recall(
                            "回答", [], [str(recall_service.WORD_CONFIG[0]["target"])]
                        )
                    )

        self.assertEqual(result["newly_recalled"], [])
        self.assertEqual(result["evaluation_source"], "llm_invalid")
        self.assertTrue(result["review_required"])

    def test_stage10_cued_recall_requires_boolean_review_required(self):
        class FakeResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "choices": [
                        {"message": {"content": '<report_facing>{"is_correct":false}</report_facing>'}}
                    ]
                }

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                return FakeResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    result = asyncio.run(
                        recall_service.evaluate_cued_recall(
                            target_word=str(recall_service.WORD_CONFIG[0]["target"]),
                            step="category",
                            text="回答",
                            options=[],
                            category_hint="身体的一部分",
                        )
                    )

        self.assertFalse(result["is_correct"])
        self.assertEqual(result["evaluation_source"], "llm_invalid")
        self.assertTrue(result["review_required"])

    def test_stage10_multiple_choice_echo_of_several_options_is_not_scored(self):
        class FakeResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "choices": [
                        {
                            "message": {
                                "content": '<report_facing>{"is_correct":true,"review_required":false}</report_facing>'
                            }
                        }
                    ]
                }

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                return FakeResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    result = asyncio.run(
                        recall_service.evaluate_cued_recall(
                            target_word="腿",
                            step="multiple_choice",
                            text="手掌、腿、面孔中选一个",
                            options=["手掌", "腿", "面孔"],
                            category_hint=None,
                        )
                    )

        self.assertFalse(result["is_correct"])
        self.assertEqual(result["evaluation_source"], "llm_guard")
        self.assertFalse(result["review_required"])

    def test_stage10_multiple_choice_explicit_answer_is_not_rejected_after_enumerating_all_options(self):
        class FakeResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "choices": [
                        {
                            "message": {
                                "content": '<report_facing>{"is_correct":true,"review_required":false}</report_facing>'
                            }
                        }
                    ]
                }

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                return FakeResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    result = asyncio.run(
                        recall_service.evaluate_cued_recall(
                            target_word="腿",
                            step="multiple_choice",
                            text="我选腿，手掌和面孔不选",
                            options=["手掌", "腿", "面孔"],
                            category_hint=None,
                        )
                    )

        self.assertTrue(result["is_correct"])
        self.assertEqual(result["evaluation_source"], "llm")
        self.assertFalse(result["review_required"])

    def test_stage10_multiple_choice_bare_correct_ordinal_is_not_rejected(self):
        class FakeResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "choices": [
                        {
                            "message": {
                                "content": '<report_facing>{"is_correct":true,"review_required":false}</report_facing>'
                            }
                        }
                    ]
                }

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                return FakeResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    result = asyncio.run(
                        recall_service.evaluate_cued_recall(
                            target_word="腿",
                            step="multiple_choice",
                            text="手掌、腿、面孔，第二个",
                            options=["手掌", "腿", "面孔"],
                            category_hint=None,
                        )
                    )

        self.assertTrue(result["is_correct"])
        self.assertEqual(result["evaluation_source"], "llm")
        self.assertFalse(result["review_required"])

    def test_stage10_multiple_choice_first_option_prompt_echo_is_not_an_answer(self):
        class FakeResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "choices": [
                        {
                            "message": {
                                "content": '<report_facing>{"is_correct":true,"review_required":false}</report_facing>'
                            }
                        }
                    ]
                }

        class FakeClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return None

            async def post(self, *_args, **_kwargs):
                return FakeResponse()

        with patched(core_config, "ARK_API_KEY", "test-key"):
            with patched(core_config, "ARK_MODEL", "test-model"):
                with patch.dict(sys.modules, {"httpx": SimpleNamespace(AsyncClient=FakeClient)}):
                    result = asyncio.run(
                        recall_service.evaluate_cued_recall(
                            target_word="学校",
                            step="multiple_choice",
                            text="学校、医院、图书馆中选一个",
                            options=["学校", "医院", "图书馆"],
                            category_hint=None,
                        )
                    )

        self.assertFalse(result["is_correct"])
        self.assertEqual(result["evaluation_source"], "llm_guard")
        self.assertFalse(result["review_required"])

    def test_stage10_stream_ticket_expires_without_revealing_a_bearer_token(self):
        ticket, expires_in = recall_routes.issue_sse_ticket("contract-user")
        self.assertGreater(expires_in, 0)
        self.assertEqual(recall_routes.resolve_sse_ticket(ticket), "contract-user")
        recall_routes._sse_tickets[ticket] = ("contract-user", 0)
        self.assertIsNone(recall_routes.resolve_sse_ticket(ticket))

    def test_stage10_audio_endpoint_uses_current_opaque_id_and_supports_range(self):
        session = recall_service.create_session([], [str(recall_service.WORD_CONFIG[0]["target"])])
        session["phase"] = "cued_recall"
        session["cued_current_step"] = "category"
        recall_service.recall_sessions["contract-user"] = session
        audio_event = recall_service.issue_play_audio_event(
            session, "stage10_p1_category", "cued_recall", "category"
        )

        async def fake_require_request_user(_token, _authorization):
            return {"id": "contract-user", "role": "clinician"}

        with patched(recall_routes, "_require_request_user", fake_require_request_user):
            client = TestClient(app)
            response = client.get(
                f"/api/v1/ad-test/recall/audio/{audio_event['audio_id']}",
                headers={"Authorization": "Bearer test", "Range": "bytes=0-31"},
            )
            stale = client.get(
                "/api/v1/ad-test/recall/audio/not-the-current-audio",
                headers={"Authorization": "Bearer test"},
            )

        self.assertEqual(response.status_code, 206)
        self.assertEqual(response.headers.get("accept-ranges"), "bytes")
        self.assertTrue(response.headers.get("content-range", "").startswith("bytes 0-31/"))
        self.assertNotIn("leg", str(response.request.url).lower())
        self.assertNotIn("content-disposition", response.headers)
        self.assertEqual(stale.status_code, 404)

    def test_stage10_resume_reemits_current_audio_without_resetting_session(self):
        session = recall_service.create_session([], [str(recall_service.WORD_CONFIG[0]["target"])])
        session["phase"] = "cued_recall"
        session["cued_current_step"] = "category"
        recall_service.recall_sessions["contract-user"] = session
        initial = recall_service.issue_play_audio_event(
            session, "stage10_p1_category", "cued_recall", "category"
        )
        queue: asyncio.Queue = asyncio.Queue()
        recall_routes._sse_queues["contract-user"] = queue

        async def fake_require_request_user(_token, _authorization):
            return {"id": "contract-user", "role": "clinician"}

        with patched(recall_routes, "_require_request_user", fake_require_request_user):
            response = asyncio.run(recall_routes.resume_recall("Bearer test"))

        recovered = queue.get_nowait()
        self.assertEqual(response, {"ok": True, "events": []})
        self.assertEqual(recovered, initial)
        self.assertEqual(session["awaiting_audio_id"], initial["audio_id"])
        self.assertEqual(session["awaiting_audio_key"], initial["audio_key"])

    def test_stage10_mutations_accept_authorization_header_without_query_token(self):
        received: list[tuple[str | None, str | None]] = []

        async def fake_require_request_user(token, authorization):
            received.append((token, authorization))
            return {"id": "contract-user", "role": "clinician"}

        with patched(recall_routes, "_require_request_user", fake_require_request_user):
            with patched(recall_routes, "initialize_session", lambda _user_id: []):
                response = TestClient(app).post(
                    "/api/v1/ad-test/recall/init",
                    headers={"Authorization": "Bearer header-only-token"},
                )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(received, [(None, "Bearer header-only-token")])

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

    def test_fixed_moca_prompt_manifest_assets_exist(self):
        from pathlib import Path

        assets_root = (
            Path(__file__).resolve().parents[2]
            / "assessment-banks"
            / "moca-8.3-mandarin"
            / "assets"
        )
        manifest = json.loads(
            (assets_root / "tts-prompts" / "fixed-tts-manifest.json").read_text(
                encoding="utf-8"
            )
        )
        missing = [
            item["filenameStem"]
            for item in manifest
            if not (assets_root / "tts-audio" / f"{item['filenameStem']}.mp3").is_file()
        ]
        self.assertEqual(missing, [])

    def test_stage9_practice_feedback_scripts_match_confirmed_flow(self):
        from pathlib import Path

        manifest_path = (
            Path(__file__).resolve().parents[2]
            / "assessment-banks"
            / "moca-8.3-mandarin"
            / "assets"
            / "tts-prompts"
            / "fixed-tts-manifest.json"
        )
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        scripts = {item["id"]: item["text"] for item in manifest}

        self.assertEqual(scripts["abstraction-example-correct"], "对的，它们都是水果。")
        self.assertEqual(scripts["abstraction-hint"], "告诉我这些东西属于另外哪个类别")
        self.assertEqual(scripts["abstraction-example-reveal"], "它们也都是水果，对吧。")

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
        async def fake_evaluate_date_open(_user_id: str, _text: str, _correct: dict):
            return {
                "year": {"mentioned": True, "score": 1},
                "month": {"mentioned": False, "score": 0},
                "day": {"mentioned": False, "score": 0},
                "weekday": {"mentioned": False, "score": 0},
                "all_mentioned": False,
            }

        with patched(orientation_service, "evaluate_date_open", fake_evaluate_date_open):
            with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                initial = orientation_service.initialize_session("contract-user")
                orientation_service.consume_audio_done("contract-user", initial[0]["audio_id"])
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
            orientation_service.consume_audio_done("contract-user", events[0]["audio_id"])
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

    def test_stage11_complete_date_with_an_error_skips_followup(self):
        expected = {
            "adTest": {
                "metadata": {
                    "orientationYear": 2026,
                    "orientationMonth": 7,
                    "orientationDate": 13,
                    "orientationWeekday": "一",
                    "orientationLocationName": "记忆门诊",
                    "orientationLocationCity": "海南三亚",
                }
            }
        }
        with patched(orientation_service, "get_active_ad_test_session", lambda _user_id: expected):
            with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                initial = orientation_service.initialize_session("contract-user")
                orientation_service.consume_audio_done("contract-user", initial[0]["audio_id"])
                events = asyncio.run(
                    orientation_service.process_response(
                        "contract-user", "2025年7月13日星期一"
                    )
                )

        session = orientation_service.orientation_sessions["contract-user"]
        self.assertEqual(session["state"], "LOCATION")
        self.assertEqual(session["scores"]["year"], None)
        self.assertEqual(session["scores"]["month"], 1)
        self.assertFalse(any(event.get("state") == "DATE_FOLLOWUP" for event in events))

    def test_stage11_incomplete_date_and_manual_empty_follow_official_sequence(self):
        expected = {
            "adTest": {
                "metadata": {
                    "orientationYear": 2026,
                    "orientationMonth": 7,
                    "orientationDate": 13,
                    "orientationWeekday": "一",
                    "orientationLocationName": "记忆门诊",
                    "orientationLocationCity": "海南三亚",
                }
            }
        }
        with patched(orientation_service, "get_active_ad_test_session", lambda _user_id: expected):
            with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                initial = orientation_service.initialize_session("contract-user")
                start_events = orientation_service.consume_audio_done(
                    "contract-user", initial[0]["audio_id"]
                )
                followup = asyncio.run(
                    orientation_service.process_response("contract-user", "2026年")
                )
                followup_start = orientation_service.consume_audio_done(
                    "contract-user", followup[0]["audio_id"]
                )
                location = asyncio.run(
                    orientation_service.process_response("contract-user", "")
                )

        session = orientation_service.orientation_sessions["contract-user"]
        self.assertNotIn("timeout_seconds", start_events[0])
        self.assertEqual(session["state"], "LOCATION")
        self.assertEqual(session["scores"]["year"], 1)
        self.assertTrue(any(event.get("state") == "DATE_FOLLOWUP" for event in followup))
        self.assertTrue(any(event.get("state") == "LOCATION" for event in location))
        self.assertEqual(followup_start[0]["state"], "DATE_FOLLOWUP")

    def test_stage11_audio_done_is_idempotent_and_resume_preserves_current_state(self):
        with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            initial = orientation_service.initialize_session("contract-user")
            replay = orientation_service.resume_session("contract-user")
            first_done = orientation_service.consume_audio_done(
                "contract-user", initial[0]["audio_id"]
            )
            duplicate_done = orientation_service.consume_audio_done(
                "contract-user", initial[0]["audio_id"]
            )
            recording_resume = orientation_service.resume_session("contract-user")

        self.assertEqual(replay, initial)
        self.assertEqual(first_done[0]["type"], "start_recording")
        self.assertEqual(duplicate_done, [])
        self.assertEqual(recording_resume[0]["type"], "start_recording")
        self.assertEqual(
            orientation_service.orientation_sessions["contract-user"]["state"], "DATE_OPEN"
        )

    def test_stage11_repeated_init_keeps_answered_state_and_replays_only_pending_audio(self):
        expected = {
            "adTest": {
                "metadata": {
                    "orientationYear": 2026,
                    "orientationMonth": 7,
                    "orientationDate": 13,
                    "orientationWeekday": "一",
                    "orientationLocationName": "记忆门诊",
                    "orientationLocationCity": "海南三亚",
                }
            }
        }
        with patched(orientation_service, "get_active_ad_test_session", lambda _user_id: expected):
            with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                initial = orientation_service.initialize_session("contract-user")
                orientation_service.consume_audio_done("contract-user", initial[0]["audio_id"])
                followup = asyncio.run(
                    orientation_service.process_response("contract-user", "2026年")
                )
                recovered = orientation_service.initialize_session("contract-user")

        session = orientation_service.orientation_sessions["contract-user"]
        self.assertEqual(session["state"], "DATE_FOLLOWUP")
        self.assertEqual(len(session["answers"]), 1)
        self.assertEqual(session["scores"]["year"], 1)
        self.assertEqual(recovered, followup)
        self.assertEqual(recovered[0]["audio_id"], followup[0]["audio_id"])

    def test_stage11_init_restores_persisted_incomplete_state_after_process_restart(self):
        persisted = {
            "adTest": {
                "task11": {
                    "state": "DATE_FOLLOWUP",
                    "scores": {
                        "year": 1,
                        "month": None,
                        "day": None,
                        "weekday": None,
                        "place": None,
                        "city": None,
                    },
                    "answers": [
                        {"state": "DATE_OPEN", "text": "2026年", "status": "answered"}
                    ],
                    "expected": {
                        "date": {
                            "correct_year": 2026,
                            "correct_month": 7,
                            "correct_day": 13,
                            "correct_weekday_ch": "一",
                        },
                        "place": "记忆门诊",
                        "city": "海南三亚",
                    },
                    "review_required": True,
                    "awaiting_audio": {"audio_id": "pre-restart"},
                    "total_score": None,
                }
            }
        }
        with patched(orientation_service, "get_active_ad_test_session", lambda _user_id: persisted):
            with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                orientation_service.orientation_sessions.clear()
                events = orientation_service.initialize_session("contract-user")

        session = orientation_service.orientation_sessions["contract-user"]
        self.assertEqual(session["state"], "DATE_FOLLOWUP")
        self.assertEqual(session["scores"]["year"], 1)
        self.assertEqual(session["answers"][0]["text"], "2026年")
        self.assertEqual(session["expected"]["place"], "记忆门诊")
        self.assertTrue(session["review_required"])
        self.assertEqual(events[0]["type"], "play_audio")
        self.assertEqual(events[0]["state"], "DATE_FOLLOWUP")
        self.assertNotEqual(events[0]["audio_id"], "pre-restart")

    def test_stage11_init_never_restarts_a_persisted_completed_session(self):
        persisted = {
            "adTest": {
                "task11": {
                    "state": "DONE",
                    "scores": {
                        "year": 1,
                        "month": 1,
                        "day": 1,
                        "weekday": 1,
                        "place": 1,
                        "city": 1,
                    },
                    "answers": [],
                    "expected": {
                        "date": {
                            "correct_year": 2026,
                            "correct_month": 7,
                            "correct_day": 13,
                            "correct_weekday_ch": "一",
                        },
                        "place": "记忆门诊",
                        "city": "海南三亚",
                    },
                    "review_required": False,
                    "awaiting_audio": None,
                    "total_score": 6,
                }
            }
        }
        with patched(orientation_service, "get_active_ad_test_session", lambda _user_id: persisted):
            orientation_service.orientation_sessions.clear()
            events = orientation_service.initialize_session("contract-user")

        self.assertEqual(events, [])
        self.assertEqual(orientation_service.orientation_sessions["contract-user"]["state"], "DONE")
        self.assertEqual(persisted["adTest"]["task11"]["total_score"], 6)

    def test_stage11_invalid_persisted_snapshot_is_not_replaced_by_a_new_attempt(self):
        persisted = {"adTest": {"task11": {"state": "DATE_OPEN", "expected": "bad"}}}
        with patched(orientation_service, "get_active_ad_test_session", lambda _user_id: persisted):
            orientation_service.orientation_sessions.clear()
            events = orientation_service.initialize_session("contract-user")

        self.assertEqual(events, [])
        self.assertNotIn("contract-user", orientation_service.orientation_sessions)
        self.assertEqual(persisted["adTest"]["task11"]["expected"], "bad")

    def test_stage11_asr_failure_keeps_the_current_question_for_retry_and_review(self):
        with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            initial = orientation_service.initialize_session("contract-user")
            orientation_service.consume_audio_done("contract-user", initial[0]["audio_id"])
            events = orientation_service.process_transcription_failure(
                "contract-user", "asr_empty"
            )

        session = orientation_service.orientation_sessions["contract-user"]
        self.assertEqual(session["state"], "DATE_OPEN")
        self.assertTrue(session["review_required"])
        self.assertEqual(session["answers"][-1]["status"], "asr_empty")
        self.assertEqual(events[0]["type"], "start_recording")
        self.assertNotIn("timeout_seconds", events[0])

    def test_stage11_asr_exception_returns_retry_without_scoring_or_advancing(self):
        emitted: list[dict] = []

        async def fake_require_request_user(_token, _authorization):
            return {"id": "contract-user", "role": "clinician"}

        async def fake_transcribe(_audio):
            raise RuntimeError("asr unavailable")

        async def fake_emit(_user_id, event):
            emitted.append(event)

        with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
            initial = orientation_service.initialize_session("contract-user")
            orientation_service.consume_audio_done("contract-user", initial[0]["audio_id"])
            with patched(orientation_routes, "_require_request_user", fake_require_request_user):
                with patched(orientation_routes, "_transcribe_audio", fake_transcribe):
                    with patched(orientation_routes, "_emit", fake_emit):
                        response = TestClient(app).post(
                            "/api/v1/ad-test/orientation/respond",
                            headers={"Authorization": "Bearer header-only-token"},
                            files={"audio": ("answer.webm", b"test", "audio/webm")},
                        )

        session = orientation_service.orientation_sessions["contract-user"]
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "ok": False,
                "transcript": "",
                "retry": True,
                "events": [
                    {
                        "type": "start_recording",
                        "state": "DATE_OPEN",
                        "label": "请重试作答",
                    }
                ],
            },
        )
        self.assertEqual(session["state"], "DATE_OPEN")
        self.assertTrue(session["review_required"])
        self.assertEqual(emitted[0]["type"], "start_recording")

    def test_stage11_uses_the_frozen_expected_values_and_strict_location_matching(self):
        metadata = {
            "orientationYear": 2026,
            "orientationMonth": 7,
            "orientationDate": 13,
            "orientationWeekday": "一",
            "orientationLocationName": "记忆门诊",
            "orientationLocationCity": "海南三亚",
        }
        active_session = {"adTest": {"metadata": metadata}}
        with patched(
            orientation_service, "get_active_ad_test_session", lambda _user_id: active_session
        ):
            with patched(orientation_service, "persist_runtime_snapshot", lambda *_args, **_kwargs: None):
                orientation_service.initialize_session("contract-user")
            session = orientation_service.orientation_sessions["contract-user"]
            metadata.update(
                {
                    "orientationYear": 2027,
                    "orientationMonth": 8,
                    "orientationLocationName": "其他诊所",
                    "orientationLocationCity": "海口",
                }
            )
            details = orientation_service.build_score_details("contract-user", session)

        self.assertEqual(session["expected"]["date"]["correct_year"], 2026)
        self.assertEqual(details["locationName"]["expected"], "记忆门诊")
        self.assertEqual(details["city"]["expected"], "海南三亚")
        self.assertEqual(
            orientation_service.local_evaluate_location("记忆", ("记忆门诊", "海南三亚")),
            {"place": 0, "city": 0},
        )
        self.assertEqual(
            orientation_service.local_evaluate_location("我不在记忆门诊", ("记忆门诊", "海南三亚")),
            {"place": 0, "city": 0},
        )
        self.assertEqual(
            orientation_service.local_evaluate_location("三亚区", ("记忆门诊", "海南三亚")),
            {"place": 0, "city": 0},
        )

    def test_stage11_stream_ticket_and_header_only_mutation_are_supported(self):
        ticket, expires_in = orientation_routes.issue_sse_ticket("contract-user")
        self.assertGreater(expires_in, 0)
        self.assertEqual(orientation_routes.resolve_sse_ticket(ticket), "contract-user")
        orientation_routes._sse_tickets[ticket] = ("contract-user", 0)
        self.assertIsNone(orientation_routes.resolve_sse_ticket(ticket))

        received: list[tuple[str | None, str | None]] = []

        async def fake_require_request_user(token, authorization):
            received.append((token, authorization))
            return {"id": "contract-user", "role": "clinician"}

        with patched(orientation_routes, "_require_request_user", fake_require_request_user):
            with patched(orientation_routes, "initialize_session", lambda _user_id: []):
                response = TestClient(app).post(
                    "/api/v1/ad-test/orientation/init",
                    headers={"Authorization": "Bearer header-only-token"},
                )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(received, [(None, "Bearer header-only-token")])

    def test_stage9_pending_grading_never_contributes_a_zero_to_the_moca_total(self):
        report = build_moca_full_report(
            {
                "results": {
                    "trackA": {
                        "9": {
                            "result": {
                                "score": None,
                                "gradingStatus": "pending",
                            }
                        }
                    }
                }
            }
        )

        exact = report["scale"]["mocaExact"]
        self.assertEqual(exact["gradingPendingStages"], [9])
        self.assertIsNone(exact["total_30"])
        self.assertIsNone(exact["totalWithEducation_30"])
        self.assertIsNone(exact["domainScores"]["abstraction_2"])
        self.assertFalse(exact["isMoCAExact"])

    @staticmethod
    def _verdict(value: str) -> dict[str, object]:
        return {
            "verdict": value,
            "is_correct": value == "T",
            "answer_type": "correct" if value == "T" else "wrong",
            "evaluation_source": "test",
            "llm_raw_output": value,
            "reason": None,
        }

if __name__ == "__main__":
    unittest.main()
