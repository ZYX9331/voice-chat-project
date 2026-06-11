"""Stage 11 orientation state machine."""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Literal, TypedDict
from zoneinfo import ZoneInfo

from app.core.config import ARK_API_KEY, ARK_BASE_URL, ARK_MODEL, ASSESSMENT_BANKS_DIR
from app.features.ad_test.service import (
    complete_ad_test_stage,
    get_active_ad_test_session,
    merge_ad_test_runtime_fields,
    merge_ad_test_stage_result_fields,
)

State = Literal["DATE_OPEN", "DATE_FOLLOWUP", "LOCATION", "DONE"]
ScoreKey = Literal["year", "month", "day", "weekday", "place", "city"]

_SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
_DATE_SCORE_KEYS: tuple[ScoreKey, ...] = ("year", "month", "day", "weekday")
_LOCATION_SCORE_KEYS: tuple[ScoreKey, ...] = ("place", "city")
_LOCATION_SUFFIXES = ("医院", "诊所", "门诊", "病房", "诊室", "科室", "办公室", "中心")
_CITY_SUFFIXES = ("市", "区", "县")
_TIMEOUT_SECONDS = 15
_AUDIO_DIR = ASSESSMENT_BANKS_DIR / "moca-8.3-mandarin" / "assets" / "tts-audio"
_AUDIO_CANDIDATES = {
    "DATE_OPEN": ["11-orientation-date-open.mp3", "11-orientation-date.mp3"],
    "DATE_FOLLOWUP": ["11-orientation-date-followup.mp3", "11-orientation-date-follow-up.mp3"],
    "LOCATION": ["11-orientation-location.mp3"],
}
_WEEKDAY_ALIASES = {
    "一": ("星期一", "周一", "礼拜一"),
    "二": ("星期二", "周二", "礼拜二"),
    "三": ("星期三", "周三", "礼拜三"),
    "四": ("星期四", "周四", "礼拜四"),
    "五": ("星期五", "周五", "礼拜五"),
    "六": ("星期六", "周六", "礼拜六"),
    "日": ("星期日", "星期天", "周日", "周天", "礼拜天", "礼拜日"),
}
_WEEKDAY_INDEX_TO_CH = {0: "一", 1: "二", 2: "三", 3: "四", 4: "五", 5: "六", 6: "日"}
_DIGIT_CHAR_MAP = {
    "零": 0,
    "〇": 0,
    "一": 1,
    "二": 2,
    "两": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "七": 7,
    "八": 8,
    "九": 9,
}
_DATE_OPEN_PROMPT = """你是 MoCA 定向题评分助手。

系统会提供今天的正确日期：
{
  "correct_year": int,
  "correct_month": int,
  "correct_day": int,
  "correct_weekday": "星期X"
}

你会收到：
{
  "mode": "date_open",
  "text": "患者回答"
}

请分别判断 year、month、day、weekday：
- mentioned: 是否提到了该维度
- score: 提到且完全正确为1，否则为0

只输出 report_facing JSON：
<report_facing>
{"year":{"mentioned":true,"score":1},"month":{"mentioned":true,"score":1},"day":{"mentioned":false,"score":0},"weekday":{"mentioned":true,"score":1},"all_mentioned":false}
</report_facing>
"""
_DATE_FOLLOWUP_PROMPT = """你是 MoCA 定向题评分助手。

系统会提供今天的正确日期：
{
  "correct_year": int,
  "correct_month": int,
  "correct_day": int,
  "correct_weekday": "星期X"
}

你会收到：
{
  "mode": "date_followup",
  "missing_keys": ["year","month","day","weekday"],
  "text": "患者回答"
}

只对 missing_keys 中的维度评分，正确为1，错误或未提到为0；不在 missing_keys 中的维度返回 null。

只输出 report_facing JSON：
<report_facing>
{"year":1,"month":0,"day":null,"weekday":1}
</report_facing>
"""
_LOCATION_PROMPT = """你是 MoCA 定向题评分助手。

系统会提供正确地点：
{
  "correct_place": "地点名称",
  "correct_city": "城市名称"
}

你会收到：
{
  "mode": "location",
  "text": "患者回答"
}

place 与 city 正确返回1，否则返回0。place 允许省略医院、诊所等后缀；city 允许省略市、区、县后缀。

只输出 report_facing JSON：
<report_facing>
{"place":1,"city":0}
</report_facing>
"""

