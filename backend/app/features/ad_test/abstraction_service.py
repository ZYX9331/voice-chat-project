"""
Stage 9 abstraction task state machine.

The frontend only coordinates SSE, audio playback, and ASR text upload.
This module owns question flow, LLM grading, and persistence snapshots.
"""

from __future__ import annotations

import asyncio
import re
from typing import Literal, TypedDict
from uuid import uuid4

from app.features.ad_test.service import (
    get_active_ad_test_session,
    list_pending_stage9_formal_jobs,
    merge_ad_test_runtime_fields,
    merge_ad_test_stage_result_fields,
    settle_stage9_formal_job,
)

AnswerType = Literal["correct", "too_concrete", "wrong", "timeout", "skipped", "pending"]
Mode = Literal["practice", "pair1", "pair2"]
State = Literal[
    "PRACTICE_AUDIO_WAIT",
    "PRACTICE_WAIT",
    "PRACTICE_HINT_WAIT",
    "PRACTICE_CORRECT_WAIT",
    "PRACTICE_REVEAL_WAIT",
    "PAIR1_AUDIO_WAIT",
    "PAIR1_WAIT",
    "PAIR2_AUDIO_WAIT",
    "PAIR2_WAIT",
    "DONE",
]

PRACTICE_LABEL = "练习：桔子和香蕉"
PAIR1_LABEL = "题目 1：锤子和螺丝刀"
PAIR2_LABEL = "题目 2：火柴和台灯"
TIMEOUT_SECONDS = 30

PRACTICE_FILES = ["09-abstraction-question-1.mp3"]
PRACTICE_CORRECT_FILES = ["09-abstraction-example-correct.mp3"]
PRACTICE_HINT_FILES = ["09-abstraction-hint.mp3"]
PRACTICE_REVEAL_FILES = ["09-abstraction-example-reveal.mp3"]
PAIR1_FILES = ["09-abstraction-question-2.mp3"]
PAIR2_FILES = ["09-abstraction-question-3.mp3"]

VALID_ANSWER_TYPES = {"correct", "too_concrete", "wrong", "skipped"}

PAIR_CONFIG: dict[Mode, dict[str, object]] = {
    "practice": {
        "label": PRACTICE_LABEL,
        "accepted": ["水果", "果物"],
        "too_concrete": ["能吃", "甜", "黄色", "橙色"],
        "explicit_wrong": [],
    },
    "pair1": {
        "label": PAIR1_LABEL,
        "accepted": ["工具", "用具", "五金工具", "木工", "建筑", "工作工具", "修理工具"],
        "too_concrete": ["金属", "铁", "修东西", "干活用"],
        "explicit_wrong": ["仪器", "把手"],
    },
    "pair2": {
        "label": PAIR2_LABEL,
        "accepted": ["光", "照明", "光源", "照明工具", "发光", "亮的东西"],
        "too_concrete": ["热", "家用", "烧", "点火"],
        "explicit_wrong": ["火", "热的东西", "产生热量"],
    },
}

LLM_VERDICT_PROMPTS: dict[Mode, str] = {
    "practice": "题干对象：桔子、香蕉。T：水果或等价共同类别。F：具体描述、其他答案、否定、反问、题干复述。仅输出大写 T 或 F。",
    "pair1": "题干对象：锤子、螺丝刀。T：工具或等价共同类别。F：具体描述、其他答案、否定、反问、题干复述。仅输出大写 T 或 F。",
    "pair2": "题干对象：火柴、台灯。T：光、照明或等价共同类别。F：具体描述、其他答案、否定、反问、题干复述。仅输出大写 T 或 F。",
}


class AnswerRecord(TypedDict):
    state: State
    mode: Mode
    attempt: int
    label: str
    text: str
    verdict: Literal["T", "F"] | None
    answer_type: AnswerType
    is_correct: bool | None
    hint_given: bool
    evaluation_source: str
    llm_raw_output: str | None
    scoring_reason: str | None
    job_id: str | None
    grading_status: Literal["pending", "settled", "skipped", "timeout"]


class AbstractionSession(TypedDict):
    state: State
    hint_given: bool
    scores: dict[str, int | None]
    answers: list[AnswerRecord]
    total_score: int | None
    pending_after_audio: list[dict]
    audio_sequence: int
    awaiting_audio_id: str | None
    run_id: str
    ad_test_session_id: str | None
    formal_jobs: dict[str, dict]


