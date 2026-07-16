"""Stage 11 orientation state machine."""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Literal, TypedDict
from zoneinfo import ZoneInfo

from app.core.config import ASSESSMENT_BANKS_DIR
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
DATE_OPEN_SPOKEN_PROMPT = "请告诉我今天的日期。"
DATE_FOLLOWUP_SPOKEN_PROMPT = "请告诉我今年是哪一年，哪个月，几号，星期几。"
LOCATION_SPOKEN_PROMPT = "现在，请告诉我这个地方的名字，这是在哪个城市？"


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
    status: Literal["answered", "asr_empty", "asr_error"]


class OrientationExpected(TypedDict):
    date: dict[str, object]
    place: str
    city: str


class OrientationSession(TypedDict):
    state: State
    scores: ScoreMap
    answers: list[AnswerEntry]
    expected: OrientationExpected
    review_required: bool
    total_score: int | None
    pending_after_audio: list[dict]
    awaiting_audio: dict | None
    final_report: dict | None


orientation_sessions: dict[str, OrientationSession] = {}


def initialize_session(user_id: str) -> list[dict]:
    existing = orientation_sessions.get(user_id)
    if existing:
        return [] if existing["state"] == "DONE" else resume_session(user_id)

    restored, was_awaiting_audio = restore_session(user_id)
    if restored:
        orientation_sessions[user_id] = restored
        if restored["state"] == "DONE":
            return []
        if was_awaiting_audio:
            restored["pending_after_audio"] = [
                build_start_recording_event(restored["state"], label_for_state(restored["state"]))
            ]
            event = issue_play_audio_event(
                restored, restored["state"], label_for_state(restored["state"])
            )
            persist_runtime_snapshot(user_id, restored)
            return [event]
        return resume_session(user_id)
    if has_persisted_task11_snapshot(user_id):
        return []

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
        expected=get_orientation_expected(user_id),
        review_required=False,
        total_score=None,
        pending_after_audio=[build_start_recording_event("DATE_OPEN", "日期")],
        awaiting_audio=None,
        final_report=None,
    )
    orientation_sessions[user_id] = session
    persist_runtime_snapshot(user_id, session)
    return [issue_play_audio_event(session, "DATE_OPEN", "日期")]


def consume_audio_done(user_id: str, audio_id: str | None) -> list[dict]:
    session = orientation_sessions.get(user_id)
    if (
        not session
        or session["state"] == "DONE"
        or not audio_id
        or not session["awaiting_audio"]
        or audio_id != session["awaiting_audio"].get("audio_id")
    ):
        return []
    session["awaiting_audio"] = None
    events = list(session["pending_after_audio"])
    session["pending_after_audio"] = []
    persist_runtime_snapshot(user_id, session)
    return events


def resume_session(user_id: str) -> list[dict]:
    session = orientation_sessions.get(user_id)
    if not session:
        return []
    if session["state"] == "DONE":
        return [{"type": "task_complete"}]
    if session["awaiting_audio"]:
        return [dict(session["awaiting_audio"])]
    return [build_start_recording_event(session["state"], label_for_state(session["state"]))]


def process_transcription_failure(user_id: str, status: Literal["asr_empty", "asr_error"]) -> list[dict]:
    session = orientation_sessions.get(user_id)
    if not session or session["state"] == "DONE" or session["awaiting_audio"]:
        return []
    session["answers"].append({"state": session["state"], "text": "", "status": status})
    session["review_required"] = True
    persist_runtime_snapshot(user_id, session)
    return [build_start_recording_event(session["state"], "请重试作答")]