DATE_OPEN_SPOKEN_PROMPT = "请告诉我今天的日期。"
DATE_FOLLOWUP_SPOKEN_PROMPT = "请告诉我今年是哪一年，哪个月，几号，星期几。"
LOCATION_SPOKEN_PROMPT = "现在，请告诉我这个地方的名字，这是在哪个城市？"

_DATE_OPEN_PROMPT = """你是 MoCA 定向题评分助手。
系统会提供今天的正确日期:{
  "correct_year": int,
  "correct_month": int,
  "correct_day": int,
  "correct_weekday": "星期X"
}

你会收到:{
  "mode": "date_open",
  "spoken_prompt": "考官原始提示语",
  "text": "患者回答"
}

请分别判断 year、month、day、weekday：
- mentioned: 是否提到了该维度
- score: 提到且完全正确为1，否则为0

spoken_prompt 只是题目上下文，不是患者答案；如果患者只是复述提示语，不算作作答内容。
只输出 report_facing JSON：<report_facing>
{"year":{"mentioned":true,"score":1},"month":{"mentioned":true,"score":1},"day":{"mentioned":false,"score":0},"weekday":{"mentioned":true,"score":1},"all_mentioned":false}
</report_facing>
"""

_DATE_FOLLOWUP_PROMPT = """你是 MoCA 定向题评分助手。
系统会提供今天的正确日期:{
  "correct_year": int,
  "correct_month": int,
  "correct_day": int,
  "correct_weekday": "星期X"
}

你会收到:{
  "mode": "date_followup",
  "spoken_prompt": "考官原始提示语",
  "missing_keys": ["year","month","day","weekday"],
  "text": "患者回答"
}

spoken_prompt 只是题目上下文，不是患者答案；如果患者只是复述提示语，不算作作答内容。
只对 missing_keys 中的维度评分，正确为1，错误或未提到为0；不在 missing_keys 中的维度返回 null。
只输出 report_facing JSON：<report_facing>
{"year":1,"month":0,"day":null,"weekday":1}
</report_facing>
"""

_LOCATION_PROMPT = """你是 MoCA 定向题评分助手。
系统会提供正确地点:
{
  "correct_place": "地点名称",
  "correct_city": "城市名称"
}

你会收到:{
  "mode": "location",
  "spoken_prompt": "考官原始提示语",
  "text": "患者回答"
}

spoken_prompt 只是题目上下文，不是患者答案；如果患者只是复述提示语，不算作作答内容。
place 和 city 正确返回1，否则返回0。place 允许省略医院、诊所等后缀；city 允许省略市、区、县后缀。
只输出 report_facing JSON：<report_facing>
{"place":1,"city":0}
</report_facing>
"""


class ScoreMap(TypedDict):
    year: int | None
    month: int | None
    day: int | None
    weekday: int | None
    place: int | None
    city: int | None


class AnswerEntry(TypedDict):
    state: State
    text: str


class OrientationSession(TypedDict):
    state: State
    scores: ScoreMap
    answers: list[AnswerEntry]
    total_score: int | None
    pending_after_audio: list[dict]
    final_report: dict | None


orientation_sessions: dict[str, OrientationSession] = {}


def initialize_session(user_id: str) -> list[dict]:
    session = OrientationSession(
        state="DATE_OPEN",
        scores={
            "year": None,
            "month": None,
            "day": None,
            "weekday": None,
            "place": None,
            "city": None,
        },
        answers=[],
        total_score=None,
        pending_after_audio=[build_start_recording_event("DATE_OPEN", "日期")],
        final_report=None,
    )
    orientation_sessions[user_id] = session
    persist_runtime_snapshot(user_id, session)
    return [build_play_audio_event("DATE_OPEN", "日期")]