abstraction_sessions: dict[str, AbstractionSession] = {}


def create_session(ad_test_session_id: str | None = None) -> AbstractionSession:
    return AbstractionSession(
        state="PRACTICE_AUDIO_WAIT",
        hint_given=False,
        scores={"pair1": None, "pair2": None},
        answers=[],
        total_score=None,
        pending_after_audio=[],
        audio_sequence=0,
        awaiting_audio_id=None,
        run_id=uuid4().hex,
        ad_test_session_id=ad_test_session_id,
        formal_jobs={},
    )


def initialize_session(user_id: str) -> list[dict]:
    active_session = get_active_ad_test_session(user_id) or {}
    ad_test_session_id = str(active_session.get("id") or "").strip() or None
    session = create_session(ad_test_session_id)
    abstraction_sessions[user_id] = session
    session["pending_after_audio"] = [build_start_recording_event(PRACTICE_LABEL)]
    persist_runtime_snapshot(user_id, session)
    return [queue_audio_playback(session, PRACTICE_FILES, PRACTICE_LABEL)]


def resolve_mode(state: State) -> Mode:
    if state.startswith("PRACTICE"):
        return "practice"
    if state.startswith("PAIR1"):
        return "pair1"
    return "pair2"


def resolve_label_for_state(state: State) -> str:
    return str(PAIR_CONFIG[resolve_mode(state)]["label"])


def build_play_audio_event(files: list[str], label: str, audio_id: str) -> dict:
    return {"type": "play_audio", "files": files, "label": label, "audio_id": audio_id}


def queue_audio_playback(session: AbstractionSession, files: list[str], label: str) -> dict:
    session["audio_sequence"] += 1
    audio_id = f"audio-{session['audio_sequence']}"
    session["awaiting_audio_id"] = audio_id
    return build_play_audio_event(files, label, audio_id)


def build_start_recording_event(label: str) -> dict:
    return {
        "type": "start_recording",
        "label": label,
        "timeout_seconds": TIMEOUT_SECONDS,
    }


def finalize_scores(session: AbstractionSession) -> dict:
    scores = session["scores"]
    is_pending = any(not isinstance(scores.get(mode), int) for mode in ("pair1", "pair2"))
    total_score = None if is_pending else int(scores["pair1"]) + int(scores["pair2"])
    session["total_score"] = total_score
    event = {
        "type": "task_complete",
        "label": "完成",
    }
    if is_pending:
        event["grading_pending"] = True
    return event


def build_transition(
    session: AbstractionSession,
    *,
    next_state: State,
    emit_now: list[dict],
    after_audio: list[dict] | None = None,
) -> list[dict]:
    session["state"] = next_state
    session["pending_after_audio"] = list(after_audio or [])
    return emit_now


def transition_after_practice(session: AbstractionSession, is_correct: bool) -> list[dict]:
    if is_correct:
        return build_transition(
            session,
            next_state="PRACTICE_CORRECT_WAIT",
            emit_now=[queue_audio_playback(session, PRACTICE_CORRECT_FILES, PRACTICE_LABEL)],
        )

    if session["state"] == "PRACTICE_WAIT":
        session["hint_given"] = True
        return build_transition(
            session,
            next_state="PRACTICE_HINT_WAIT",
            emit_now=[queue_audio_playback(session, PRACTICE_HINT_FILES, PRACTICE_LABEL)],
            after_audio=[build_start_recording_event(PRACTICE_LABEL)],
        )

    return build_transition(
        session,
        next_state="PRACTICE_REVEAL_WAIT",
        emit_now=[queue_audio_playback(session, PRACTICE_REVEAL_FILES, PRACTICE_LABEL)],
    )


def transition_after_pair1(session: AbstractionSession) -> list[dict]:
    return build_transition(
        session,
        next_state="PAIR2_AUDIO_WAIT",
        emit_now=[queue_audio_playback(session, PAIR2_FILES, PAIR2_LABEL)],
        after_audio=[build_start_recording_event(PAIR2_LABEL)],
    )


def complete_after_formal_submission(session: AbstractionSession) -> list[dict]:
    return build_transition(
        session,
        next_state="DONE",
        emit_now=[finalize_scores(session)],
    )


