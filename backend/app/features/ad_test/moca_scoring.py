from __future__ import annotations

import json
import re
from datetime import datetime
from typing import Iterable
from zoneinfo import ZoneInfo

from app.features.ad_test.moca_drawing_scoring import build_moca_drawing_report

_SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
_SCORING_VERSION = "moca-8.3-rule-based-v1"

_MEMORY_WORDS = [
    {"target": "腿", "aliases": ("腿",)},
    {"target": "棉布", "aliases": ("棉布", "布")},
    {"target": "学校", "aliases": ("学校",)},
    {"target": "西红柿", "aliases": ("西红柿", "番茄")},
    {"target": "白色", "aliases": ("白色", "白")},
]

_NAMING_ITEMS = [
    {"target": "马", "aliases": ("马",)},
    {"target": "老虎", "aliases": ("老虎", "虎")},
    {"target": "鸭子", "aliases": ("鸭子", "鸭")},
]

_DIGIT_SPAN_FORWARD = [2, 4, 8, 1, 5]
_DIGIT_SPAN_BACKWARD = [7, 2, 4]
_SERIAL_SEVENS_EXPECTED = [53, 46, 39, 32, 25]
_SENTENCE_TARGETS = [
    "这个孩子午夜后在公园遛他的狗",
    "这位艺术家正好在展览的时候完成了他的画",
]
_ABSTRACTION_ITEMS = [
    {
        "label": "锤子和螺丝刀",
        "accepted": ("工具", "五金工具", "修理工具"),
    },
    {
        "label": "火柴和台灯",
        "accepted": ("照明", "照明工具", "照明用具", "发光", "能发光"),
    },
]
_VEGETABLE_ALIASES = {
    "白菜": ("白菜",),
    "青菜": ("青菜", "小青菜"),
    "菠菜": ("菠菜",),
    "生菜": ("生菜",),
    "芹菜": ("芹菜",),
    "韭菜": ("韭菜",),
    "香菜": ("香菜",),
    "油麦菜": ("油麦菜",),
    "空心菜": ("空心菜",),
    "西兰花": ("西兰花", "花椰菜", "西蓝花"),
    "花菜": ("花菜", "菜花", "椰菜花"),
    "黄瓜": ("黄瓜",),
    "冬瓜": ("冬瓜",),
    "南瓜": ("南瓜",),
    "苦瓜": ("苦瓜",),
    "丝瓜": ("丝瓜",),
    "西红柿": ("西红柿", "番茄"),
    "土豆": ("土豆", "马铃薯"),
    "茄子": ("茄子",),
    "萝卜": ("萝卜", "白萝卜", "红萝卜"),
    "胡萝卜": ("胡萝卜",),
    "洋葱": ("洋葱",),
    "大葱": ("大葱",),
    "小葱": ("小葱", "葱"),
    "蒜苗": ("蒜苗",),
    "蒜薹": ("蒜薹", "蒜苔"),
    "辣椒": ("辣椒", "青椒", "红椒"),
    "豆角": ("豆角", "四季豆", "豇豆"),
    "豆芽": ("豆芽", "黄豆芽", "绿豆芽"),
    "莲藕": ("莲藕", "藕"),
    "山药": ("山药",),
    "芋头": ("芋头",),
    "玉米": ("玉米",),
    "竹笋": ("竹笋", "笋"),
    "蘑菇": ("蘑菇", "香菇", "平菇", "金针菇"),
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
_VIGILANCE_WINDOWS = [
    (2.525, 0.3, 1.0),
    (6.725, 0.3, 1.0),
    (7.725, 0.3, 1.0),
    (12.925, 0.3, 1.0),
    (15.1, 0.3, 1.0),
    (19.35, 0.3, 1.0),
    (20.375, 0.3, 1.0),
    (21.375, 0.3, 1.0),
    (23.525, 0.3, 1.0),
    (27.95, 0.3, 1.0),
    (28.975, 0.3, 1.0),
]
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


def _normalize_text(value: object) -> str:
    return re.sub(r"\s+", "", str(value or ""))


def _normalize_compare_text(value: object) -> str:
    return re.sub(r"[^\u4e00-\u9fffA-Za-z0-9]", "", str(value or ""))


def _contains_any(text: str, aliases: Iterable[str]) -> bool:
    normalized = _normalize_text(text)
    return any(_normalize_text(alias) in normalized for alias in aliases)


def _extract_stage_uploads(ad_test: dict, stage: int) -> list[dict]:
    uploads = [
        item
        for item in (ad_test.get("audioUploads") or [])
        if int(item.get("stage") or 0) == stage
    ]
    def _sort_key(item: dict) -> tuple[int, int, str]:
        submission_meta = item.get("submissionMeta") or {}
        raw_order = submission_meta.get("order") if isinstance(submission_meta, dict) else None
        try:
            order = int(raw_order)
        except (TypeError, ValueError):
            order = 10**9
        created_at = str(item.get("createdAt") or "")
        return (0 if order < 10**9 else 1, order, created_at)

    uploads.sort(key=_sort_key)
    return uploads


def _extract_stage_transcripts(ad_test: dict, stage: int) -> list[str]:
    return [
        str(item.get("transcript") or "").strip()
        for item in _extract_stage_uploads(ad_test, stage)
        if str(item.get("transcript") or "").strip()
    ]


def _extract_stage_click_values(ad_test: dict, stage: int, prefix: str) -> list[str]:
    values = []
    for item in ad_test.get("clickReports") or []:
        if int(item.get("stage") or 0) != stage:
            continue
        clicked = str(item.get("clicked") or "").strip()
        if clicked.startswith(prefix):
            values.append(clicked[len(prefix) :])
    return values


def _canonical_hits(text: str, items: list[dict]) -> list[str]:
    hits: list[str] = []
    for item in items:
        if _contains_any(text, item["aliases"]):
            hits.append(str(item["target"]))
    return hits


def _parse_chinese_number(token: str) -> int | None:
    token = token.strip()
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


def _extract_digit_sequence(text: str) -> list[int]:
    digits: list[int] = []
    for token in re.findall(r"\d+|[零〇一二两三四五六七八九]+", text or ""):
        if token.isdigit():
            digits.extend(int(char) for char in token)
            continue
        if all(char in _DIGIT_CHAR_MAP for char in token):
            digits.extend(_DIGIT_CHAR_MAP[char] for char in token)
    return digits


def _extract_number_list(text: str) -> list[int]:
    numbers: list[int] = []
    for token in re.findall(r"\d+|[零〇一二两三四五六七八九十百]+", text or ""):
        parsed = _parse_chinese_number(token)
        if parsed is not None:
            numbers.append(parsed)
    return numbers


def _extract_stage_report_payload(messages: list[dict] | None, ad_test: dict, stage: int) -> dict | None:
    if not messages:
        return None

    stage_by_message_id = {}
    for upload in ad_test.get("audioUploads") or []:
        message_id = str(upload.get("messageId") or "").strip()
        if message_id:
            stage_by_message_id[message_id] = int(upload.get("stage") or 0)

    latest_payload = None
    for index, message in enumerate(messages):
        if message.get("role") != "user":
            continue
        if stage_by_message_id.get(str(message.get("id") or "").strip()) != stage:
            continue
        if index + 1 >= len(messages):
            continue
        assistant_message = messages[index + 1]
        if assistant_message.get("role") != "assistant":
            continue
        report_text = str(assistant_message.get("reportFacingText") or "").strip()
        if not report_text:
            continue
        try:
            parsed = json.loads(report_text)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            latest_payload = parsed
    return latest_payload


def _score_stage4(ad_test: dict) -> tuple[str, dict]:
    transcripts = _extract_stage_transcripts(ad_test, 4)
    items = []
    score = 0
    for index, naming_item in enumerate(_NAMING_ITEMS):
        transcript = transcripts[index] if index < len(transcripts) else ""
        is_correct = _contains_any(transcript, naming_item["aliases"])
        if is_correct:
            score += 1
        items.append(
            {
                "index": index + 1,
                "target": naming_item["target"],
                "transcript": transcript,
                "acceptedAliases": list(naming_item["aliases"]),
                "isCorrect": is_correct,
            }
        )
    return "trackA", {
        "score": score,
        "maxScore": 3,
        "scoringVersion": f"{_SCORING_VERSION}-stage4",
        "items": items,
    }


def _score_stage5(ad_test: dict) -> tuple[str, dict]:
    transcripts = _extract_stage_transcripts(ad_test, 5)
    rounds = []
    learned = set()
    for index, transcript in enumerate(transcripts[:2]):
        hits = _canonical_hits(transcript, _MEMORY_WORDS)
        learned.update(hits)
        rounds.append(
            {
                "round": index + 1,
                "transcript": transcript,
                "recalledWords": hits,
                "recalledCount": len(hits),
            }
        )
    return "trackA", {
        "score": 0,
        "maxScore": 0,
        "scoringVersion": f"{_SCORING_VERSION}-stage5",
        "rounds": rounds,
        "learnedWords": sorted(learned),
        "learnedCount": len(learned),
        "note": "即时记忆阶段不计入 MoCA 30 分总分，只记录学习表现。",
    }


def _score_vigilance_from_clicks(ad_test: dict) -> dict:
    raw_values = _extract_stage_click_values(ad_test, 6, "moca_vigilance_ts:")
    latest = raw_values[-1] if raw_values else ""
    timestamps = [float(value) for value in latest.split(",") if value.strip()]

    hit_count = 0
    miss_count = 0
    false_positive_count = 0
    for center, before, after in _VIGILANCE_WINDOWS:
        if any(center - before <= value <= center + after for value in timestamps):
            hit_count += 1
        else:
            miss_count += 1
    for value in timestamps:
        if not any(center - before <= value <= center + after for center, before, after in _VIGILANCE_WINDOWS):
            false_positive_count += 1

    error_count = miss_count + false_positive_count
    return {
        "timestamps": timestamps,
        "targetCount": len(_VIGILANCE_WINDOWS),
        "hitCount": hit_count,
        "missCount": miss_count,
        "falsePositiveCount": false_positive_count,
        "errorCount": error_count,
        "score": 1 if error_count <= 1 else 0,
    }


def _score_serial_sevens(transcript: str) -> dict:
    answers = _extract_number_list(transcript)[:5]
    items = []
    correct_count = 0
    previous_answer = 60
    for index, expected in enumerate(_SERIAL_SEVENS_EXPECTED):
        answer = answers[index] if index < len(answers) else None
        is_correct = isinstance(answer, int) and answer == previous_answer - 7
        if is_correct:
            correct_count += 1
        items.append(
            {
                "index": index + 1,
                "expected": expected,
                "answer": answer,
                "isCorrect": is_correct,
            }
        )
        if isinstance(answer, int):
            previous_answer = answer

    if correct_count >= 4:
        score = 3
    elif correct_count >= 2:
        score = 2
    elif correct_count == 1:
        score = 1
    else:
        score = 0

    return {
        "answers": answers,
        "items": items,
        "correctCount": correct_count,
        "score": score,
        "maxScore": 3,
    }


def _score_stage6(ad_test: dict) -> tuple[str, dict]:
    transcripts = _extract_stage_transcripts(ad_test, 6)
    forward_transcript = transcripts[0] if len(transcripts) > 0 else ""
    backward_transcript = transcripts[1] if len(transcripts) > 1 else ""
    serial_transcript = " ".join(transcripts[2:]) if len(transcripts) > 2 else ""

    forward_digits = _extract_digit_sequence(forward_transcript)
    backward_digits = _extract_digit_sequence(backward_transcript)
    forward_ok = forward_digits == _DIGIT_SPAN_FORWARD
    backward_ok = backward_digits == _DIGIT_SPAN_BACKWARD
    vigilance = _score_vigilance_from_clicks(ad_test)
    serial = _score_serial_sevens(serial_transcript)

    digit_span_score = int(forward_ok) + int(backward_ok)
    total_score = digit_span_score + vigilance["score"] + serial["score"]

    return "trackA", {
        "score": total_score,
        "maxScore": 6,
        "scoringVersion": f"{_SCORING_VERSION}-stage6",
        "digitSpan": {
            "forward": {
                "expected": _DIGIT_SPAN_FORWARD,
                "answered": forward_digits,
                "isCorrect": forward_ok,
                "score": 1 if forward_ok else 0,
                "transcript": forward_transcript,
            },
            "backward": {
                "expected": _DIGIT_SPAN_BACKWARD,
                "answered": backward_digits,
                "isCorrect": backward_ok,
                "score": 1 if backward_ok else 0,
                "transcript": backward_transcript,
            },
            "score": digit_span_score,
            "maxScore": 2,
        },
        "vigilance": vigilance,
        "serialSevens": {
            **serial,
            "transcript": serial_transcript,
        },
    }


def _score_stage7(ad_test: dict) -> tuple[str, dict]:
    transcripts = _extract_stage_transcripts(ad_test, 7)
    items = []
    score = 0
    for index, target in enumerate(_SENTENCE_TARGETS):
        transcript = transcripts[index] if index < len(transcripts) else ""
        is_correct = _normalize_compare_text(transcript) == _normalize_compare_text(target)
        if is_correct:
            score += 1
        items.append(
            {
                "index": index + 1,
                "target": target,
                "transcript": transcript,
                "isCorrect": is_correct,
            }
        )
    return "trackB", {
        "score": score,
        "maxScore": 2,
        "scoringVersion": f"{_SCORING_VERSION}-stage7",
        "items": items,
    }


def _extract_fluency_terms(transcripts: list[str]) -> list[str]:
    joined = " ".join(transcripts)
    rough_tokens = [
        token
        for token in re.split(r"[，。；;、\s]+", joined)
        if token.strip()
    ]
    terms: list[str] = []
    for token in rough_tokens:
        matched = None
        for canonical, aliases in _VEGETABLE_ALIASES.items():
            if any(alias == token or alias in token for alias in aliases):
                matched = canonical
                break
        terms.append(matched or token)
    return terms


def _score_stage8(ad_test: dict) -> tuple[str, dict]:
    transcripts = _extract_stage_transcripts(ad_test, 8)
    terms = _extract_fluency_terms(transcripts)
    valid_terms = [term for term in terms if term in _VEGETABLE_ALIASES]
    unique_valid_terms = list(dict.fromkeys(valid_terms))
    repetition_count = max(0, len(valid_terms) - len(unique_valid_terms))
    invalid_terms = [term for term in terms if term not in _VEGETABLE_ALIASES]
    score = 1 if len(unique_valid_terms) >= 11 else 0
    return "trackB", {
        "score": score,
        "maxScore": 1,
        "scoringVersion": f"{_SCORING_VERSION}-stage8",
        "validTerms": unique_valid_terms,
        "validCount": len(unique_valid_terms),
        "repetitionCount": repetition_count,
        "invalidTerms": invalid_terms,
        "transcripts": transcripts,
    }


def _score_stage9(ad_test: dict) -> tuple[str, dict]:
    transcripts = _extract_stage_transcripts(ad_test, 9)
    example_transcript = transcripts[0] if len(transcripts) > 0 else ""
    items = []
    score = 0
    for index, item in enumerate(_ABSTRACTION_ITEMS, start=1):
        transcript = transcripts[index] if len(transcripts) > index else ""
        is_correct = _contains_any(transcript, item["accepted"])
        if is_correct:
            score += 1
        items.append(
            {
                "index": index,
                "label": item["label"],
                "transcript": transcript,
                "acceptedAnswers": list(item["accepted"]),
                "isCorrect": is_correct,
            }
        )
    return "trackA", {
        "score": score,
        "maxScore": 2,
        "scoringVersion": f"{_SCORING_VERSION}-stage9",
        "example": {
            "label": "桔子和香蕉",
            "transcript": example_transcript,
            "acceptedAnswers": ["水果"],
            "isCorrect": _contains_any(example_transcript, ("水果",)),
        },
        "items": items,
    }


def _score_stage10(ad_test: dict) -> tuple[str, dict]:
    task10 = ad_test.get("task10") or {}
    if isinstance(task10, dict) and task10.get("free_score") is not None:
        transcripts = [
            str(item.get("text") or "").strip()
            for item in (task10.get("transcripts") or [])
            if isinstance(item, dict) and str(item.get("text") or "").strip()
        ]
        free_recalled = [
            str(word).strip()
            for word in (task10.get("free_recalled") or [])
            if str(word).strip()
        ]
        category_cued = [
            str(word).strip()
            for word in (task10.get("category_cued") or [])
            if str(word).strip()
        ]
        mc_cued = [
            str(word).strip()
            for word in (task10.get("mc_cued") or [])
            if str(word).strip()
        ]
        not_recalled = [
            str(word).strip()
            for word in (task10.get("not_recalled") or [])
            if str(word).strip()
        ]
        score = int(task10.get("free_score") or 0)
        mis_total = int(task10.get("mis_total") or (score * 3))
        return "trackA", {
            "score": score,
            "maxScore": 5,
            "scoringVersion": f"{_SCORING_VERSION}-stage10-mis",
            "recalledWords": free_recalled,
            "missingWords": [item["target"] for item in _MEMORY_WORDS if item["target"] not in free_recalled],
            "transcripts": transcripts,
            "mis": {
                "freeRecallCount": len(free_recalled),
                "categoryCuedCount": len(category_cued),
                "multipleChoiceCuedCount": len(mc_cued),
                "misTotal": mis_total,
                "categoryCuedWords": category_cued,
                "multipleChoiceCuedWords": mc_cued,
                "notRecalledWords": not_recalled,
            },
        }

    transcripts = _extract_stage_transcripts(ad_test, 10)
    combined = "。".join(transcripts)
    hits = []
    for item in _MEMORY_WORDS:
        if _contains_any(combined, item["aliases"]):
            hits.append(item["target"])
    return "trackA", {
        "score": len(hits),
        "maxScore": 5,
        "scoringVersion": f"{_SCORING_VERSION}-stage10",
        "recalledWords": hits,
        "missingWords": [item["target"] for item in _MEMORY_WORDS if item["target"] not in hits],
        "transcripts": transcripts,
        "mis": {
            "freeRecallCount": len(hits),
            "categoryCuedCount": 0,
            "multipleChoiceCuedCount": 0,
            "misTotal": len(hits) * 3,
            "note": "当前实现只覆盖自由回忆，尚未接入类别提示和多项选择提示。",
        },
    }


def _extract_orientation_number(text: str, suffix_pattern: str) -> int | None:
    match = re.search(rf"(\d{{1,4}}|[零〇一二两三四五六七八九十百]+){suffix_pattern}", text)
    if not match:
        return None
    return _parse_chinese_number(match.group(1))


def _extract_orientation_weekday(text: str) -> str | None:
    normalized = _normalize_text(text)
    for canonical, aliases in _WEEKDAY_ALIASES.items():
        if any(_normalize_text(alias) in normalized for alias in aliases):
            return canonical
    return None


def _fallback_orientation_details(ad_test: dict) -> dict:
    transcripts = _extract_stage_transcripts(ad_test, 11)
    combined = "。".join(transcripts)
    metadata = ad_test.get("metadata") or {}

    year = _extract_orientation_number(combined, "年")
    month = _extract_orientation_number(combined, "月")
    day = _extract_orientation_number(combined, "(?:日|号)")
    weekday = _extract_orientation_weekday(combined)
    location_name = str(
        metadata.get("clinic_name")
        or metadata.get("orientationLocationName")
        or metadata.get("locationName")
        or ""
    ).strip()
    location_city = str(
        metadata.get("city")
        or metadata.get("orientationLocationCity")
        or metadata.get("locationCity")
        or ""
    ).strip()
    correct_year = metadata.get("orientationYear")
    correct_month = metadata.get("orientationMonth")
    correct_day = metadata.get("orientationDate")
    correct_weekday = str(metadata.get("orientationWeekday") or "").strip()

    if not isinstance(correct_year, int) or not isinstance(correct_month, int) or not isinstance(correct_day, int):
        now = datetime.now(_SHANGHAI_TZ)
        correct_year = now.year
        correct_month = now.month
        correct_day = now.day
        if not correct_weekday:
            weekday_map = {0: "一", 1: "二", 2: "三", 3: "四", 4: "五", 5: "六", 6: "日"}
            correct_weekday = weekday_map[now.weekday()]

    normalized_combined = _normalize_text(combined)
    details = {
        "year": {"expected": correct_year, "answered": year, "isCorrect": year == correct_year},
        "month": {"expected": correct_month, "answered": month, "isCorrect": month == correct_month},
        "date": {"expected": correct_day, "answered": day, "isCorrect": day == correct_day},
        "weekday": {
            "expected": correct_weekday or None,
            "answered": weekday,
            "isCorrect": bool(correct_weekday) and weekday == correct_weekday,
        },
        "locationName": {
            "expected": location_name or None,
            "answered": location_name if location_name and _normalize_text(location_name) in normalized_combined else None,
            "isCorrect": bool(location_name) and _normalize_text(location_name) in normalized_combined,
        },
        "city": {
            "expected": location_city or None,
            "answered": location_city if location_city and _normalize_text(location_city) in normalized_combined else None,
            "isCorrect": bool(location_city) and _normalize_text(location_city) in normalized_combined,
        },
    }
    return {"details": details, "transcripts": transcripts, "source": "transcript_fallback"}


def _score_stage11(ad_test: dict, messages: list[dict] | None = None) -> tuple[str, dict]:
    task11 = ad_test.get("task11") or {}
    if isinstance(task11, dict) and task11.get("total_score") is not None:
        metadata = ad_test.get("metadata") or {}
        correct_date = datetime.now(_SHANGHAI_TZ)
        weekday_map = {0: "星期一", 1: "星期二", 2: "星期三", 3: "星期四", 4: "星期五", 5: "星期六", 6: "星期日"}
        correct_weekday = weekday_map[correct_date.weekday()]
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
        scores = task11.get("scores") if isinstance(task11.get("scores"), dict) else {}
        answers = task11.get("answers") if isinstance(task11.get("answers"), list) else []
        return "trackA", {
            "score": int(task11.get("total_score") or 0),
            "maxScore": 6,
            "scoringVersion": f"{_SCORING_VERSION}-stage11-state-machine",
            "details": {
                "year": {"expected": correct_date.year, "isCorrect": bool(scores.get("year"))},
                "month": {"expected": correct_date.month, "isCorrect": bool(scores.get("month"))},
                "date": {"expected": correct_date.day, "isCorrect": bool(scores.get("day"))},
                "weekday": {"expected": correct_weekday, "isCorrect": bool(scores.get("weekday"))},
                "locationName": {"expected": place or None, "isCorrect": bool(scores.get("place"))},
                "city": {"expected": city or None, "isCorrect": bool(scores.get("city"))},
            },
            "rawResponses": answers,
            "source": "task11_state_machine",
        }

    report_payload = _extract_stage_report_payload(messages, ad_test, 11)
    if isinstance(report_payload, dict):
        raw_responses = report_payload.get("raw_responses") if isinstance(report_payload.get("raw_responses"), dict) else {}
        details = {
            "year": {"isCorrect": bool(report_payload.get("year"))},
            "month": {"isCorrect": bool(report_payload.get("month"))},
            "date": {"isCorrect": bool(report_payload.get("date"))},
            "weekday": {"isCorrect": bool(report_payload.get("weekday"))},
            "locationName": {"isCorrect": bool(report_payload.get("location_name"))},
            "city": {"isCorrect": bool(report_payload.get("city"))},
        }
        score = sum(1 for value in details.values() if value["isCorrect"])
        return "trackA", {
            "score": score,
            "maxScore": 6,
            "scoringVersion": f"{_SCORING_VERSION}-stage11",
            "details": details,
            "rawResponses": raw_responses,
            "source": "assistant_report",
        }

    fallback = _fallback_orientation_details(ad_test)
    details = fallback["details"]
    score = sum(1 for value in details.values() if value["isCorrect"])
    return "trackA", {
        "score": score,
        "maxScore": 6,
        "scoringVersion": f"{_SCORING_VERSION}-stage11",
        "details": details,
        "transcripts": fallback["transcripts"],
        "source": fallback["source"],
    }


def score_moca_stage(stage: int, ad_test: dict, messages: list[dict] | None = None) -> tuple[str, dict] | None:
    if stage == 4:
        return _score_stage4(ad_test)
    if stage == 5:
        return _score_stage5(ad_test)
    if stage == 6:
        return _score_stage6(ad_test)
    if stage == 7:
        return _score_stage7(ad_test)
    if stage == 8:
        return _score_stage8(ad_test)
    if stage == 9:
        return _score_stage9(ad_test)
    if stage == 10:
        return _score_stage10(ad_test)
    if stage == 11:
        return _score_stage11(ad_test, messages)
    return None


def build_moca_full_report(ad_test: dict, messages: list[dict] | None = None) -> dict:
    drawing_report = build_moca_drawing_report(ad_test)
    results = ad_test.get("results") or {}
    track_a = results.get("trackA") or {}
    track_b = results.get("trackB") or {}
    metadata = ad_test.get("metadata") or {}

    def result_for(track: dict, stage: int) -> dict:
        return ((track.get(str(stage)) or {}).get("result") or {})

    stage1 = result_for(track_a, 1)
    stage2 = result_for(track_a, 2)
    stage3 = result_for(track_a, 3)
    stage4 = result_for(track_a, 4)
    stage6 = result_for(track_a, 6)
    stage7 = result_for(track_b, 7)
    stage8 = result_for(track_b, 8)
    stage9 = result_for(track_a, 9)
    stage10 = result_for(track_a, 10)
    stage11 = result_for(track_a, 11)

    total = sum(
        int(stage_result.get("score") or 0)
        for stage_result in (stage1, stage2, stage3, stage4, stage6, stage7, stage8, stage9, stage10, stage11)
    )
    education_years = metadata.get("educationYears")
    education_bonus = 1 if isinstance(education_years, int) and education_years <= 12 else 0
    total_with_education = min(30, total + education_bonus)

    completed_stage_count = 0
    for stage in range(1, 12):
        track = track_b if stage in {7, 8} else track_a
        if result_for(track, stage):
            completed_stage_count += 1

    flags = []
    if int(stage11.get("score") or 0) <= 3:
        flags.append("定向力得分偏低")
    if int(stage10.get("score") or 0) <= 2:
        flags.append("延迟回忆得分偏低")
    if int(stage6.get("score") or 0) <= 3:
        flags.append("注意力得分偏低")
    if int(stage7.get("score") or 0) == 0:
        flags.append("句子复述未达到给分条件")
    if int(stage8.get("score") or 0) == 0:
        flags.append("词语流畅性未达到给分条件")

    domain_scores = {
        "visuospatialExecutive_5": int(stage1.get("score") or 0)
        + int(stage2.get("score") or 0)
        + int(stage3.get("score") or 0),
        "naming_3": int(stage4.get("score") or 0),
        "attention_6": int(stage6.get("score") or 0),
        "language_3": int(stage7.get("score") or 0) + int(stage8.get("score") or 0),
        "abstraction_2": int(stage9.get("score") or 0),
        "delayedRecall_5": int(stage10.get("score") or 0),
        "orientation_6": int(stage11.get("score") or 0),
    }

    return {
        "riskLevel": None,
        "completedStageCount": completed_stage_count,
        "flags": flags,
        "summary": f"MoCA 8.3 自动评分：{total}/30，教育加分后 {total_with_education}/30。",
        "generatedBy": _SCORING_VERSION,
        "battery": "moca-8.3-mandarin",
        "confidence": 0.72 if completed_stage_count >= 10 else 0.58,
        "scale": {
            "mocaExact": {
                "domainScores": domain_scores,
                "total_30": total,
                "totalWithEducation_30": total_with_education,
                "educationBonusApplied": education_bonus,
                "isMoCAExact": True,
                "note": "Stage 5 is recorded as a learning stage and does not contribute to the 30-point total.",
            },
            "mocaPartial": (drawing_report.get("scale") or {}).get("mocaPartial"),
        },
        "mocaCoverage": {
            "covered": [f"stage_{stage}" for stage in range(1, 12) if stage != 5] + ["stage_5_learning"],
            "missing_or_weak": ["mis_cued_recall"],
            "question_bank_improvements": [
                "Add structured MIS cueing flow after delayed recall for category and multiple-choice prompts.",
                "Replace hard-coded vigilance timing windows with bank-driven timing metadata.",
            ],
        },
    }