def consume_audio_done(user_id: str) -> list[dict]:
    session = orientation_sessions.get(user_id)
    if not session or session["state"] == "DONE":
        return []
    events = list(session["pending_after_audio"])
    session["pending_after_audio"] = []
    persist_runtime_snapshot(user_id, session)
    return events


async def process_response(user_id: str, transcript: str) -> list[dict]:
    session = orientation_sessions.get(user_id)
    if not session or session["state"] == "DONE":
        return []

    text = (transcript or "").strip()
    if not text:
        return finalize_timeout(user_id, session)

    session["answers"].append({"state": session["state"], "text": text})

    if session["state"] == "DATE_OPEN":
        result = await evaluate_date_open(text)
        for key in _DATE_SCORE_KEYS:
            if session["scores"][key] is None and key in result:
                session["scores"][key] = int(result[key]["score"])
        next_state = "LOCATION" if bool(result.get("all_mentioned")) else "DATE_FOLLOWUP"
        return transition_after_date_open(user_id, session, next_state)

    if session["state"] == "DATE_FOLLOWUP":
        missing_keys = [key for key in _DATE_SCORE_KEYS if session["scores"][key] is None]
        result = await evaluate_date_followup(text, missing_keys)
        for key in missing_keys:
            value = result.get(key)
            if value is not None and session["scores"][key] is None:
                session["scores"][key] = int(value)
        fill_missing_scores(session, _DATE_SCORE_KEYS)
        session["state"] = "LOCATION"
        session["pending_after_audio"] = [build_start_recording_event("LOCATION", "地点")]
        persist_runtime_snapshot(user_id, session)
        return [build_play_audio_event("LOCATION", "地点")]

    result = await evaluate_location(text, get_correct_place_and_city(user_id))
    session["scores"]["place"] = int(result.get("place") or 0)
    session["scores"]["city"] = int(result.get("city") or 0)
    return finalize_done(user_id, session)


async def finalize_timeout(user_id: str, session: OrientationSession) -> list[dict]:
    if session["state"] == "DATE_OPEN":
        fill_missing_scores(session, _DATE_SCORE_KEYS)
        session["state"] = "LOCATION"
        session["pending_after_audio"] = [build_start_recording_event("LOCATION", "地点")]
        persist_runtime_snapshot(user_id, session)
        return [build_play_audio_event("LOCATION", "地点")]

    if session["state"] == "DATE_FOLLOWUP":
        fill_missing_scores(session, _DATE_SCORE_KEYS)
        session["state"] = "LOCATION"
        session["pending_after_audio"] = [build_start_recording_event("LOCATION", "地点")]
        persist_runtime_snapshot(user_id, session)
        return [build_play_audio_event("LOCATION", "地点")]

    fill_missing_scores(session, _LOCATION_SCORE_KEYS)
    return finalize_done(user_id, session)


def transition_after_date_open(
    user_id: str,
    session: OrientationSession,
    next_state: Literal["DATE_FOLLOWUP", "LOCATION"],
) -> list[dict]:
    session["state"] = next_state
    label = "日期补充" if next_state == "DATE_FOLLOWUP" else "地点"
    session["pending_after_audio"] = [build_start_recording_event(next_state, label)]
    persist_runtime_snapshot(user_id, session)
    return [build_play_audio_event(next_state, label)]


def finalize_done(user_id: str, session: OrientationSession) -> list[dict]:
    fill_missing_scores(session, _DATE_SCORE_KEYS)
    fill_missing_scores(session, _LOCATION_SCORE_KEYS)
    session["state"] = "DONE"
    session["pending_after_audio"] = []
    session["total_score"] = sum(int(session["scores"][key] or 0) for key in session["scores"])
    final_report = build_final_report(user_id, session)
    session["final_report"] = final_report
    persist_runtime_snapshot(user_id, session)
    persist_result_snapshot(user_id, session)
    complete_ad_test_stage(user_id, 11)
    return [
        {
            "type": "task_complete",
            "scores": session["scores"],
            "total_score": session["total_score"],
            "final_report": final_report,
        }
    ]


