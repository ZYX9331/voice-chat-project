"""
Stage 9 abstraction task state machine.

The frontend only coordinates SSE, audio playback, and ASR text upload.
This module owns question flow, LLM grading, and persistence snapshots.
"""

from __future__ import annotations

import json
import re
from typing import Literal, TypedDict

from app.features.ad_test.service import (
    merge_ad_test_runtime_fields,
    merge_ad_test_stage_result_fields,
)

AnswerType = Literal["correct", "too_concrete", "wrong", "timeout"]
Mode = Literal["practice", "pair1", "pair2"]
State = Literal[
    "PRACTICE_WAIT",
    "PRACTICE_HINT_WAIT",
    "PAIR1_WAIT",
    "PAIR1_HINT_WAIT",
    "PAIR2_WAIT",
    "PAIR2_HINT_WAIT",
    "DONE",
]

PRACTICE_LABEL = "练习题：桔子和香蕉"
PAIR1_LABEL = "题目 1：钥匙和螺丝刀"
PAIR2_LABEL = "题目 2：火柴和台灯"
TIMEOUT_SECONDS = 30

INTRO_FILES = ["09-abstraction-example-intro.mp3", "09-abstraction-question-1.mp3"]
REVEAL_AND_PAIR1_FILES = ["09-abstraction-example-reveal.mp3", "09-abstraction-question-2.mp3"]
PAIR1_FILES = ["09-abstraction-question-2.mp3"]
PAIR2_FILES = ["09-abstraction-question-3.mp3"]
HINT_FILES = ["09-abstraction-hint.mp3"]

VALID_ANSWER_TYPES = {"correct", "too_concrete", "wrong"}