def consume_audio_done(user_id: str, audio_id: str | None) -> list[dict]:
    session = abstraction_sessions.get(user_id)
    if (
        not session
        or session["state"] == "DONE"
        or not audio_id
        or audio_id != session["awaiting_audio_id"]
    ):
        return []

    session["awaiting_audio_id"] = None

    if session["state"] == "PRACTICE_AUDIO_WAIT":
        session["state"] = "PRACTICE_WAIT"

    if session["state"] in {"PRACTICE_CORRECT_WAIT", "PRACTICE_REVEAL_WAIT"}:
        session["state"] = "PAIR1_AUDIO_WAIT"
        session["pending_after_audio"] = [build_start_recording_event(PAIR1_LABEL)]
        persist_runtime_snapshot(user_id, session)
        return [queue_audio_playback(session, PAIR1_FILES, PAIR1_LABEL)]

    if session["state"] == "PAIR1_AUDIO_WAIT":
        session["state"] = "PAIR1_WAIT"
    elif session["state"] == "PAIR2_AUDIO_WAIT":
        session["state"] = "PAIR2_WAIT"

    pending = list(session["pending_after_audio"])
    session["pending_after_audio"] = []
    persist_runtime_snapshot(user_id, session)
    return pending


def resume_session(user_id: str) -> list[dict]:
    session = abstraction_sessions.get(user_id)
    if not session:
        return []
    if session["state"] == "DONE":
        return [finalize_scores(session)]

    waiting_audio: dict[State, tuple[list[str], str]] = {
        "PRACTICE_AUDIO_WAIT": (PRACTICE_FILES, PRACTICE_LABEL),
        "PRACTICE_HINT_WAIT": (PRACTICE_HINT_FILES, PRACTICE_LABEL),
        "PRACTICE_CORRECT_WAIT": (PRACTICE_CORRECT_FILES, PRACTICE_LABEL),
        "PRACTICE_REVEAL_WAIT": (PRACTICE_REVEAL_FILES, PRACTICE_LABEL),
        "PAIR1_AUDIO_WAIT": (PAIR1_FILES, PAIR1_LABEL),
        "PAIR2_AUDIO_WAIT": (PAIR2_FILES, PAIR2_LABEL),
    }
    if session["awaiting_audio_id"]:
        files, label = waiting_audio.get(session["state"], ([], ""))
        if files:
            return [build_play_audio_event(files, label, session["awaiting_audio_id"])]

    return [build_start_recording_event(resolve_label_for_state(session["state"]))]


async def process_response(user_id: str, transcript: str) -> list[dict]:
    session = abstraction_sessions.setdefault(user_id, create_session())
    state = session["state"]

    if state == "DONE":
        return []
    if state not in {"PRACTICE_WAIT", "PRACTICE_HINT_WAIT", "PAIR1_WAIT", "PAIR2_WAIT"}:
        return []

    text = (transcript or "").strip()
    mode = resolve_mode(state)
    formal_job: dict | None = None
    if mode == "practice":
        if not text:
            record_timeout_answer(session, state)
            is_correct = False
        else:
            evaluation = await call_llm(mode, text)
            record_answer(session, state, text, evaluation)
            is_correct = bool(evaluation["is_correct"])
        events = transition_after_practice(session, is_correct)
    elif mode == "pair1":
        if not text:
            record_timeout_answer(session, state)
            session["scores"]["pair1"] = 0
        else:
            formal_job = record_formal_pending_answer(session, state, text)
        events = transition_after_pair1(session)
    else:
        if not text:
            record_timeout_answer(session, state)
            session["scores"]["pair2"] = 0
        else:
            formal_job = record_formal_pending_answer(session, state, text)
        events = complete_after_formal_submission(session)

    persist_runtime_snapshot(user_id, session)
    if session["state"] == "DONE":
        persist_result_snapshot(user_id, session)
    if formal_job and session["ad_test_session_id"]:
        schedule_formal_evaluation(
            user_id=user_id,
            session_id=session["ad_test_session_id"],
            run_id=session["run_id"],
            job=formal_job,
        )
    return events