def build_play_audio_event(state: Literal["DATE_OPEN", "DATE_FOLLOWUP", "LOCATION"], label: str) -> dict:
    return {
        "type": "play_audio",
        "state": state,
        "label": label,
        "files": resolve_audio_files(state),
    }


def build_start_recording_event(state: Literal["DATE_OPEN", "DATE_FOLLOWUP", "LOCATION"], label: str) -> dict:
    return {
        "type": "start_recording",
        "state": state,
        "label": label,
        "timeout_seconds": _TIMEOUT_SECONDS,
    }


def resolve_audio_files(state: Literal["DATE_OPEN", "DATE_FOLLOWUP", "LOCATION"]) -> list[str]:
    candidates = _AUDIO_CANDIDATES[state]
    for filename in candidates:
        if (_AUDIO_DIR / filename).is_file():
            return [filename]
    return [candidates[0]]


def fill_missing_scores(session: OrientationSession, keys: tuple[ScoreKey, ...]) -> None:
    for key in keys:
        if session["scores"][key] is None:
            session["scores"][key] = 0


def get_current_correct_date() -> dict[str, object]:
    now = datetime.now(_SHANGHAI_TZ)
    weekday_ch = _WEEKDAY_INDEX_TO_CH[now.weekday()]
    return {
        "correct_year": now.year,
        "correct_month": now.month,
        "correct_day": now.day,
        "correct_weekday": f"星期{weekday_ch}",
        "correct_weekday_ch": weekday_ch,
    }


def get_correct_place_and_city(user_id: str) -> tuple[str, str]:
    session = get_active_ad_test_session(user_id) or {}
    metadata = ((session.get("adTest") or {}).get("metadata") or {})
    place = str(
        metadata.get("clinic_name")
        or metadata.get("orientationLocationName")
        or metadata.get("locationName")
        or ""
    ).strip()
    city = str(
        metadata.get("city")
        or metadata.get("orientationLocationCity")
        or metadata.get("locationCity")
        or ""
    ).strip()
    return place, city


def build_final_report(user_id: str, session: OrientationSession) -> dict[str, object]:
    active_session = get_active_ad_test_session(user_id) or {}
    ad_test = active_session.get("adTest") or {}
    results = ad_test.get("results") or {}
    track_a = results.get("trackA") or {}
    track_b = results.get("trackB") or {}
    metadata = ad_test.get("metadata") or {}

    def result_score(track: dict, stage: int) -> int:
        result = ((track.get(str(stage)) or {}).get("result") or {})
        return int(result.get("score") or 0)

    task9 = ad_test.get("task9") or {}
    task10 = ad_test.get("task10") or {}
    raw_total = sum(
        [
            result_score(track_a, 1),
            result_score(track_a, 2),
            result_score(track_a, 3),
            result_score(track_a, 4),
            result_score(track_a, 6),
            result_score(track_b, 7),
            result_score(track_b, 8),
            int(task9.get("total_score") or result_score(track_a, 9)),
            int(task10.get("free_score") or result_score(track_a, 10)),
            int(session["total_score"] or 0),
        ]
    )
    education_years = metadata.get("education_years")
    if not isinstance(education_years, int):
        education_years = metadata.get("educationYears")
    education_bonus = 1 if isinstance(education_years, int) and education_years <= 12 else 0
    final_total = min(raw_total + education_bonus, 30)
    return {
        "raw_total": raw_total,
        "education_bonus": education_bonus,
        "final_total": final_total,
        "is_normal": final_total >= 26,
    }


def persist_runtime_snapshot(user_id: str, session: OrientationSession) -> None:
    merge_ad_test_runtime_fields(
        user_id,
        {
            "task11": {
                "state": session["state"],
                "scores": session["scores"],
                "answers": session["answers"],
                "total_score": session["total_score"],
            },
            "final_report": session["final_report"],
        },
    )


