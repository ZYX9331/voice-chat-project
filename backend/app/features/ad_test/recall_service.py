"""
Stage 10 delayed recall + MIS state machine.

Uses regular non-streaming ASR uploads per segment and SSE for flow control.
"""

from __future__ import annotations

import json
import re
from typing import Literal, TypedDict

from app.features.ad_test.service import (
    get_active_ad_test_session,
    merge_ad_test_runtime_fields,
    merge_ad_test_stage_result_fields,
)

Phase = Literal["free_recall", "cued_recall", "done"]
Step = Literal["category", "multiple_choice"]

FREE_RECALL_TIMEOUT_SECONDS = 8
CUED_TIMEOUT_SECONDS = 15
FREE_RECALL_LABEL = "自由回忆"
MIS_INTRO_LABEL = "线索提示"

ENDING_PHRASES = [
    "没了",
    "就这些",
    "没有了",
    "就这些了",
    "想不起来了",
    "记不住了",
    "不记得了",
    "忘了",
    "就这几个",
]

WORD_CONFIG = [
    {
        "target": "腿",
        "key": "leg",
        "aliases": ["腿"],
        "category_file": "10-mis-leg-category.mp3",
        "mc_file": "10-mis-leg-mc.mp3",
        "mc_alt_file": "10-mis-leg-mc-alt.mp3",
        "category_hint": "身体部位",
        "mc_options": ["手掌", "腿", "面孔"],
        "mc_alt_options": ["胳膊", "腿", "鼻子"],
    },
    {
        "target": "棉布",
        "key": "cotton",
        "aliases": ["棉布", "布"],
        "category_file": "10-mis-cotton-category.mp3",
        "mc_file": "10-mis-cotton-mc.mp3",
        "mc_alt_file": "10-mis-cotton-mc-alt.mp3",
        "category_hint": "布料",
        "mc_options": ["丝绸", "棉布", "尼龙"],
        "mc_alt_options": ["天鹅绒", "棉布", "牛仔布"],
    },
    {
        "target": "学校",
        "key": "school",
        "aliases": ["学校"],
        "category_file": "10-mis-school-category.mp3",
        "mc_file": "10-mis-school-mc.mp3",
        "mc_alt_file": "10-mis-school-mc-alt.mp3",
        "category_hint": "建筑场所",
        "mc_options": ["学校", "医院", "图书馆"],
        "mc_alt_options": ["教堂", "学校", "商店"],
    },
    {
        "target": "西红柿",
        "key": "tomato",
        "aliases": ["西红柿", "番茄"],
        "category_file": "10-mis-tomato-category.mp3",
        "mc_file": "10-mis-tomato-mc.mp3",
        "mc_alt_file": "10-mis-tomato-mc-alt.mp3",
        "category_hint": "蔬菜",
        "mc_options": ["西红柿", "土豆", "胡萝卜"],
        "mc_alt_options": ["黄瓜", "西红柿", "芹菜"],
    },
    {
        "target": "白色",
        "key": "white",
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

FREE_RECALL_PROMPT = """你是 MoCA 延迟回忆任务的词语匹配助手。

目标词列表（固定顺序）: ["腿", "棉布", "学校", "西红柿", "白色"]

你会收到一个 JSON：
{
  "mode": "free_recall",
  "text": "患者本次 ASR 片段",
  "already_recalled": ["已确认召回的词"]
}

要求：
1. 识别 text 中新提到的目标词，允许同义词或近似表达，如“番茄”等于“西红柿”。
2. 不要重复 already_recalled 中已有的词。
3. 只输出 report_facing JSON，不要输出其他文字。

<report_facing>
{"newly_recalled": ["新识别出的目标词"]}
</report_facing>
"""

CUED_RECALL_PROMPT = """你是 MoCA MIS 线索提示任务的评分助手。

你会收到一个 JSON：
{
  "mode": "cued_recall",
  "target_word": "当前目标词",
  "step": "category" | "multiple_choice",
  "options": ["选项1", "选项2", "选项3"],
  "text": "患者回答"
}

要求：
1. category 步骤：只判断患者是否说出了 target_word 或其同义表达。
2. multiple_choice 步骤：接受患者直接说出词名、说出“第几个/第二个”等序号、或重复对应选项文字。
3. 只输出 report_facing JSON，不要输出其他文字。

<report_facing>
{"is_correct": true}
</report_facing>
"""


class TranscriptEntry(TypedDict):
    phase: Phase
    step: str
    text: str


FREE_RECALL_SPOKEN_PROMPT = "请回忆此前记忆阶段学习过的词语。"

FREE_RECALL_PROMPT = """你是 MoCA 延迟回忆任务的词语匹配助手。

你会收到一个 JSON:{
  "mode": "free_recall",
  "spoken_prompt": "考官刚才对患者说的提示语",
  "target_words": ["本轮有效目标词，固定顺序"],
  "text": "患者本次 ASR 片段",
  "already_recalled": ["已确认召回的词"]
}

要求：
1. 只从 target_words 里识别本轮新提到的目标词，允许同义词或近似表达，如“番茄”等于“西红柿”。
2. spoken_prompt 只是题目上下文，不是患者答案；如果 text 里出现对提示语的重复、复述、流程语或“我说完了”等结束语，一律不要算作召回词。
3. 不要重复 already_recalled 中已有的词。
4. 只输出 report_facing JSON，不要输出其他文字。
<report_facing>
{"newly_recalled": ["新识别出的目标词"]}
</report_facing>
"""

CUED_RECALL_PROMPT = """你是 MoCA MIS 线索提示任务的评分助手。
你会收到一个 JSON:{
  "mode": "cued_recall",
  "spoken_prompt": "考官刚才对患者说的提示语",
  "target_word": "当前目标词",
  "step": "category" | "multiple_choice",
  "options": ["选项1", "选项2", "选项3"],
  "text": "患者回答"
}

要求：
1. spoken_prompt 只是题目上下文，不是患者答案；如果患者只是复述提示语、选项框架、类别名称或流程语，不算答对。
2. category 步骤：只判断患者是否说出了 target_word 或其同义表达。
3. multiple_choice 步骤：接受患者直接说出词名、说出“第几个/第二个”等序号、或重复对应选项文字。
4. 只输出 report_facing JSON，不要输出其他文字。
<report_facing>
{"is_correct": true}
</report_facing>
"""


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
    )


def initialize_session(user_id: str) -> list[dict]:
    alternate_cues_needed = compute_alternate_cues_needed(user_id)
    target_words = get_target_words_from_session(user_id)
    session = create_session(alternate_cues_needed, target_words)
    recall_sessions[user_id] = session
    session["pending_after_audio"] = [
        {"type": "show_stop_button"},
        build_start_recording_event(FREE_RECALL_LABEL, "free_recall"),
    ]
    persist_runtime_snapshot(user_id, session)
    return [build_play_audio_event(["10-delayed-recall.mp3"], FREE_RECALL_LABEL, "free_recall")]


def consume_audio_done(user_id: str) -> list[dict]:
    session = recall_sessions.get(user_id)
    if not session or session["phase"] == "done":
        return []
    events = list(session["pending_after_audio"])
    session["pending_after_audio"] = []
    if (
        len(events) == 1
        and events[0].get("type") == "play_audio"
        and events[0].get("phase") == "cued_recall"
        and events[0].get("step") in {"category", "multiple_choice"}
    ):
        session["pending_after_audio"] = [
            build_start_recording_event(
                str(events[0].get("label") or ""),
                "cued_recall",
                str(events[0].get("step") or "category"),
            )
        ]
    persist_runtime_snapshot(user_id, session)
    return events


async def process_segment(user_id: str, transcript: str) -> list[dict]:
    session = recall_sessions.get(user_id)
    if not session or session["phase"] == "done":
        return []

    text = (transcript or "").strip()
    current_step = "free_recall" if session["phase"] == "free_recall" else session["cued_current_step"]
    session["transcripts"].append(
        {"phase": session["phase"], "step": str(current_step), "text": text}
    )

    if session["phase"] == "free_recall":
        newly_recalled = await match_free_recall(text, session["free_recalled"], session["target_words"])
        for word in newly_recalled:
            if word not in session["free_recalled"]:
                session["free_recalled"].append(word)
        if is_ending_text(text) or len(session["free_recalled"]) >= len(session["target_words"]):
            return finish_free_recall(user_id, session)
        persist_runtime_snapshot(user_id, session)
        return [
            build_update_recalled_event(session),
            build_start_recording_event(FREE_RECALL_LABEL, "free_recall"),
        ]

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
        events = start_multiple_choice_prompt(session, current_word)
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
    session["pending_after_audio"] = [build_play_category_event(session["cued_sequence"][0])]
    persist_runtime_snapshot(user_id, session)
    return [{"type": "hide_stop_button"}, build_play_audio_event(["10-mis-intro.mp3"], MIS_INTRO_LABEL, "cued_recall")]


async def process_cued_segment(user_id: str, session: RecallSession, transcript: str) -> list[dict]:
    current_word = get_current_word(session)
    if not current_word:
        return finalize_done(user_id, session)

    word_cfg = WORD_INDEX[current_word]
    if session["cued_current_step"] == "category":
        category_options: list[str] = []
        is_correct = await evaluate_cued_recall(
            target_word=current_word,
            step="category",
            text=transcript,
            options=category_options,
            spoken_prompt=build_cued_spoken_prompt("category", word_cfg, category_options),
        )
        if is_correct:
            if current_word not in session["category_cued"]:
                session["category_cued"].append(current_word)
            events = [build_update_recalled_event(session), *advance_cued_flow(session)]
        else:
            session["cued_current_step"] = "multiple_choice"
            events = start_multiple_choice_prompt(session, word_cfg)
    else:
        options = get_multiple_choice_options(session, word_cfg)
        is_correct = await evaluate_cued_recall(
            target_word=current_word,
            step="multiple_choice",
            text=transcript,
            options=options,
            spoken_prompt=build_cued_spoken_prompt("multiple_choice", word_cfg, options),
        )
        if is_correct:
            if current_word not in session["mc_cued"]:
                session["mc_cued"].append(current_word)
            events = [build_update_recalled_event(session), *advance_cued_flow(session)]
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
    mc_file = word_cfg["mc_alt_file"] if use_alt else word_cfg["mc_file"]
    session["pending_after_audio"] = [
        build_start_recording_event(str(word_cfg["target"]), "cued_recall", "multiple_choice")
    ]
    return [build_play_audio_event([str(mc_file)], str(word_cfg["target"]), "cued_recall", "multiple_choice")]


def advance_cued_flow(session: RecallSession) -> list[dict]:
    session["cued_current_index"] += 1
    session["cued_current_step"] = "category"
    if session["cued_current_index"] >= len(session["cued_sequence"]):
        session["phase"] = "done"
        session["pending_after_audio"] = []
        return [build_task_complete_event(session)]

    current_word = session["cued_sequence"][session["cued_current_index"]]
    session["pending_after_audio"] = [
        build_start_recording_event(current_word, "cued_recall", "category")
    ]
    return [build_play_category_event(current_word)]


def build_play_category_event(word: str) -> dict:
    word_cfg = WORD_INDEX[word]
    return build_play_audio_event(
        [str(word_cfg["category_file"])],
        word,
        "cued_recall",
        "category",
    )


def finalize_done(user_id: str, session: RecallSession) -> list[dict]:
    session["phase"] = "done"
    session["free_score"] = len(session["free_recalled"])
    session["mis_total"] = (
        len(session["free_recalled"]) * 3
        + len(session["category_cued"]) * 2
        + len(session["mc_cued"])
    )
    session["pending_after_audio"] = []
    persist_runtime_snapshot(user_id, session)
    persist_result_snapshot(user_id, session)
    return [build_task_complete_event(session)]


def build_task_complete_event(session: RecallSession) -> dict:
    return {
        "type": "task_complete",
        "free_score": session["free_score"],
        "mis_total": session["mis_total"],
        "free_recalled": session["free_recalled"],
        "category_cued": session["category_cued"],
        "mc_cued": session["mc_cued"],
        "not_recalled": session["not_recalled"],
    }


def build_update_recalled_event(session: RecallSession) -> dict:
    return {
        "type": "update_recalled",
        "free_recalled": session["free_recalled"],
        "category_cued": session["category_cued"],
        "mc_cued": session["mc_cued"],
        "not_recalled": session["not_recalled"],
    }


def build_play_audio_event(
    files: list[str],
    label: str,
    phase: Phase,
    step: Step | Literal["free_recall"] | None = None,
) -> dict:
    event = {"type": "play_audio", "files": files, "label": label, "phase": phase}
    if step:
        event["step"] = step
    return event


def build_start_recording_event(
    label: str,
    phase: Phase,
    step: Step | Literal["free_recall"] | None = None,
) -> dict:
    timeout_seconds = FREE_RECALL_TIMEOUT_SECONDS if phase == "free_recall" else CUED_TIMEOUT_SECONDS
    event = {
        "type": "start_recording",
        "label": label,
        "phase": phase,
        "timeout_seconds": timeout_seconds,
    }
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


def build_cued_spoken_prompt(step: Step, word_cfg: dict, options: list[str]) -> str:
    if step == "category":
        return f"它属于{word_cfg['category_hint']}。请问是什么？"
    return f"请从这三个选项里选一个：{options[0]}、{options[1]}、{options[2]}。"


def is_ending_text(text: str) -> bool:
    normalized = normalize_text(text)
    return any(normalize_text(phrase) in normalized for phrase in ENDING_PHRASES)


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
            "recalledWords": session["free_recalled"],
            "missingWords": [
                target for target in session["target_words"] if target not in session["free_recalled"]
            ],
            "transcripts": [item["text"] for item in session["transcripts"]],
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


async def match_free_recall(text: str, already_recalled: list[str], target_words: list[str]) -> list[str]:
    from app.core.config import ARK_API_KEY, ARK_BASE_URL, ARK_MODEL

    if not text:
        return []
    if not ARK_API_KEY or not ARK_MODEL:
        return local_match_free_recall(text, already_recalled, target_words)

    import httpx

    payload = json.dumps(
        {
            "mode": "free_recall",
            "spoken_prompt": FREE_RECALL_SPOKEN_PROMPT,
            "target_words": target_words,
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
                    "max_tokens": 256,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        report = extract_report_json(content)
        words = report.get("newly_recalled")
        if isinstance(words, list):
            allowed_words = set(target_words)
            return [word for word in words if word in allowed_words and word not in already_recalled]
    except Exception as exc:
        print(f"[recall] free recall llm failed, fallback to local rules: {exc}")

    return local_match_free_recall(text, already_recalled, target_words)


async def evaluate_cued_recall(
    *,
    target_word: str,
    step: Step,
    text: str,
    options: list[str],
    spoken_prompt: str,
) -> bool:
    from app.core.config import ARK_API_KEY, ARK_BASE_URL, ARK_MODEL

    if not text:
        return False
    if not ARK_API_KEY or not ARK_MODEL:
        return local_evaluate_cued_recall(target_word, step, text, options)

    import httpx

    payload = json.dumps(
        {
            "mode": "cued_recall",
            "spoken_prompt": spoken_prompt,
            "target_word": target_word,
            "step": step,
            "options": options,
            "text": text,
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
                        {"role": "system", "content": CUED_RECALL_PROMPT},
                        {"role": "user", "content": payload},
                    ],
                    "temperature": 0,
                    "max_tokens": 128,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        report = extract_report_json(content)
        return bool(report.get("is_correct"))
    except Exception as exc:
        print(f"[recall] cued recall llm failed, fallback to local rules: {exc}")

    return local_evaluate_cued_recall(target_word, step, text, options)


def local_match_free_recall(text: str, already_recalled: list[str], target_words: list[str]) -> list[str]:
    normalized = normalize_text(text)
    hits: list[str] = []
    for target in target_words:
        if target in already_recalled:
            continue
        item = WORD_INDEX.get(target)
        if not item:
            continue
        if any(normalize_text(alias) in normalized for alias in item["aliases"]):
            hits.append(target)
    return hits


def local_evaluate_cued_recall(
    target_word: str,
    step: Step,
    text: str,
    options: list[str],
) -> bool:
    normalized = normalize_text(text)
    word_cfg = WORD_INDEX[target_word]
    if any(normalize_text(alias) in normalized for alias in word_cfg["aliases"]):
        return True
    if step == "category":
        return False

    if not options:
        return False
    correct_index = next(
        (index for index, option in enumerate(options, start=1) if option == target_word),
        None,
    )
    if correct_index is None:
        return False

    ordinal_tokens = {
        1: ["第一个", "第1个", "一个", "1"],
        2: ["第二个", "第2个", "二个", "2"],
        3: ["第三个", "第3个", "三个", "3"],
    }
    if any(token in normalized for token in ordinal_tokens.get(correct_index, [])):
        return True

    return normalize_text(options[correct_index - 1]) in normalized


def extract_report_json(content: str) -> dict:
    match = re.search(r"<report_facing>\s*(\{.*?\})\s*</report_facing>", content, re.S)
    json_text = match.group(1) if match else content.strip()
    payload = json.loads(json_text)
    return payload if isinstance(payload, dict) else {}


def normalize_text(value: object) -> str:
    return re.sub(r"\s+", "", str(value or "").strip().lower())