def terminate_session(user_id: str) -> list[dict]:
    session = abstraction_sessions.get(user_id)
    if not session or session["state"] == "DONE":
        return []

    answered_modes = {answer["mode"] for answer in session["answers"]}
    for mode in ("practice", "pair1", "pair2"):
        if mode not in answered_modes:
            record_skipped_answer(session, mode)
    for mode in ("pair1", "pair2"):
        if session["scores"][mode] is None:
            session["scores"][mode] = 0

    session["state"] = "DONE"
    session["pending_after_audio"] = []
    session["awaiting_audio_id"] = None
    for job in session["formal_jobs"].values():
        if job.get("status") == "pending":
            job["status"] = "discarded"
            for answer in session["answers"]:
                if answer["job_id"] != job.get("jobId"):
                    continue
                answer.update(
                    {
                        "verdict": "F",
                        "answer_type": "skipped",
                        "is_correct": False,
                        "evaluation_source": "terminated",
                        "llm_raw_output": None,
                        "scoring_reason": "操作员终止当前题目。",
                        "grading_status": "skipped",
                    }
                )
    complete = finalize_scores(session)
    complete["terminated"] = True
    persist_runtime_snapshot(user_id, session)
    persist_result_snapshot(user_id, session)
    return [complete]


def record_answer(
    session: AbstractionSession,
    state: State,
    text: str,
    evaluation: dict[str, object],
) -> None:
    mode = resolve_mode(state)
    answer_type = str(evaluation.get("answer_type") or "wrong")
    is_correct = bool(evaluation.get("is_correct"))
    session["answers"].append(
        {
            "state": state,
            "mode": mode,
            "attempt": 2 if state == "PRACTICE_HINT_WAIT" else 1,
            "label": resolve_label_for_state(state),
            "text": text,
            "verdict": str(evaluation.get("verdict") or ("T" if is_correct else "F")),
            "answer_type": answer_type if answer_type in VALID_ANSWER_TYPES else "wrong",
            "is_correct": is_correct,
            "hint_given": mode == "practice" and session["hint_given"],
            "evaluation_source": str(evaluation.get("evaluation_source") or "unknown"),
            "llm_raw_output": (
                str(evaluation.get("llm_raw_output"))
                if evaluation.get("llm_raw_output") is not None
                else None
            ),
            "scoring_reason": (
                str(evaluation.get("reason"))
                if evaluation.get("reason") is not None
                else None
            ),
            "job_id": None,
            "grading_status": "settled",
        }
    )


def record_timeout_answer(session: AbstractionSession, state: State) -> None:
    session["answers"].append(
        {
            "state": state,
            "mode": resolve_mode(state),
            "attempt": 2 if state == "PRACTICE_HINT_WAIT" else 1,
            "label": resolve_label_for_state(state),
            "text": "",
            "verdict": "F",
            "answer_type": "timeout",
            "is_correct": False,
            "hint_given": resolve_mode(state) == "practice" and session["hint_given"],
            "evaluation_source": "timeout",
            "llm_raw_output": None,
            "scoring_reason": "未检测到有效作答。",
            "job_id": None,
            "grading_status": "timeout",
        }
    )


def record_skipped_answer(session: AbstractionSession, mode: Mode) -> None:
    state: State = {
        "practice": "PRACTICE_WAIT",
        "pair1": "PAIR1_WAIT",
        "pair2": "PAIR2_WAIT",
    }[mode]
    session["answers"].append(
        {
            "state": state,
            "mode": mode,
            "attempt": 1,
            "label": resolve_label_for_state(state),
            "text": "",
            "verdict": "F",
            "answer_type": "skipped",
            "is_correct": False,
            "hint_given": mode == "practice" and session["hint_given"],
            "evaluation_source": "terminated",
            "llm_raw_output": None,
            "scoring_reason": "操作员终止当前题目。",
            "job_id": None,
            "grading_status": "skipped",
        }
    )


def record_formal_pending_answer(
    session: AbstractionSession,
    state: State,
    text: str,
) -> dict:
    mode = resolve_mode(state)
    job = {
        "jobId": uuid4().hex,
        "mode": mode,
        "attempt": 1,
        "transcript": text,
        "status": "pending",
    }
    session["formal_jobs"][mode] = job
    session["answers"].append(
        {
            "state": state,
            "mode": mode,
            "attempt": 1,
            "label": resolve_label_for_state(state),
            "text": text,
            "verdict": None,
            "answer_type": "pending",
            "is_correct": None,
            "hint_given": False,
            "evaluation_source": "pending",
            "llm_raw_output": None,
            "scoring_reason": None,
            "job_id": str(job["jobId"]),
            "grading_status": "pending",
        }
    )
    return job


def grading_status(session: AbstractionSession) -> str:
    if any(job.get("status") == "pending" for job in session["formal_jobs"].values()):
        return "pending"
    if any(answer.get("grading_status") == "skipped" for answer in session["answers"]):
        return "terminated"
    if all(isinstance(session["scores"].get(mode), int) for mode in ("pair1", "pair2")):
        return "complete"
    return "pending"