def persist_result_snapshot(user_id: str, session: OrientationSession) -> None:
    place, city = get_correct_place_and_city(user_id)
    correct_date = get_current_correct_date()
    merge_ad_test_stage_result_fields(
        user_id,
        11,
        {
            "score": int(session["total_score"] or 0),
            "maxScore": 6,
            "scoringVersion": "stage11-orientation-v1",
            "details": {
                "year": {
                    "expected": correct_date["correct_year"],
                    "isCorrect": bool(session["scores"]["year"]),
                },
                "month": {
                    "expected": correct_date["correct_month"],
                    "isCorrect": bool(session["scores"]["month"]),
                },
                "date": {
                    "expected": correct_date["correct_day"],
                    "isCorrect": bool(session["scores"]["day"]),
                },
                "weekday": {
                    "expected": correct_date["correct_weekday"],
                    "isCorrect": bool(session["scores"]["weekday"]),
                },
                "locationName": {"expected": place or None, "isCorrect": bool(session["scores"]["place"])},
                "city": {"expected": city or None, "isCorrect": bool(session["scores"]["city"])},
            },
            "answers": session["answers"],
            "finalReport": session["final_report"],
        },
        track_hint="trackA",
    )


async def evaluate_date_open(text: str) -> dict[str, object]:
    if not ARK_API_KEY or not ARK_MODEL:
        return local_evaluate_date_open(text)

    import httpx

    payload = json.dumps(
        {
            "mode": "date_open",
            "spoken_prompt": DATE_OPEN_SPOKEN_PROMPT,
            "text": text,
            **get_current_correct_date(),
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
                        {"role": "system", "content": _DATE_OPEN_PROMPT},
                        {"role": "user", "content": payload},
                    ],
                    "temperature": 0,
                    "max_tokens": 256,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        parsed = extract_report_json(content)
        if isinstance(parsed, dict) and all(key in parsed for key in _DATE_SCORE_KEYS):
            return parsed
    except Exception as exc:
        print(f"[orientation] date_open llm failed, fallback to local rules: {exc}")
    return local_evaluate_date_open(text)


async def evaluate_date_followup(text: str, missing_keys: list[str]) -> dict[str, int | None]:
    if not ARK_API_KEY or not ARK_MODEL:
        return local_evaluate_date_followup(text, missing_keys)

    import httpx

    payload = json.dumps(
        {
            "mode": "date_followup",
            "spoken_prompt": DATE_FOLLOWUP_SPOKEN_PROMPT,
            "missing_keys": missing_keys,
            "text": text,
            **get_current_correct_date(),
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
                        {"role": "system", "content": _DATE_FOLLOWUP_PROMPT},
                        {"role": "user", "content": payload},
                    ],
                    "temperature": 0,
                    "max_tokens": 256,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        parsed = extract_report_json(content)
        if isinstance(parsed, dict):
            return {
                key: (None if parsed.get(key) is None else int(bool(parsed.get(key))))
                for key in _DATE_SCORE_KEYS
            }
    except Exception as exc:
        print(f"[orientation] date_followup llm failed, fallback to local rules: {exc}")
    return local_evaluate_date_followup(text, missing_keys)


async def evaluate_location(text: str, correct_values: tuple[str, str]) -> dict[str, int]:
    if not ARK_API_KEY or not ARK_MODEL:
        return local_evaluate_location(text, correct_values)

    import httpx

    payload = json.dumps(
        {
            "mode": "location",
            "spoken_prompt": LOCATION_SPOKEN_PROMPT,
            "text": text,
            "correct_place": correct_values[0],
            "correct_city": correct_values[1],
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
                        {"role": "system", "content": _LOCATION_PROMPT},
                        {"role": "user", "content": payload},
                    ],
                    "temperature": 0,
                    "max_tokens": 128,
                },
            )
            response.raise_for_status()
        content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
        parsed = extract_report_json(content)
        if isinstance(parsed, dict):
            return {
                "place": int(bool(parsed.get("place"))),
                "city": int(bool(parsed.get("city"))),
            }
    except Exception as exc:
        print(f"[orientation] location llm failed, fallback to local rules: {exc}")
    return local_evaluate_location(text, correct_values)


def local_evaluate_date_open(text: str) -> dict[str, object]:
    correct = get_current_correct_date()
    year = extract_number_with_suffix(text, "年")
    month = extract_number_with_suffix(text, "月")
    day = extract_number_with_suffix(text, "(?:日|号)")
    weekday = extract_weekday(text)
    result = {
        "year": {"mentioned": year is not None, "score": int(year == correct["correct_year"])},
        "month": {"mentioned": month is not None, "score": int(month == correct["correct_month"])},
        "day": {"mentioned": day is not None, "score": int(day == correct["correct_day"])},
        "weekday": {
            "mentioned": weekday is not None,
            "score": int(weekday == correct["correct_weekday_ch"]),
        },
    }
    result["all_mentioned"] = all(bool(result[key]["mentioned"]) for key in _DATE_SCORE_KEYS)
    return result


def local_evaluate_date_followup(text: str, missing_keys: list[str]) -> dict[str, int | None]:
    correct = get_current_correct_date()
    extracted = {
        "year": extract_number_with_suffix(text, "年"),
        "month": extract_number_with_suffix(text, "月"),
        "day": extract_number_with_suffix(text, "(?:日|号)"),
        "weekday": extract_weekday(text),
    }
    result: dict[str, int | None] = {}
    for key in _DATE_SCORE_KEYS:
        if key not in missing_keys:
            result[key] = None
            continue
        if key == "weekday":
            result[key] = int(extracted[key] == correct["correct_weekday_ch"])
        else:
            result[key] = int(extracted[key] == correct[f"correct_{key}"])
    return result


def local_evaluate_location(text: str, correct_values: tuple[str, str]) -> dict[str, int]:
    normalized_text = normalize_text(text)
    place_variants = build_place_variants(correct_values[0])
    city_variants = build_city_variants(correct_values[1])
    return {
        "place": int(any(variant in normalized_text for variant in place_variants)),
        "city": int(any(variant in normalized_text for variant in city_variants)),
    }


def build_place_variants(place: str) -> list[str]:
    normalized = normalize_text(place)
    variants = {normalized} if normalized else set()
    for suffix in _LOCATION_SUFFIXES:
        if normalized.endswith(normalize_text(suffix)):
            stripped = normalized[: -len(normalize_text(suffix))]
            if len(stripped) >= 2:
                variants.add(stripped)
    return [variant for variant in variants if variant]


def build_city_variants(city: str) -> list[str]:
    normalized = normalize_text(city)
    variants = {normalized} if normalized else set()
    for suffix in _CITY_SUFFIXES:
        if normalized.endswith(normalize_text(suffix)):
            stripped = normalized[: -len(normalize_text(suffix))]
            if stripped:
                variants.add(stripped)
    return [variant for variant in variants if variant]


def normalize_text(value: object) -> str:
    return re.sub(r"[^\u4e00-\u9fffA-Za-z0-9]", "", str(value or "").strip().lower())


def extract_number_with_suffix(text: str, suffix_pattern: str) -> int | None:
    match = re.search(rf"(\d{{1,4}}|[零〇一二两三四五六七八九十百]+){suffix_pattern}", text or "")
    if not match:
        return None
    return parse_chinese_number(match.group(1))


def extract_weekday(text: str) -> str | None:
    normalized = normalize_text(text)
    for canonical, aliases in _WEEKDAY_ALIASES.items():
        if any(normalize_text(alias) in normalized for alias in aliases):
            return canonical
    return None


def parse_chinese_number(token: str) -> int | None:
    token = (token or "").strip()
    if not token:
        return None
    if token.isdigit():
        return int(token)
    if all(char in _DIGIT_CHAR_MAP for char in token):
        return int("".join(str(_DIGIT_CHAR_MAP[char]) for char in token))
    total = 0
    current = 0
    for char in token:
        if char in _DIGIT_CHAR_MAP:
            current = _DIGIT_CHAR_MAP[char]
            continue
        if char == "十":
            total += (current or 1) * 10
            current = 0
            continue
        if char == "百":
            total += (current or 1) * 100
            current = 0
            continue
        return None
    return total + current


def extract_report_json(content: str) -> dict:
    match = re.search(r"<report_facing>\s*(\{.*?\})\s*</report_facing>", content, re.S)
    json_text = match.group(1) if match else content.strip()
    payload = json.loads(json_text)
    return payload if isinstance(payload, dict) else {}
