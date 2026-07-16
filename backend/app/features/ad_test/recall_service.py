"""
Stage 10 delayed recall + MIS state machine.

Uses regular non-streaming ASR uploads per segment and SSE for flow control.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Literal, TypedDict

from app.core.config import ASSESSMENT_BANKS_DIR
from app.features.ad_test.service import (
    get_active_ad_test_session,
    merge_ad_test_runtime_fields,
    merge_ad_test_stage_result_fields,
)

Phase = Literal["free_recall", "cued_recall", "done"]
Step = Literal["category", "multiple_choice"]

CUED_TIMEOUT_SECONDS = 15
FREE_RECALL_LABEL = "自由回忆"
MIS_INTRO_LABEL = "线索提示"

WORD_CONFIG = [
    {
        "target": "腿",
        "cue_key": "p1",
        "aliases": ["腿"],
        "category_file": "10-mis-leg-category.mp3",
        "mc_file": "10-mis-leg-mc.mp3",
        "mc_alt_file": "10-mis-leg-mc-alt.mp3",
        "category_hint": "身体的一部分",
        "mc_options": ["手掌", "腿", "面孔"],
        "mc_alt_options": ["肩膀", "腿", "鼻子"],
    },
    {
        "target": "棉布",
        "cue_key": "p2",
        "aliases": ["棉布", "布"],
        "category_file": "10-mis-cotton-category.mp3",
        "mc_file": "10-mis-cotton-mc.mp3",
        "mc_alt_file": "10-mis-cotton-mc-alt.mp3",
        "category_hint": "一种纺织品",
        "mc_options": ["丝绸", "棉布", "尼龙"],
        "mc_alt_options": ["天鹅绒", "棉布", "牛仔布"],
    },
    {
        "target": "学校",
        "cue_key": "p3",
        "aliases": ["学校"],
        "category_file": "10-mis-school-category.mp3",
        "mc_file": "10-mis-school-mc.mp3",
        "mc_alt_file": "10-mis-school-mc-alt.mp3",
        "category_hint": "一种建筑",
        "mc_options": ["学校", "医院", "图书馆"],
        "mc_alt_options": ["教堂", "学校", "商店"],
    },
    {
        "target": "西红柿",
        "cue_key": "p4",
        "aliases": ["西红柿", "番茄"],
        "category_file": "10-mis-tomato-category.mp3",
        "mc_file": "10-mis-tomato-mc.mp3",
        "mc_alt_file": "10-mis-tomato-mc-alt.mp3",
        "category_hint": "一种食物",
        "mc_options": ["西红柿", "土豆", "胡萝卜"],
        "mc_alt_options": ["黄瓜", "西红柿", "芹菜"],
    },
    {
        "target": "白色",
        "cue_key": "p5",
        "aliases": ["白色", "白"],
        "category_file": "10-mis-white-category.mp3",
        "mc_file": "10-mis-white-mc.mp3",
        "mc_alt_file": "10-mis-white-mc-alt.mp3",
        "category_hint": "颜色",
        "mc_options": ["紫色", "白色", "绿色"],
        "mc_alt_options": ["黄色", "白色", "红色"],
    },
]

WORD_INDEX = {item["target"]: item for item in WORD_CONFIG}
_AUDIO_DIR = ASSESSMENT_BANKS_DIR / "moca-8.3-mandarin" / "assets" / "tts-audio"
_AUDIO_FILES = {
    "stage10_delayed_recall": "10-delayed-recall.mp3",
    "stage10_mis_intro": "10-mis-intro.mp3",
    "stage10_p1_category": "10-mis-leg-category.mp3",
    "stage10_p1_mc": "10-mis-leg-mc.mp3",
    "stage10_p1_mc_alt": "10-mis-leg-mc-alt.mp3",
    "stage10_p2_category": "10-mis-cotton-category.mp3",
    "stage10_p2_mc": "10-mis-cotton-mc.mp3",
    "stage10_p2_mc_alt": "10-mis-cotton-mc-alt.mp3",
    "stage10_p3_category": "10-mis-school-category.mp3",
    "stage10_p3_mc": "10-mis-school-mc.mp3",
    "stage10_p3_mc_alt": "10-mis-school-mc-alt.mp3",
    "stage10_p4_category": "10-mis-tomato-category.mp3",
    "stage10_p4_mc": "10-mis-tomato-mc.mp3",
    "stage10_p4_mc_alt": "10-mis-tomato-mc-alt.mp3",
    "stage10_p5_category": "10-mis-white-category.mp3",
    "stage10_p5_mc": "10-mis-white-mc.mp3",
    "stage10_p5_mc_alt": "10-mis-white-mc-alt.mp3",
}

class TranscriptEntry(TypedDict):
    phase: Phase
    step: str
    text: str
    evaluation_source: str
    llm_raw_output: str | None
    matched_words: list[str]
    target_word: str | None
    is_correct: bool | None
    review_required: bool
    review_reason: str | None


FREE_RECALL_PROMPT = """仅返回 <report_facing> JSON。输入含 target_words、aliases、text、already_recalled。仅列出 text 中新说出的精确目标词或 aliases 明确别名；排除 already_recalled，不做语义推断。近音或不确定文本不计入并设 review_required=true。格式：{"newly_recalled":[],"review_required":false}。"""

CUED_RECALL_PROMPT = """仅返回 <report_facing> JSON。输入含 target_word、aliases、category_hint 或 options、text。category 仅目标词或明确别名为 true；options 存在时仅明确选择唯一正确选项的文字或序号为 true。复述题干、完整或多个选项、类别名、流程语均为 false，即使含目标词。近音或不确定文本为 false 且 review_required=true。格式：{"is_correct":false,"review_required":false}。"""


class RecallSession(TypedDict):
    phase: Phase
    target_words: list[str]
    free_recalled: list[str]
    cued_sequence: list[str]
    cued_current_index: int
    cued_current_step: Step
    category_cued: list[str]
    mc_cued: list[str]
    not_recalled: list[str]
    alternate_cues_needed: list[str]
    free_score: int | None
    mis_total: int | None
    transcripts: list[TranscriptEntry]
    pending_after_audio: list[dict]
    awaiting_audio_id: str | None
    awaiting_audio_key: str | None


recall_sessions: dict[str, RecallSession] = {}


def create_session(alternate_cues_needed: list[str], target_words: list[str]) -> RecallSession:
    return RecallSession(
        phase="free_recall",
        target_words=target_words,
        free_recalled=[],
        cued_sequence=[],
        cued_current_index=0,
        cued_current_step="category",
        category_cued=[],
        mc_cued=[],
        not_recalled=[],
        alternate_cues_needed=alternate_cues_needed,
        free_score=None,
        mis_total=None,
        transcripts=[],
        pending_after_audio=[],
        awaiting_audio_id=None,
        awaiting_audio_key=None,
    )


def initialize_session(user_id: str) -> list[dict]:
    alternate_cues_needed = compute_alternate_cues_needed(user_id)
    target_words = get_target_words_from_session(user_id)
    session = create_session(alternate_cues_needed, target_words)
    recall_sessions[user_id] = session
    session["pending_after_audio"] = [
        {"type": "show_stop_button"},
        build_start_recording_event("free_recall"),
    ]
    event = issue_play_audio_event(session, "stage10_delayed_recall", "free_recall")
    persist_runtime_snapshot(user_id, session)
    return [event]


def consume_audio_done(user_id: str, audio_id: str | None) -> list[dict]:
    session = recall_sessions.get(user_id)
    if (
        not session
        or session["phase"] == "done"
        or not audio_id
        or audio_id != session["awaiting_audio_id"]
    ):
        return []
    session["awaiting_audio_id"] = None
    session["awaiting_audio_key"] = None
    events = list(session["pending_after_audio"])
    session["pending_after_audio"] = []
    if len(events) == 1 and events[0].get("type") == "play_category":
        events = start_category_prompt(session, str(events[0].get("word") or ""))
    persist_runtime_snapshot(user_id, session)
    return events


async def process_segment(user_id: str, transcript: str) -> list[dict]:
    session = recall_sessions.get(user_id)
    if not session or session["phase"] == "done":
        return []

    text = (transcript or "").strip()
    current_step = "free_recall" if session["phase"] == "free_recall" else session["cued_current_step"]
    transcript_entry: TranscriptEntry = {
        "phase": session["phase"],
        "step": str(current_step),
        "text": text,
        "evaluation_source": "not_scored",
        "llm_raw_output": None,
        "matched_words": [],
        "target_word": None,
        "is_correct": None,
        "review_required": False,
        "review_reason": None,
    }
    session["transcripts"].append(transcript_entry)

    if session["phase"] == "free_recall":
        match_result = await match_free_recall(text, session["free_recalled"], session["target_words"])
        newly_recalled = match_result["newly_recalled"]
        transcript_entry["evaluation_source"] = str(match_result["evaluation_source"])
        transcript_entry["llm_raw_output"] = (
            str(match_result["llm_raw_output"])
            if match_result["llm_raw_output"] is not None
            else None
        )
        transcript_entry["matched_words"] = list(newly_recalled)
        transcript_entry["review_required"] = bool(match_result.get("review_required"))
        transcript_entry["review_reason"] = (
            str(match_result.get("review_reason"))
            if match_result.get("review_reason") is not None
            else None
        )
        for word in newly_recalled:
            if word not in session["free_recalled"]:
                session["free_recalled"].append(word)
        persist_runtime_snapshot(user_id, session)
        return [build_start_recording_event("free_recall")]

    return await process_cued_segment(user_id, session, text)


async def process_stop(user_id: str) -> list[dict]:
    session = recall_sessions.get(user_id)
    if not session or session["phase"] == "done":
        return []
    if session["phase"] == "free_recall":
        return finish_free_recall(user_id, session)

    current_word = get_current_word(session)
    if not current_word:
        return finalize_done(user_id, session)
    if session["cued_current_step"] == "category":
        session["cued_current_step"] = "multiple_choice"
        events = start_multiple_choice_prompt(session, WORD_INDEX[current_word])
    else:
        if current_word not in session["not_recalled"]:
            session["not_recalled"].append(current_word)
        events = advance_cued_flow(session)
    persist_runtime_snapshot(user_id, session)
    if session["phase"] == "done":
        persist_result_snapshot(user_id, session)
    return events


def finish_free_recall(user_id: str, session: RecallSession) -> list[dict]:
    free_set = set(session["free_recalled"])
    session["free_score"] = len(session["free_recalled"])
    session["cued_sequence"] = [
        target for target in session["target_words"] if target not in free_set
    ]
    session["cued_current_index"] = 0
    session["cued_current_step"] = "category"

    if not session["cued_sequence"]:
        return finalize_done(user_id, session)

    session["phase"] = "cued_recall"
    session["pending_after_audio"] = [
        {"type": "play_category", "word": session["cued_sequence"][0]}
    ]
    event = issue_play_audio_event(session, "stage10_mis_intro", "cued_recall")
    persist_runtime_snapshot(user_id, session)
    return [
        {"type": "hide_stop_button"},
        event,
    ]


async def process_cued_segment(user_id: str, session: RecallSession, transcript: str) -> list[dict]:
    current_word = get_current_word(session)
    if not current_word:
        return finalize_done(user_id, session)

    word_cfg = WORD_INDEX[current_word]
    if session["cued_current_step"] == "category":
        category_options: list[str] = []
        evaluation = await evaluate_cued_recall(
            target_word=current_word,
            step="category",
            text=transcript,
            options=category_options,
            category_hint=str(word_cfg["category_hint"]),
        )
        is_correct = bool(evaluation["is_correct"])
        record_latest_cued_evaluation(session, current_word, evaluation)
        if is_correct:
            if current_word not in session["category_cued"]:
                session["category_cued"].append(current_word)
            events = advance_cued_flow(session)
        else:
            session["cued_current_step"] = "multiple_choice"
            events = start_multiple_choice_prompt(session, word_cfg)
    else:
        options = get_multiple_choice_options(session, word_cfg)
        evaluation = await evaluate_cued_recall(
            target_word=current_word,
            step="multiple_choice",
            text=transcript,
            options=options,
            category_hint=None,
        )
        is_correct = bool(evaluation["is_correct"])
        record_latest_cued_evaluation(session, current_word, evaluation)
        if is_correct:
            if current_word not in session["mc_cued"]:
                session["mc_cued"].append(current_word)
            events = advance_cued_flow(session)
        else:
            if current_word not in session["not_recalled"]:
                session["not_recalled"].append(current_word)
            events = advance_cued_flow(session)

    persist_runtime_snapshot(user_id, session)
    if session["phase"] == "done":
        persist_result_snapshot(user_id, session)
    return events


def start_multiple_choice_prompt(session: RecallSession, word_cfg: dict) -> list[dict]:
    use_alt = word_cfg["target"] in session["alternate_cues_needed"]
    audio_key = f"stage10_{word_cfg['cue_key']}_{'mc_alt' if use_alt else 'mc'}"
    session["pending_after_audio"] = [
        build_start_recording_event("cued_recall", "multiple_choice")
    ]
    return [issue_play_audio_event(session, audio_key, "cued_recall", "multiple_choice")]


def advance_cued_flow(session: RecallSession) -> list[dict]:
    session["cued_current_index"] += 1
    session["cued_current_step"] = "category"
    if session["cued_current_index"] >= len(session["cued_sequence"]):
        return complete_cued_flow(session)

    current_word = session["cued_sequence"][session["cued_current_index"]]
    return start_category_prompt(session, current_word)


def start_category_prompt(session: RecallSession, word: str) -> list[dict]:
    word_cfg = WORD_INDEX[word]
    session["pending_after_audio"] = [build_start_recording_event("cued_recall", "category")]
    return [
        issue_play_audio_event(
            session,
            f"stage10_{word_cfg['cue_key']}_category",
            "cued_recall",
            "category",
        )
    ]


def finalize_done(user_id: str, session: RecallSession) -> list[dict]:
    session["phase"] = "done"
    session["free_score"] = len(session["free_recalled"])
    session["mis_total"] = calculate_mis_total(session)
    session["pending_after_audio"] = []
    session["awaiting_audio_id"] = None
    session["awaiting_audio_key"] = None
    persist_runtime_snapshot(user_id, session)
    persist_result_snapshot(user_id, session)
    return [build_task_complete_event(session)]


def calculate_mis_total(session: RecallSession) -> int:
    return (
        len(session["free_recalled"]) * 3
        + len(session["category_cued"]) * 2
        + len(session["mc_cued"])
    )


def complete_cued_flow(session: RecallSession) -> list[dict]:
    session["phase"] = "done"
    session["free_score"] = len(session["free_recalled"])
    session["mis_total"] = calculate_mis_total(session)
    session["pending_after_audio"] = []
    session["awaiting_audio_id"] = None
    session["awaiting_audio_key"] = None
    return [build_task_complete_event(session)]


def build_task_complete_event(session: RecallSession) -> dict:
    return {
        "type": "task_complete",
        "phase": "done",
    }


def issue_play_audio_event(
    session: RecallSession,
    audio_key: str,
    phase: Phase,
    step: Step | Literal["free_recall"] | None = None,
) -> dict:
    audio_id = uuid.uuid4().hex
    session["awaiting_audio_id"] = audio_id
    session["awaiting_audio_key"] = audio_key
    event = {"type": "play_audio", "audio_key": audio_key, "audio_id": audio_id, "phase": phase}
    if step:
        event["step"] = step
    return event


def get_pending_audio_path(user_id: str, audio_id: str) -> str | None:
    session = recall_sessions.get(user_id)
    if not session or session["phase"] == "done" or audio_id != session["awaiting_audio_id"]:
        return None
    filename = _AUDIO_FILES.get(session["awaiting_audio_key"] or "")
    if not filename:
        return None
    path = _AUDIO_DIR / filename
    return str(path) if path.is_file() else None


def resume_session(user_id: str) -> list[dict]:
    session = recall_sessions.get(user_id)
    if not session:
        return []
    if session["phase"] == "done":
        return [build_task_complete_event(session)]
    if session["awaiting_audio_id"] and session["awaiting_audio_key"]:
        event = {
            "type": "play_audio",
            "audio_key": session["awaiting_audio_key"],
            "audio_id": session["awaiting_audio_id"],
            "phase": session["phase"],
        }
        if session["phase"] == "cued_recall":
            event["step"] = session["cued_current_step"]
        return [event]
    if session["phase"] == "free_recall":
        return [{"type": "show_stop_button"}, build_start_recording_event("free_recall")]
    return [build_start_recording_event("cued_recall", session["cued_current_step"])]


def build_start_recording_event(
    phase: Phase,
    step: Step | Literal["free_recall"] | None = None,
) -> dict:
    event = {
        "type": "start_recording",
        "phase": phase,
    }
    if phase != "free_recall":
        event["timeout_seconds"] = CUED_TIMEOUT_SECONDS
    if step:
        event["step"] = step
    return event


def get_current_word(session: RecallSession) -> str | None:
    index = session["cued_current_index"]
    if index < 0 or index >= len(session["cued_sequence"]):
        return None
    return session["cued_sequence"][index]


def get_multiple_choice_options(session: RecallSession, word_cfg: dict) -> list[str]:
    use_alt = word_cfg["target"] in session["alternate_cues_needed"]
    options = word_cfg["mc_alt_options"] if use_alt else word_cfg["mc_options"]
    return [str(option) for option in options]


def record_latest_cued_evaluation(
    session: RecallSession,
    target_word: str,
    evaluation: dict[str, object],
) -> None:
    if not session["transcripts"]:
        return
    entry = session["transcripts"][-1]
    entry["evaluation_source"] = str(evaluation.get("evaluation_source") or "unknown")
    entry["llm_raw_output"] = (
        str(evaluation.get("llm_raw_output"))
        if evaluation.get("llm_raw_output") is not None
        else None
    )
    entry["target_word"] = target_word
    entry["is_correct"] = bool(evaluation.get("is_correct"))
    entry["review_required"] = bool(evaluation.get("review_required"))
    entry["review_reason"] = (
        str(evaluation.get("review_reason"))
        if evaluation.get("review_reason") is not None
        else None
    )


def compute_alternate_cues_needed(user_id: str) -> list[str]:
    session = get_active_ad_test_session(user_id) or {}
    ad_test = session.get("adTest") or {}
    task9 = ad_test.get("task9") or {}
    answers = task9.get("answers") or []
    combined = normalize_text(" ".join(str(item.get("text") or "") for item in answers if isinstance(item, dict)))
    needed: list[str] = []
    for item in WORD_CONFIG:
        if any(normalize_text(alias) in combined for alias in item["aliases"]):
            needed.append(str(item["target"]))
    return needed


def get_target_words_from_session(user_id: str) -> list[str]:
    session = get_active_ad_test_session(user_id) or {}
    ad_test = session.get("adTest") or {}
    task5 = ad_test.get("task5") or {}
    stored = task5.get("target_words") or task5.get("targetWords")
    if isinstance(stored, list):
        normalized_targets = [str(item).strip() for item in stored if str(item).strip()]
        if normalized_targets:
            ordered = [item["target"] for item in WORD_CONFIG if item["target"] in normalized_targets]
            if ordered:
                return ordered
    results = (ad_test.get("results") or {}).get("trackA") or {}
    stage5_result = (results.get("5") or {}).get("result") or {}
    learned = stage5_result.get("learnedWords")
    if isinstance(learned, list):
        learned_set = {str(item).strip() for item in learned}
        ordered = [item["target"] for item in WORD_CONFIG if item["target"] in learned_set]
        if ordered:
            return ordered
    return [item["target"] for item in WORD_CONFIG]


def persist_runtime_snapshot(user_id: str, session: RecallSession) -> None:
    merge_ad_test_runtime_fields(
        user_id,
        {
            "task10": {
                "phase": session["phase"],
                "target_words": session["target_words"],
                "free_recalled": session["free_recalled"],
                "cued_sequence": session["cued_sequence"],
                "cued_current_index": session["cued_current_index"],
                "cued_current_step": session["cued_current_step"],
                "category_cued": session["category_cued"],
                "mc_cued": session["mc_cued"],
                "not_recalled": session["not_recalled"],
                "alternate_cues_needed": session["alternate_cues_needed"],
                "free_score": session["free_score"],
                "mis_total": session["mis_total"],
                "transcripts": session["transcripts"],
                "awaiting_audio_id": session["awaiting_audio_id"],
                "awaiting_audio_key": session["awaiting_audio_key"],
            }
        },
    )


def persist_result_snapshot(user_id: str, session: RecallSession) -> None:
    merge_ad_test_stage_result_fields(
        user_id,
        10,
        {
            "score": int(session["free_score"] or 0),
            "maxScore": 5,
            "scoringVersion": "stage10-mis-v1",
            "targetWords": session["target_words"],
            "freeScore": int(session["free_score"] or 0),
            "recalledWords": session["free_recalled"],
            "missingWords": [
                target for target in session["target_words"] if target not in session["free_recalled"]
            ],
            "transcripts": [item["text"] for item in session["transcripts"]],
            "transcriptEntries": session["transcripts"],
            "wordBreakdown": build_word_breakdown(session),
            "mis": {
                "freeRecallCount": len(session["free_recalled"]),
                "categoryCuedCount": len(session["category_cued"]),
                "multipleChoiceCuedCount": len(session["mc_cued"]),
                "misTotal": int(session["mis_total"] or 0),
                "categoryCuedWords": session["category_cued"],
                "multipleChoiceCuedWords": session["mc_cued"],
                "notRecalledWords": session["not_recalled"],
                "alternateCuesNeeded": session["alternate_cues_needed"],
            },
        },
        track_hint="trackA",
    )


def build_word_breakdown(session: RecallSession) -> list[dict]:
    rows: list[dict] = []
    for target in session["target_words"]:
        if target in session["free_recalled"]:
            recall_stage = "free_recall"
            moca_score = 1
            mis_score = 3
        elif target in session["category_cued"]:
            recall_stage = "category_cued"
            moca_score = 0
            mis_score = 2
        elif target in session["mc_cued"]:
            recall_stage = "multiple_choice_cued"
            moca_score = 0
            mis_score = 1
        else:
            recall_stage = "not_recalled"
            moca_score = 0
            mis_score = 0
        rows.append(
            {
                "target": target,
                "recallStage": recall_stage,
                "mocaScore": moca_score,
                "misScore": mis_score,
                "usedAlternateCue": target in session["alternate_cues_needed"],
            }
        )
    return rows


async def match_free_recall(
    text: str,
    already_recalled: list[str],
    target_words: list[str],
) -> dict[str, object]:
    from app.core.config import ARK_API_KEY, ARK_BASE_URL, ARK_MODEL

    if not text:
        return {
            "newly_recalled": [],
            "evaluation_source": "empty_text",
            "llm_raw_output": None,
            "review_required": False,
            "review_reason": None,
        }
    if not ARK_API_KEY or not ARK_MODEL:
        return {
            "newly_recalled": [],
            "evaluation_source": "llm_unavailable",
            "llm_raw_output": None,
            "review_required": True,
            "review_reason": "llm_unavailable",
        }

    import httpx

    payload = json.dumps(
        {
            "target_words": target_words,
            "aliases": build_accepted_aliases_map(target_words),
            "text": text,
            "already_recalled": already_recalled,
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
                        {"role": "system", "content": FREE_RECALL_PROMPT},
                        {"role": "user", "content": payload},
                    ],
                    "temperature": 0,
                    "max_tokens": 64,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        report = extract_report_json(content)
        words = report.get("newly_recalled")
        if isinstance(words, list):
            review_required = report.get("review_required")
            if not isinstance(review_required, bool):
                return {
                    "newly_recalled": [],
                    "evaluation_source": "llm_invalid",
                    "llm_raw_output": content,
                    "review_required": True,
                    "review_reason": "llm_invalid",
                }
            allowed_words = set(target_words)
            valid_words = [
                word for word in words if word in allowed_words and word not in already_recalled
            ]
            if len(valid_words) != len(words):
                return {
                    "newly_recalled": [],
                    "evaluation_source": "llm_invalid",
                    "llm_raw_output": content,
                    "review_required": True,
                    "review_reason": "llm_invalid",
                }
            return {
                "newly_recalled": valid_words,
                "evaluation_source": "llm",
                "llm_raw_output": content,
                "review_required": review_required,
                "review_reason": "asr_uncertain" if review_required else None,
            }
    except Exception:
        print("[recall] free recall llm failed")

    return {
        "newly_recalled": [],
        "evaluation_source": "llm_invalid",
        "llm_raw_output": None,
        "review_required": True,
        "review_reason": "llm_invalid",
    }


async def evaluate_cued_recall(
    *,
    target_word: str,
    step: Step,
    text: str,
    options: list[str],
    category_hint: str | None,
) -> dict[str, object]:
    from app.core.config import ARK_API_KEY, ARK_BASE_URL, ARK_MODEL

    if not text:
        return {
            "is_correct": False,
            "evaluation_source": "empty_text",
            "llm_raw_output": None,
            "review_required": False,
            "review_reason": None,
        }
    if not ARK_API_KEY or not ARK_MODEL:
        return {
            "is_correct": False,
            "evaluation_source": "llm_unavailable",
            "llm_raw_output": None,
            "review_required": True,
            "review_reason": "llm_unavailable",
        }

    import httpx

    payload_data: dict[str, object] = {
        "target_word": target_word,
        "aliases": get_accepted_aliases(target_word),
        "text": text,
    }
    if step == "category":
        payload_data["category_hint"] = category_hint or ""
    else:
        payload_data["options"] = options
    payload = json.dumps(payload_data, ensure_ascii=False)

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
                        {"role": "system", "content": CUED_RECALL_PROMPT},
                        {"role": "user", "content": payload},
                    ],
                    "temperature": 0,
                    "max_tokens": 32,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        report = extract_report_json(content)
        is_correct = report.get("is_correct")
        if not isinstance(is_correct, bool):
            return {
                "is_correct": False,
                "evaluation_source": "llm_invalid",
                "llm_raw_output": content,
                "review_required": True,
                "review_reason": "llm_invalid",
            }
        review_required = report.get("review_required")
        if not isinstance(review_required, bool):
            return {
                "is_correct": False,
                "evaluation_source": "llm_invalid",
                "llm_raw_output": content,
                "review_required": True,
                "review_reason": "llm_invalid",
            }
        if step == "multiple_choice" and has_multiple_choice_echo(text, target_word, options):
            return {
                "is_correct": False,
                "evaluation_source": "llm_guard",
                "llm_raw_output": content,
                "review_required": False,
                "review_reason": None,
            }
        return {
            "is_correct": is_correct,
            "evaluation_source": "llm",
            "llm_raw_output": content,
            "review_required": review_required,
            "review_reason": "asr_uncertain" if review_required else None,
        }
    except Exception:
        print("[recall] cued recall llm failed")
        return {
            "is_correct": False,
            "evaluation_source": "llm_error",
            "llm_raw_output": None,
            "review_required": True,
            "review_reason": "llm_error",
        }


def build_accepted_aliases_map(target_words: list[str]) -> dict[str, list[str]]:
    return {target: get_accepted_aliases(target) for target in target_words}


def get_accepted_aliases(target_word: str) -> list[str]:
    word_cfg = WORD_INDEX.get(target_word)
    if not word_cfg:
        return [target_word]
    aliases = [str(alias).strip() for alias in word_cfg["aliases"] if str(alias).strip()]
    if target_word not in aliases:
        aliases.insert(0, target_word)
    return aliases


def has_multiple_choice_echo(text: str, target_word: str, options: list[str]) -> bool:
    normalized = normalize_text(text)
    option_texts = {
        normalize_text(option)
        for option in options
        if normalize_text(option)
    }
    matched = {option for option in option_texts if option in normalized}
    return (
        len(option_texts) == 3
        and matched == option_texts
        and not has_explicit_multiple_choice_selection(normalized, target_word, options)
    )


def has_explicit_multiple_choice_selection(
    normalized_text: str, target_word: str, options: list[str]
) -> bool:
    normalized_target = normalize_text(target_word)
    if not normalized_target:
        return False

    selection_marker = r"(?:我(?:选择|选)|选择|选|答案(?:是|为)|选项(?:是|为))"
    if re.search(
        rf"{selection_marker}(?:的是)?{re.escape(normalized_target)}",
        normalized_text,
    ):
        return True

    target_index = next(
        (
            index
            for index, option in enumerate(options, start=1)
            if normalize_text(option) == normalized_target
        ),
        None,
    )
    if target_index is None:
        return False

    chinese_index = ("一", "二", "三")[target_index - 1]
    if target_index == 1:
        ordinal = r"(?:第(?:1|一)(?:个|项|号)|(?:1|一)(?:项|号))"
    else:
        ordinal = rf"(?:第)?(?:{target_index}|{chinese_index})(?:个|项|号)"
    return bool(
        re.search(rf"{selection_marker}{ordinal}", normalized_text)
        or re.search(ordinal, normalized_text)
    )


def extract_report_json(content: str) -> dict:
    match = re.search(r"<report_facing>\s*(\{.*?\})\s*</report_facing>", content, re.S)
    json_text = match.group(1) if match else content.strip()
    payload = json.loads(json_text)
    return payload if isinstance(payload, dict) else {}


def normalize_text(value: object) -> str:
    return re.sub(r"\s+", "", str(value or "").strip().lower())