async def process_response(user_id: str, transcript: str) -> list[dict]:
    session = orientation_sessions.get(user_id)
    if not session or session["state"] == "DONE" or session["awaiting_audio"]:
        return []

    text = (transcript or "").strip()
    session["answers"].append(
        {"state": session["state"], "text": text, "status": "answered"}
    )
    if not text:
        return finalize_empty_response(user_id, session)

    if session["state"] == "DATE_OPEN":
        result = await evaluate_date_open(user_id, text, session["expected"]["date"])
        for key in _DATE_SCORE_KEYS:
            if int(result[key]["score"]):
                session["scores"][key] = 1
        next_state = "LOCATION" if bool(result.get("all_mentioned")) else "DATE_FOLLOWUP"
        return transition_after_date_open(user_id, session, next_state)

    if session["state"] == "DATE_FOLLOWUP":
        unresolved_keys = [key for key in _DATE_SCORE_KEYS if session["scores"][key] != 1]
        result = await evaluate_date_followup(
            user_id, text, unresolved_keys, session["expected"]["date"]
        )
        for key in unresolved_keys:
            value = result.get(key)
            if value is not None:
                session["scores"][key] = int(value)
        fill_missing_scores(session, _DATE_SCORE_KEYS)
        session["state"] = "LOCATION"
        session["pending_after_audio"] = [build_start_recording_event("LOCATION", "地点")]
        persist_runtime_snapshot(user_id, session)
        return [issue_play_audio_event(session, "LOCATION", "地点")]

    result = await evaluate_location(
        text, (session["expected"]["place"], session["expected"]["city"])
    )
    session["scores"]["place"] = int(result.get("place") or 0)
    session["scores"]["city"] = int(result.get("city") or 0)
    if is_ambiguous_location_response(
        text, (session["expected"]["place"], session["expected"]["city"])
    ):
        session["review_required"] = True
    return finalize_done(user_id, session)


def finalize_empty_response(user_id: str, session: OrientationSession) -> list[dict]:
    if session["state"] == "DATE_OPEN":
        return transition_after_date_open(user_id, session, "DATE_FOLLOWUP")

    if session["state"] == "DATE_FOLLOWUP":
        fill_missing_scores(session, _DATE_SCORE_KEYS)
        session["state"] = "LOCATION"
        session["pending_after_audio"] = [build_start_recording_event("LOCATION", "地点")]
        persist_runtime_snapshot(user_id, session)
        return [issue_play_audio_event(session, "LOCATION", "地点")]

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
    return [issue_play_audio_event(session, next_state, label)]


def finalize_done(user_id: str, session: OrientationSession) -> list[dict]:
    fill_missing_scores(session, _DATE_SCORE_KEYS)
    fill_missing_scores(session, _LOCATION_SCORE_KEYS)
    session["state"] = "DONE"
    session["pending_after_audio"] = []
    session["awaiting_audio"] = None
    session["total_score"] = sum(int(session["scores"][key] or 0) for key in session["scores"])
    final_report = build_final_report(user_id, session)
    session["final_report"] = final_report
    persist_runtime_snapshot(user_id, session)
    persist_result_snapshot(user_id, session)
    complete_ad_test_stage(user_id, 11)
    return [
        {"type": "task_complete"}
    ]


def issue_play_audio_event(
    session: OrientationSession,
    state: Literal["DATE_OPEN", "DATE_FOLLOWUP", "LOCATION"],
    label: str,
) -> dict:
    event = {
        "type": "play_audio",
        "state": state,
        "label": label,
        "files": resolve_audio_files(state),
        "audio_id": uuid.uuid4().hex,
    }
    session["awaiting_audio"] = event
    return event


def build_start_recording_event(state: Literal["DATE_OPEN", "DATE_FOLLOWUP", "LOCATION"], label: str) -> dict:
    return {
        "type": "start_recording",
        "state": state,
        "label": label,
    }


def label_for_state(state: State) -> str:
    return {
        "DATE_OPEN": "日期",
        "DATE_FOLLOWUP": "日期补充",
        "LOCATION": "地点",
        "DONE": "完成",
    }[state]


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


def get_current_correct_date(user_id: str | None = None) -> dict[str, object]:
    if user_id:
        active_session = get_active_ad_test_session(user_id) or {}
        metadata = ((active_session.get("adTest") or {}).get("metadata") or {})
        year = metadata.get("orientationYear")
        month = metadata.get("orientationMonth")
        day = metadata.get("orientationDate")
        weekday_ch = str(metadata.get("orientationWeekday") or "").strip()
        if (
            isinstance(year, int)
            and isinstance(month, int)
            and isinstance(day, int)
            and weekday_ch in _WEEKDAY_ALIASES
        ):
            return {
                "correct_year": year,
                "correct_month": month,
                "correct_day": day,
                "correct_weekday": f"星期{weekday_ch}",
                "correct_weekday_ch": weekday_ch,
            }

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
    place = str(metadata.get("orientationLocationName") or "").strip()
    city = str(metadata.get("orientationLocationCity") or "").strip()
    return place, city