PAIR_CONFIG: dict[Mode, dict[str, object]] = {
    "practice": {
        "label": PRACTICE_LABEL,
        "accepted": ["水果"],
        "too_concrete": ["吃的", "能吃", "甜的", "黄色", "黄的", "植物"],
        "explicit_wrong": [],
    },
    "pair1": {
        "label": PAIR1_LABEL,
        "accepted": ["工具", "用具", "五金工具", "修理工具", "工作工具"],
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

LLM_SYSTEM_PROMPT = """你是 MoCA 抽象思维任务的评分助手。

你会收到一个 JSON：
{
  "mode": "practice" | "pair1" | "pair2",
  "audio_transcript": "患者回答原文",
  "hint_given": true | false
}

请严格按以下规则判断：
1. 只输出本次所需段落，顺序固定为：
<report_facing>...</report_facing>
2. report_facing 内必须是合法 JSON：
{"is_correct": bool, "answer_type": "correct" | "too_concrete" | "wrong"}
3. practice：桔子和香蕉，共同类别正确答案是“水果”或同义表达。
4. pair1：钥匙和螺丝刀，共同类别正确答案是“工具/用具/五金工具/修理工具/工作工具”等抽象类别。
5. pair2：火柴和台灯，共同类别正确答案是“光/照明/光源/照明工具/发光的东西”等抽象类别。
6. 只要回答停留在具体特征、用途、材质、颜色、热量等层面，归类为 too_concrete。
7. 其他不正确回答归类为 wrong。
"""

PAIR_PROMPT_CONTEXT: dict[Mode, dict[str, object]] = {
    "practice": {
        "pair_words": ["橘子", "香蕉"],
        "spoken_prompt": "我告诉您两个词语。请告诉我，它们属于哪一类。",
        "hint_prompt": "如果患者回答太具体，请再请他概括成更共同的类别。",
    },
    "pair1": {
        "pair_words": ["钥匙", "螺丝刀"],
        "spoken_prompt": "我告诉您两个词语。请告诉我，它们属于哪一类。",
        "hint_prompt": "如果患者回答太具体，请再请他概括成更共同的类别。",
    },
    "pair2": {
        "pair_words": ["火柴", "台灯"],
        "spoken_prompt": "我告诉您两个词语。请告诉我，它们属于哪一类。",
        "hint_prompt": "如果患者回答太具体，请再请他概括成更共同的类别。",
    },
}

LLM_SYSTEM_PROMPT = """你是 MoCA 抽象思维任务的评分助手。
你会收到一个 JSON:{
  "mode": "practice" | "pair1" | "pair2",
  "pair_words": ["本题两个词语"],
  "spoken_prompt": "考官原始提示语",
  "hint_prompt": "需要更概括时的追问提示语，可能为 null",
  "audio_transcript": "患者回答原文",
  "hint_given": true | false
}

请严格按以下规则判断：
1. spoken_prompt 和 hint_prompt 只是题目上下文，不是患者答案；如果患者只是复述“它们属于哪一类”“更概括一点”之类提示语，不算正确答案。
2. report_facing 内必须是合法 JSON：{"is_correct": bool, "answer_type": "correct" | "too_concrete" | "wrong"}。
3. practice 的正确共同类别是“水果”或同义表达。
4. pair1 的正确共同类别是“工具/用具/五金工具/修理工具/工作工具”等抽象类别。
5. pair2 的正确共同类别是“光/照明/光源/照明工具/发光的东西”等抽象类别。
6. 如果回答停留在具体特征、用途、材质、颜色、冷热等层面，归类为 too_concrete。
7. 其他不正确回答归类为 wrong。
8. 只输出 <report_facing>...</report_facing>，不要输出其他文字。
"""


class AnswerRecord(TypedDict):
    state: State
    mode: Mode
    label: str
    text: str
    answer_type: AnswerType
    is_correct: bool
    hint_given: bool


class AbstractionSession(TypedDict):
    state: State
    hint_given: bool
    scores: dict[str, int | None]
    answers: list[AnswerRecord]
    total_score: int | None
    pending_after_audio: list[dict]


abstraction_sessions: dict[str, AbstractionSession] = {}


def create_session() -> AbstractionSession:
    return AbstractionSession(
        state="PRACTICE_WAIT",
        hint_given=False,
        scores={"pair1": None, "pair2": None},
        answers=[],
        total_score=None,
        pending_after_audio=[],
    )


def initialize_session(user_id: str) -> list[dict]:
    session = create_session()
    abstraction_sessions[user_id] = session
    session["pending_after_audio"] = [build_start_recording_event(PRACTICE_LABEL)]
    persist_runtime_snapshot(user_id, session)
    return [build_play_audio_event(INTRO_FILES, PRACTICE_LABEL)]


def resolve_mode(state: State) -> Mode:
    if state.startswith("PRACTICE"):
        return "practice"
    if state.startswith("PAIR1"):
        return "pair1"
    return "pair2"


def resolve_label_for_state(state: State) -> str:
    return str(PAIR_CONFIG[resolve_mode(state)]["label"])


def build_play_audio_event(files: list[str], label: str) -> dict:
    return {"type": "play_audio", "files": files, "label": label}


def build_start_recording_event(label: str) -> dict:
    return {
        "type": "start_recording",
        "label": label,
        "timeout_seconds": TIMEOUT_SECONDS,
    }


def finalize_scores(session: AbstractionSession) -> dict:
    total_score = sum(value for value in session["scores"].values() if isinstance(value, int))
    session["total_score"] = total_score
    return {
        "type": "task_complete",
        "scores": session["scores"],
        "total_score": total_score,
        "label": "完成",
    }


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


def transition_after_correct(session: AbstractionSession, mode: Mode) -> list[dict]:
    if mode == "practice":
        return build_transition(
            session,
            next_state="PAIR1_WAIT",
            emit_now=[build_play_audio_event(PAIR1_FILES, PAIR1_LABEL)],
            after_audio=[build_start_recording_event(PAIR1_LABEL)],
        )
    if mode == "pair1":
        session["scores"]["pair1"] = 1
        return build_transition(
            session,
            next_state="PAIR2_WAIT",
            emit_now=[build_play_audio_event(PAIR2_FILES, PAIR2_LABEL)],
            after_audio=[build_start_recording_event(PAIR2_LABEL)],
        )

    session["scores"]["pair2"] = 1
    return build_transition(
        session,
        next_state="DONE",
        emit_now=[finalize_scores(session)],
    )


def transition_after_incorrect(session: AbstractionSession, mode: Mode) -> list[dict]:
    if not session["hint_given"]:
        session["hint_given"] = True
        next_state: State
        label: str
        if mode == "practice":
            next_state = "PRACTICE_HINT_WAIT"
            label = PRACTICE_LABEL
        elif mode == "pair1":
            next_state = "PAIR1_HINT_WAIT"
            label = PAIR1_LABEL
        else:
            next_state = "PAIR2_HINT_WAIT"
            label = PAIR2_LABEL
        return build_transition(
            session,
            next_state=next_state,
            emit_now=[build_play_audio_event(HINT_FILES, label)],
            after_audio=[build_start_recording_event(label)],
        )

    if mode == "practice":
        return build_transition(
            session,
            next_state="PAIR1_WAIT",
            emit_now=[build_play_audio_event(REVEAL_AND_PAIR1_FILES, PAIR1_LABEL)],
            after_audio=[build_start_recording_event(PAIR1_LABEL)],
        )
    if mode == "pair1":
        session["scores"]["pair1"] = 0
        return build_transition(
            session,
            next_state="PAIR2_WAIT",
            emit_now=[build_play_audio_event(PAIR2_FILES, PAIR2_LABEL)],
            after_audio=[build_start_recording_event(PAIR2_LABEL)],
        )

    session["scores"]["pair2"] = 0
    return build_transition(
        session,
        next_state="DONE",
        emit_now=[finalize_scores(session)],
    )


def transition_after_timeout(session: AbstractionSession, state: State) -> list[dict]:
    if state == "PRACTICE_WAIT" or state == "PRACTICE_HINT_WAIT":
        return build_transition(
            session,
            next_state="PAIR1_WAIT",
            emit_now=[build_play_audio_event(REVEAL_AND_PAIR1_FILES, PAIR1_LABEL)],
            after_audio=[build_start_recording_event(PAIR1_LABEL)],
        )
    if state == "PAIR1_WAIT" or state == "PAIR1_HINT_WAIT":
        session["scores"]["pair1"] = 0
        return build_transition(
            session,
            next_state="PAIR2_WAIT",
            emit_now=[build_play_audio_event(PAIR2_FILES, PAIR2_LABEL)],
            after_audio=[build_start_recording_event(PAIR2_LABEL)],
        )

    session["scores"]["pair2"] = 0
    return build_transition(
        session,
        next_state="DONE",
        emit_now=[finalize_scores(session)],
    )


def consume_audio_done(user_id: str) -> list[dict]:
    session = abstraction_sessions.get(user_id)
    if not session or session["state"] == "DONE":
        return []
    pending = list(session["pending_after_audio"])
    session["pending_after_audio"] = []
    return pending


async def process_response(user_id: str, transcript: str) -> list[dict]:
    session = abstraction_sessions.setdefault(user_id, create_session())
    state = session["state"]

    if state == "DONE":
        return []

    text = (transcript or "").strip()
    if not text:
        record_timeout_answer(session, state)
        events = transition_after_timeout(session, state)
        persist_runtime_snapshot(user_id, session)
        if session["state"] == "DONE":
            persist_result_snapshot(user_id, session)
        return events

    mode = resolve_mode(state)
    evaluation = await call_llm(mode, text, session["hint_given"])
    record_answer(session, state, text, evaluation)

    if evaluation["is_correct"]:
        events = transition_after_correct(session, mode)
    else:
        events = transition_after_incorrect(session, mode)

    persist_runtime_snapshot(user_id, session)
    if session["state"] == "DONE":
        persist_result_snapshot(user_id, session)
    return events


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
            "label": resolve_label_for_state(state),
            "text": text,
            "answer_type": answer_type if answer_type in VALID_ANSWER_TYPES else "wrong",
            "is_correct": is_correct,
            "hint_given": session["hint_given"],
        }
    )