def schedule_formal_evaluation(
    *,
    user_id: str,
    session_id: str,
    run_id: str,
    job: dict,
) -> None:
    asyncio.create_task(
        evaluate_formal_job(
            user_id=user_id,
            session_id=session_id,
            run_id=run_id,
            job_id=str(job["jobId"]),
            mode=str(job["mode"]),
            transcript=str(job["transcript"]),
        )
    )


async def evaluate_formal_job(
    *,
    user_id: str,
    session_id: str,
    run_id: str,
    job_id: str,
    mode: str,
    transcript: str,
) -> None:
    if mode not in {"pair1", "pair2"}:
        return
    evaluation = await call_llm(mode, transcript)
    outcome = settle_stage9_formal_job(
        user_id,
        session_id,
        run_id,
        job_id,
        mode,
        evaluation,
    )
    if outcome != "settled":
        return

    session = abstraction_sessions.get(user_id)
    if (
        not session
        or session["run_id"] != run_id
        or session["ad_test_session_id"] != session_id
    ):
        return

    job = session["formal_jobs"].get(mode)
    if not job or job.get("jobId") != job_id or job.get("status") != "pending":
        return

    verdict = "T" if evaluation.get("verdict") == "T" else "F"
    is_correct = verdict == "T"
    answer = next(
        (
            item
            for item in session["answers"]
            if item["job_id"] == job_id and item["mode"] == mode
        ),
        None,
    )
    if not answer:
        return
    answer_type = str(evaluation.get("answer_type") or "wrong")
    answer.update(
        {
            "verdict": verdict,
            "is_correct": is_correct,
            "answer_type": answer_type if answer_type in VALID_ANSWER_TYPES else "wrong",
            "evaluation_source": str(evaluation.get("evaluation_source") or "unknown"),
            "llm_raw_output": (
                str(evaluation.get("llm_raw_output"))
                if evaluation.get("llm_raw_output") is not None
                else None
            ),
            "scoring_reason": (
                str(evaluation.get("reason")) if evaluation.get("reason") is not None else None
            ),
            "grading_status": "settled",
        }
    )
    job["status"] = "settled"
    job["verdict"] = verdict
    session["scores"][mode] = int(is_correct)
    if grading_status(session) == "complete":
        session["total_score"] = int(session["scores"]["pair1"]) + int(session["scores"]["pair2"])


async def recover_pending_formal_jobs() -> int:
    pending_jobs = list_pending_stage9_formal_jobs()
    for snapshot in pending_jobs:
        schedule_formal_evaluation(
            user_id=str(snapshot["operator_user_id"]),
            session_id=str(snapshot["session_id"]),
            run_id=str(snapshot["run_id"]),
            job={
                "jobId": str(snapshot["job_id"]),
                "mode": str(snapshot["mode"]),
                "transcript": str(snapshot["transcript"]),
            },
        )
    return len(pending_jobs)


def persist_runtime_snapshot(user_id: str, session: AbstractionSession) -> None:
    merge_ad_test_runtime_fields(
        user_id,
        {
            "task9": {
                "state": session["state"],
                "hint_given": session["hint_given"],
                "scores": session["scores"],
                "answers": session["answers"],
                "total_score": session["total_score"],
                "runId": session["run_id"],
                "formalJobs": session["formal_jobs"],
                "gradingStatus": grading_status(session),
            }
        },
        session_id=session["ad_test_session_id"],
    )


def persist_result_snapshot(user_id: str, session: AbstractionSession) -> None:
    merge_ad_test_stage_result_fields(
        user_id,
        9,
        {
            "score": session["total_score"],
            "maxScore": 2,
            "scoringVersion": "stage9-llm-v2",
            "items": [
                build_mode_result(session, "pair1", 1, "锤子和螺丝刀"),
                build_mode_result(session, "pair2", 2, "火柴和台灯"),
            ],
            "answers": session["answers"],
            "hintGiven": session["hint_given"],
            "totalScore": session["total_score"],
            "runId": session["run_id"],
            "gradingStatus": grading_status(session),
            "pendingFormalJobs": [
                job["jobId"]
                for job in session["formal_jobs"].values()
                if job.get("status") == "pending"
            ],
        },
        session_id=session["ad_test_session_id"],
        track_hint="trackA",
    )