def get_orientation_expected(user_id: str) -> OrientationExpected:
    place, city = get_correct_place_and_city(user_id)
    return {
        "date": get_current_correct_date(user_id),
        "place": place,
        "city": city,
    }


def restore_session(user_id: str) -> tuple[OrientationSession | None, bool]:
    active_session = get_active_ad_test_session(user_id) or {}
    task11 = ((active_session.get("adTest") or {}).get("task11") or {})
    if not isinstance(task11, dict):
        return None, False

    state = task11.get("state")
    if state not in {"DATE_OPEN", "DATE_FOLLOWUP", "LOCATION", "DONE"}:
        return None, False
    expected = parse_expected_snapshot(task11.get("expected"))
    scores = parse_scores_snapshot(task11.get("scores"))
    if not expected or not scores:
        return None, False

    answers = parse_answers_snapshot(task11.get("answers"))
    if answers is None:
        return None, False
    total_score = task11.get("total_score")
    if total_score is not None and (isinstance(total_score, bool) or not isinstance(total_score, int)):
        return None, False
    final_report = (active_session.get("adTest") or {}).get("final_report")
    session = OrientationSession(
        state=state,
        scores=scores,
        answers=answers,
        expected=expected,
        review_required=bool(task11.get("review_required")),
        total_score=total_score,
        pending_after_audio=[],
        awaiting_audio=None,
        final_report=final_report if isinstance(final_report, dict) else None,
    )
    return session, isinstance(task11.get("awaiting_audio"), dict)


def has_persisted_task11_snapshot(user_id: str) -> bool:
    active_session = get_active_ad_test_session(user_id) or {}
    task11 = ((active_session.get("adTest") or {}).get("task11"))
    return isinstance(task11, dict)


def parse_expected_snapshot(value: object) -> OrientationExpected | None:
    if not isinstance(value, dict):
        return None
    date = value.get("date")
    place = value.get("place")
    city = value.get("city")
    if not isinstance(date, dict) or not isinstance(place, str) or not isinstance(city, str):
        return None
    year = date.get("correct_year")
    month = date.get("correct_month")
    day = date.get("correct_day")
    weekday = date.get("correct_weekday_ch")
    if (
        isinstance(year, bool)
        or not isinstance(year, int)
        or isinstance(month, bool)
        or not isinstance(month, int)
        or isinstance(day, bool)
        or not isinstance(day, int)
        or weekday not in _WEEKDAY_ALIASES
        or not place.strip()
        or not city.strip()
    ):
        return None
    return {
        "date": {
            "correct_year": year,
            "correct_month": month,
            "correct_day": day,
            "correct_weekday": f"星期{weekday}",
            "correct_weekday_ch": weekday,
        },
        "place": place.strip(),
        "city": city.strip(),
    }


def parse_scores_snapshot(value: object) -> ScoreMap | None:
    if not isinstance(value, dict):
        return None
    parsed: dict[str, int | None] = {}
    for key in ("year", "month", "day", "weekday", "place", "city"):
        score = value.get(key)
        if score is not None and (
            isinstance(score, bool) or not isinstance(score, int) or score not in (0, 1)
        ):
            return None
        parsed[key] = score
    return parsed  # type: ignore[return-value]


def parse_answers_snapshot(value: object) -> list[AnswerEntry] | None:
    if not isinstance(value, list):
        return None
    answers: list[AnswerEntry] = []
    for item in value:
        if not isinstance(item, dict):
            return None
        state = item.get("state")
        text = item.get("text")
        status = item.get("status", "answered")
        if (
            state not in {"DATE_OPEN", "DATE_FOLLOWUP", "LOCATION", "DONE"}
            or not isinstance(text, str)
            or status not in {"answered", "asr_empty", "asr_error"}
        ):
            return None
        answers.append({"state": state, "text": text, "status": status})
    return answers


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
                "expected": session["expected"],
                "review_required": session["review_required"],
                "awaiting_audio": session["awaiting_audio"],
                "total_score": session["total_score"],
            },
            "final_report": session["final_report"],
        },
    )