def record_timeout_answer(session: AbstractionSession, state: State) -> None:
    session["answers"].append(
        {
            "state": state,
            "mode": resolve_mode(state),
            "label": resolve_label_for_state(state),
            "text": "",
            "answer_type": "timeout",
            "is_correct": False,
            "hint_given": session["hint_given"],
        }
    )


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
            }
        },
    )


def persist_result_snapshot(user_id: str, session: AbstractionSession) -> None:
    merge_ad_test_stage_result_fields(
        user_id,
        9,
        {
            "score": int(session["total_score"] or 0),
            "maxScore": 2,
            "scoringVersion": "stage9-llm-v1",
            "example": build_mode_result(session, "practice", 0, "桔子和香蕉"),
            "items": [
                build_mode_result(session, "pair1", 1, "钥匙和螺丝刀"),
                build_mode_result(session, "pair2", 2, "火柴和台灯"),
            ],
            "answers": session["answers"],
            "hintGiven": session["hint_given"],
            "totalScore": session["total_score"],
        },
        track_hint="trackA",
    )


def build_mode_result(
    session: AbstractionSession,
    mode: Mode,
    index: int,
    label: str,
) -> dict:
    attempts = [item for item in session["answers"] if item["mode"] == mode]
    score = 0
    if mode == "pair1":
        score = 1 if session["scores"]["pair1"] == 1 else 0
    elif mode == "pair2":
        score = 1 if session["scores"]["pair2"] == 1 else 0
    return {
        "index": index,
        "label": label,
        "acceptedAnswers": list(PAIR_CONFIG[mode]["accepted"]),
        "attempts": attempts,
        "isCorrect": any(item["is_correct"] for item in attempts),
        "score": score,
    }