def build_mode_result(
    session: AbstractionSession,
    mode: Mode,
    index: int,
    label: str,
) -> dict:
    attempts = [item for item in session["answers"] if item["mode"] == mode]
    raw_score = session["scores"].get(mode)
    score = int(raw_score) if isinstance(raw_score, int) else None
    return {
        "index": index,
        "label": label,
        "acceptedAnswers": list(PAIR_CONFIG[mode]["accepted"]),
        "attempts": attempts,
        "isCorrect": score == 1 if score is not None else None,
        "score": score,
        "gradingStatus": "complete" if score is not None else "pending",
    }


async def call_llm(mode: Mode, transcript: str) -> dict[str, object]:
    from app.core.config import ARK_API_KEY, ARK_BASE_URL, ARK_MODEL

    if not ARK_API_KEY or not ARK_MODEL:
        return evaluate_transcript_locally(mode, transcript)

    import httpx

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(
                f"{ARK_BASE_URL}/chat/completions",
                headers={
                    "Authorization": f"Bearer {ARK_API_KEY}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": ARK_MODEL,
                    "messages": [
                        {"role": "system", "content": LLM_VERDICT_PROMPTS[mode]},
                        {"role": "user", "content": transcript},
                    ],
                    "temperature": 0,
                    "max_tokens": 1,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        verdict = parse_llm_verdict(content)
        return {
            "verdict": verdict,
            "is_correct": verdict == "T",
            "answer_type": "correct" if verdict == "T" else "wrong",
            "evaluation_source": "llm",
            "llm_raw_output": content,
            "reason": None,
        }
    except Exception:
        print("[abstraction] LLM failed, fallback to local rules")
        return evaluate_transcript_locally(mode, transcript)


def parse_llm_verdict(content: str) -> Literal["T", "F"]:
    verdict = (content or "").strip()
    if verdict not in {"T", "F"}:
        raise ValueError(f"invalid stage9 verdict: {verdict!r}")
    return verdict


def evaluate_transcript_locally(mode: Mode, transcript: str) -> dict[str, object]:
    normalized = normalize_text(transcript)
    config = PAIR_CONFIG[mode]

    if is_negated_or_prompt_echo(mode, normalized):
        return {
            "verdict": "F",
            "is_correct": False,
            "answer_type": "wrong",
            "evaluation_source": "local_rule",
            "llm_raw_output": None,
            "reason": "回答是否定、问句或题干回声。",
        }
    if contains_any(normalized, config["accepted"]):
        return {
            "verdict": "T",
            "is_correct": True,
            "answer_type": "correct",
            "evaluation_source": "local_rule",
            "llm_raw_output": None,
            "reason": "命中本地可接受抽象类别。",
        }
    if contains_any(normalized, config["too_concrete"]):
        return {
            "verdict": "F",
            "is_correct": False,
            "answer_type": "too_concrete",
            "evaluation_source": "local_rule",
            "llm_raw_output": None,
            "reason": "命中本地过于具体答案类别。",
        }
    if contains_any(normalized, config["explicit_wrong"]):
        return {
            "verdict": "F",
            "is_correct": False,
            "answer_type": "wrong",
            "evaluation_source": "local_rule",
            "llm_raw_output": None,
            "reason": "命中本地明确错误答案。",
        }
    return {
        "verdict": "F",
        "is_correct": False,
        "answer_type": "wrong",
        "evaluation_source": "local_rule",
        "llm_raw_output": None,
        "reason": "未命中本地可接受答案。",
    }


def normalize_text(text: str) -> str:
    return re.sub(r"\s+", "", (text or "").strip().lower())


def is_negated_or_prompt_echo(mode: Mode, text: str) -> bool:
    if not text:
        return True
    if any(marker in text for marker in ("不是", "不属于", "并非", "不算", "不像")):
        return True
    if "?" in text or "？" in text:
        return True
    if any(
        marker in text
        for marker in ("哪一类", "哪个类别", "什么类别", "共同点", "告诉我", "请回答")
    ):
        return True
    pair_words = {
        "practice": ("桔子", "香蕉"),
        "pair1": ("锤子", "螺丝刀"),
        "pair2": ("火柴", "台灯"),
    }[mode]
    return all(word in text for word in pair_words)


def contains_any(text: str, candidates: object) -> bool:
    if not isinstance(candidates, list):
        return False
    return any(str(candidate) and str(candidate) in text for candidate in candidates)