def persist_result_snapshot(user_id: str, session: OrientationSession) -> None:
    merge_ad_test_stage_result_fields(
        user_id,
        11,
        {
            "score": int(session["total_score"] or 0),
            "maxScore": 6,
            "scoringVersion": "stage11-orientation-v1",
            "details": build_score_details(user_id, session),
            "answers": session["answers"],
            "expected": session["expected"],
            "reviewRequired": session["review_required"],
            "finalReport": session["final_report"],
        },
        track_hint="trackA",
    )


def build_score_details(user_id: str, session: OrientationSession) -> dict[str, dict[str, object]]:
    del user_id
    place = session["expected"]["place"]
    city = session["expected"]["city"]
    correct_date = session["expected"]["date"]
    date_raw = collect_answer_text(session, ("DATE_OPEN", "DATE_FOLLOWUP"))
    location_raw = collect_answer_text(session, ("LOCATION",))
    return {
        "year": {
            "expected": correct_date["correct_year"],
            "rawResponse": date_raw,
            "score": int(session["scores"]["year"] or 0),
            "isCorrect": bool(session["scores"]["year"]),
        },
        "month": {
            "expected": correct_date["correct_month"],
            "rawResponse": date_raw,
            "score": int(session["scores"]["month"] or 0),
            "isCorrect": bool(session["scores"]["month"]),
        },
        "date": {
            "expected": correct_date["correct_day"],
            "rawResponse": date_raw,
            "score": int(session["scores"]["day"] or 0),
            "isCorrect": bool(session["scores"]["day"]),
        },
        "weekday": {
            "expected": correct_date["correct_weekday"],
            "rawResponse": date_raw,
            "score": int(session["scores"]["weekday"] or 0),
            "isCorrect": bool(session["scores"]["weekday"]),
        },
        "locationName": {
            "expected": place or None,
            "rawResponse": location_raw,
            "score": int(session["scores"]["place"] or 0),
            "isCorrect": bool(session["scores"]["place"]),
        },
        "city": {
            "expected": city or None,
            "rawResponse": location_raw,
            "score": int(session["scores"]["city"] or 0),
            "isCorrect": bool(session["scores"]["city"]),
        },
    }


def collect_answer_text(session: OrientationSession, states: tuple[str, ...]) -> str:
    texts = [
        item["text"]
        for item in session["answers"]
        if item["state"] in states and item["text"].strip()
    ]
    return "；".join(texts)


async def evaluate_date_open(
    user_id: str, text: str, correct: dict[str, object] | None = None
) -> dict[str, object]:
    return local_evaluate_date_open(text, correct or get_current_correct_date(user_id))


async def evaluate_date_followup(
    user_id: str,
    text: str,
    unresolved_keys: list[str],
    correct: dict[str, object] | None = None,
) -> dict[str, int | None]:
    return local_evaluate_date_followup(
        text, unresolved_keys, correct or get_current_correct_date(user_id)
    )


async def evaluate_location(text: str, correct_values: tuple[str, str]) -> dict[str, int]:
    return local_evaluate_location(text, correct_values)


def local_evaluate_date_open(text: str, correct: dict[str, object] | None = None) -> dict[str, object]:
    correct = correct or get_current_correct_date()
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


def local_evaluate_date_followup(
    text: str,
    missing_keys: list[str],
    correct: dict[str, object] | None = None,
) -> dict[str, int | None]:
    correct = correct or get_current_correct_date()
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
    place = normalize_text(correct_values[0])
    city = normalize_text(correct_values[1])
    return {
        "place": int(bool(place) and place in normalized_text and not is_negated_match(normalized_text, place)),
        "city": int(bool(city) and city in normalized_text and not is_negated_match(normalized_text, city)),
    }


def is_negated_match(text: str, expected: str) -> bool:
    return any(marker in text for marker in (f"不在{expected}", f"不是{expected}", f"没有{expected}"))


def is_ambiguous_location_response(text: str, correct_values: tuple[str, str]) -> bool:
    normalized = normalize_text(text)
    for value in correct_values:
        expected = normalize_text(value)
        if len(expected) < 3 or expected in normalized:
            continue
        if any(expected[:length] in normalized for length in range(2, len(expected))):
            return True
    return False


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