async def call_llm(mode: Mode, transcript: str, hint_given: bool) -> dict[str, object]:
    from app.core.config import ARK_API_KEY, ARK_BASE_URL, ARK_MODEL

    if not ARK_API_KEY or not ARK_MODEL:
        return evaluate_transcript_locally(mode, transcript)

    import httpx

    prompt_context = PAIR_PROMPT_CONTEXT[mode]
    payload = json.dumps(
        {
            "mode": mode,
            "pair_words": prompt_context["pair_words"],
            "spoken_prompt": prompt_context["spoken_prompt"],
            "hint_prompt": prompt_context["hint_prompt"] if hint_given else None,
            "audio_transcript": transcript,
            "hint_given": hint_given,
        },
        ensure_ascii=False,
    )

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
                        {"role": "system", "content": LLM_SYSTEM_PROMPT},
                        {"role": "user", "content": payload},
                    ],
                    "temperature": 0,
                    "max_tokens": 256,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        result = parse_llm_result(content)
        if result["answer_type"] not in VALID_ANSWER_TYPES:
            raise ValueError(f"invalid answer_type: {result['answer_type']}")
        result["is_correct"] = result["answer_type"] == "correct"
        return result
    except Exception as exc:
        print(f"[abstraction] LLM failed, fallback to local rules: {exc}")
        return evaluate_transcript_locally(mode, transcript)


def parse_llm_result(content: str) -> dict[str, object]:
    if "<report_facing>" in content:
        match = re.search(r"<report_facing>\s*(\{.*?\})\s*</report_facing>", content, re.S)
        json_text = match.group(1) if match else content
    else:
        json_text = content

    payload = json.loads(json_text.strip())
    answer_type = str(payload.get("answer_type") or "wrong")
    return {
        "is_correct": bool(payload.get("is_correct")),
        "answer_type": answer_type if answer_type in VALID_ANSWER_TYPES else "wrong",
    }


def evaluate_transcript_locally(mode: Mode, transcript: str) -> dict[str, object]:
    normalized = normalize_text(transcript)
    config = PAIR_CONFIG[mode]

    if contains_any(normalized, config["accepted"]):
        return {"is_correct": True, "answer_type": "correct"}
    if contains_any(normalized, config["too_concrete"]):
        return {"is_correct": False, "answer_type": "too_concrete"}
    if contains_any(normalized, config["explicit_wrong"]):
        return {"is_correct": False, "answer_type": "wrong"}
    return {"is_correct": False, "answer_type": "wrong"}


def normalize_text(text: str) -> str:
    return re.sub(r"\s+", "", (text or "").strip().lower())


def contains_any(text: str, candidates: object) -> bool:
    if not isinstance(candidates, list):
        return False
    return any(str(candidate) and str(candidate) in text for candidate in candidates)
