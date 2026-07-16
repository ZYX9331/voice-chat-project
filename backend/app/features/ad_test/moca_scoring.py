from __future__ import annotations

import json
import re
from datetime import datetime
from typing import Iterable
from zoneinfo import ZoneInfo

from app.features.ad_test.moca_drawing_scoring import build_moca_drawing_report
from app.features.ad_test.fluency_lexicon import VEGETABLE_ALIASES, split_fluency_terms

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
        "accepted": ("工具", "用具", "五金工具", "木工", "建筑", "工作工具", "修理工具"),
    },
    {
        "label": "火柴和台灯",
        "accepted": ("光", "照明", "光源", "照明工具", "照明用具", "发光", "能发光", "发光的东西"),
    },
]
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
    (2.4, 0, 1.0),
    (6.6, 0, 1.0),
    (7.623, 0, 1.0),
    (12.815, 0, 1.0),
    (14.935, 0, 1.0),
    (19.2, 0, 1.0),
    (20.24, 0, 1.0),
    (21.259, 0, 1.0),
    (23.391, 0, 1.0),
    (27.781, 0, 1.0),
    (28.85, 0, 1.0),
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


def _get_vigilance_response_windows() -> list[tuple[float, float]]:
    windows = []
    for index, (center, _, after) in enumerate(_VIGILANCE_WINDOWS):
        next_center = (
            _VIGILANCE_WINDOWS[index + 1][0]
            if index + 1 < len(_VIGILANCE_WINDOWS)
            else None
        )
        window_end = min(center + after, next_center) if next_center is not None else center + after
        windows.append((center, window_end))
    return windows


def _score_vigilance_from_clicks(ad_test: dict) -> dict:
    raw_values = _extract_stage_click_values(ad_test, 6, "moca_vigilance_ts:")
    latest = raw_values[-1] if raw_values else ""
    timestamps = [float(value) for value in latest.split(",") if value.strip()]

    response_windows = _get_vigilance_response_windows()
    matched_targets: set[int] = set()
    matches = []
    unmatched_timestamps = []
    for click_index, value in sorted(enumerate(timestamps), key=lambda item: item[1]):
        target_index = None
        for index, (window_start, window_end) in enumerate(response_windows):
            is_last_target = index == len(response_windows) - 1
            is_within_window = (
                window_start <= value < window_end
                or (is_last_target and window_start <= value <= window_end)
            )
            if index not in matched_targets and is_within_window:
                target_index = index
                break
        if target_index is None:
            unmatched_timestamps.append(value)
            continue

        matched_targets.add(target_index)
        center = _VIGILANCE_WINDOWS[target_index][0]
        window_start, window_end = response_windows[target_index]
        matches.append(
            {
                "clickIndex": click_index + 1,
                "timestamp": value,
                "targetIndex": target_index + 1,
                "targetTime": center,
                "windowStart": window_start,
                "windowEnd": window_end,
            }
        )

    hit_count = len(matches)
    miss_count = len(response_windows) - hit_count
    false_positive_count = len(unmatched_timestamps)
    error_count = miss_count + false_positive_count
    return {
        "timestamps": timestamps,
        "targetCount": len(response_windows),
        "hitCount": hit_count,
        "missCount": miss_count,
        "falsePositiveCount": false_positive_count,
        "matches": matches,
        "missedTargetIndices": [
            index + 1 for index in range(len(response_windows)) if index not in matched_targets
        ],
        "unmatchedTimestamps": unmatched_timestamps,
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
    terms: list[str] = []
    for transcript in transcripts:
        local_terms, unknown_terms = split_fluency_terms(transcript)
        terms.extend(item["canonical"] for item in local_terms)
        terms.extend(unknown_terms)
    return terms


def _score_stage8(ad_test: dict) -> tuple[str, dict]:
    transcripts = _extract_stage_transcripts(ad_test, 8)
    terms = _extract_fluency_terms(transcripts)
    valid_terms = [term for term in terms if term in VEGETABLE_ALIASES]
    unique_valid_terms = list(dict.fromkeys(valid_terms))
    repetition_count = max(0, len(valid_terms) - len(unique_valid_terms))
    invalid_terms = [term for term in terms if term not in VEGETABLE_ALIASES]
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
    task9 = ad_test.get("task9") or {}
    if isinstance(task9, dict) and task9.get("total_score") is not None:
        answers = task9.get("answers") if isinstance(task9.get("answers"), list) else []
        scores = task9.get("scores") if isinstance(task9.get("scores"), dict) else {}

        def item_score(mode: str) -> int:
            raw = scores.get(mode)
            if isinstance(raw, bool):
                return 1 if raw else 0
            if isinstance(raw, (int, float)):
                return 1 if int(raw) >= 1 else 0
            return 0

        def attempts_for(mode: str) -> list[dict]:
            attempts = []
            for answer in answers:
                if not isinstance(answer, dict) or answer.get("mode") != mode:
                    continue
                attempts.append(
                    {
                        "text": str(answer.get("text") or ""),
                        "verdict": answer.get("verdict"),
                        "answerType": answer.get("answer_type"),
                        "isCorrect": bool(answer.get("is_correct")),
                        "evaluationSource": answer.get("evaluation_source"),
                        "scoringReason": answer.get("scoring_reason"),
                        "llmRawOutput": answer.get("llm_raw_output"),
                    }
                )
            return attempts

        items = []
        for index, mode, label in (
            (1, "pair1", "锤子和螺丝刀"),
            (2, "pair2", "火柴和台灯"),
        ):
            score = item_score(mode)
            items.append(
                {
                    "index": index,
                    "label": label,
                    "mode": mode,
                    "attempts": attempts_for(mode),
                    "isCorrect": score == 1,
                    "score": score,
                }
            )

        raw_total = task9.get("total_score")
        total_score = int(raw_total) if isinstance(raw_total, (int, float)) and not isinstance(raw_total, bool) else sum(item["score"] for item in items)
        return "trackA", {
            "score": max(0, min(2, total_score)),
            "maxScore": 2,
            "items": items,
            "answers": answers,
            "hintGiven": bool(task9.get("hint_given")),
            "totalScore": max(0, min(2, total_score)),
        }

    transcripts = _extract_stage_transcripts(ad_test, 9)
    items = []
    score = 0
    for index, item in enumerate(_ABSTRACTION_ITEMS):
        transcript = transcripts[index] if len(transcripts) > index else ""
        is_correct = _contains_any(transcript, item["accepted"])
        if is_correct:
            score += 1
        items.append(
            {
                "index": index + 1,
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
        target_words = [
            str(word).strip()
            for word in (task10.get("target_words") or [item["target"] for item in _MEMORY_WORDS])
            if str(word).strip()
        ]
        alternate_cues_needed = [
            str(word).strip()
            for word in (task10.get("alternate_cues_needed") or [])
            if str(word).strip()
        ]
        score = int(task10.get("free_score") or 0)
        mis_total = int(task10.get("mis_total") or (score * 3))
        word_breakdown = []
        for target in target_words:
            if target in free_recalled:
                recall_stage = "free_recall"
                moca_score = 1
                mis_score = 3
            elif target in category_cued:
                recall_stage = "category_cued"
                moca_score = 0
                mis_score = 2
            elif target in mc_cued:
                recall_stage = "multiple_choice_cued"
                moca_score = 0
                mis_score = 1
            else:
                recall_stage = "not_recalled"
                moca_score = 0
                mis_score = 0
            word_breakdown.append(
                {
                    "target": target,
                    "recallStage": recall_stage,
                    "mocaScore": moca_score,
                    "misScore": mis_score,
                    "usedAlternateCue": target in alternate_cues_needed,
                }
            )
        return "trackA", {
            "score": score,
            "maxScore": 5,
            "scoringVersion": f"{_SCORING_VERSION}-stage10-mis",
            "targetWords": target_words,
            "freeScore": score,
            "recalledWords": free_recalled,
            "missingWords": [target for target in target_words if target not in free_recalled],
            "transcripts": transcripts,
            "transcriptEntries": task10.get("transcripts") or [],
            "wordBreakdown": word_breakdown,
            "mis": {
                "freeRecallCount": len(free_recalled),
                "categoryCuedCount": len(category_cued),
                "multipleChoiceCuedCount": len(mc_cued),
                "misTotal": mis_total,
                "categoryCuedWords": category_cued,
                "multipleChoiceCuedWords": mc_cued,
                "notRecalledWords": not_recalled,
                "alternateCuesNeeded": alternate_cues_needed,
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
        metadata.get("orientationLocationName")
        or metadata.get("locationName")
        or metadata.get("clinic_name")
        or ""
    ).strip()
    location_city = str(
        metadata.get("orientationLocationCity")
        or metadata.get("locationCity")
        or metadata.get("city")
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
        expected = task11.get("expected") if isinstance(task11.get("expected"), dict) else {}
        expected_date = expected.get("date") if isinstance(expected.get("date"), dict) else {}
        correct_year = expected_date.get("correct_year", metadata.get("orientationYear"))
        correct_month = expected_date.get("correct_month", metadata.get("orientationMonth"))
        correct_day = expected_date.get("correct_day", metadata.get("orientationDate"))
        correct_weekday_ch = str(
            expected_date.get("correct_weekday_ch", metadata.get("orientationWeekday") or "")
        ).strip()
        if not isinstance(correct_year, int) or not isinstance(correct_month, int) or not isinstance(correct_day, int):
            correct_date = datetime.now(_SHANGHAI_TZ)
            weekday_map = {0: "一", 1: "二", 2: "三", 3: "四", 4: "五", 5: "六", 6: "日"}
            correct_year = correct_date.year
            correct_month = correct_date.month
            correct_day = correct_date.day
            correct_weekday_ch = weekday_map[correct_date.weekday()]
        correct_weekday = f"星期{correct_weekday_ch}" if correct_weekday_ch else None
        place = str(expected.get("place", metadata.get("orientationLocationName") or "")).strip()
        city = str(expected.get("city", metadata.get("orientationLocationCity") or "")).strip()
        scores = task11.get("scores") if isinstance(task11.get("scores"), dict) else {}
        answers = task11.get("answers") if isinstance(task11.get("answers"), list) else []
        date_raw = "；".join(
            str(item.get("text") or "").strip()
            for item in answers
            if isinstance(item, dict) and item.get("state") in {"DATE_OPEN", "DATE_FOLLOWUP"} and str(item.get("text") or "").strip()
        )
        location_raw = "；".join(
            str(item.get("text") or "").strip()
            for item in answers
            if isinstance(item, dict) and item.get("state") == "LOCATION" and str(item.get("text") or "").strip()
        )
        return "trackA", {
            "score": int(task11.get("total_score") or 0),
            "maxScore": 6,
            "scoringVersion": f"{_SCORING_VERSION}-stage11-state-machine",
            "details": {
                "year": {"expected": correct_year, "rawResponse": date_raw, "score": int(scores.get("year") or 0), "isCorrect": bool(scores.get("year"))},
                "month": {"expected": correct_month, "rawResponse": date_raw, "score": int(scores.get("month") or 0), "isCorrect": bool(scores.get("month"))},
                "date": {"expected": correct_day, "rawResponse": date_raw, "score": int(scores.get("day") or 0), "isCorrect": bool(scores.get("day"))},
                "weekday": {"expected": correct_weekday, "rawResponse": date_raw, "score": int(scores.get("weekday") or 0), "isCorrect": bool(scores.get("weekday"))},
                "locationName": {"expected": place or None, "rawResponse": location_raw, "score": int(scores.get("place") or 0), "isCorrect": bool(scores.get("place"))},
                "city": {"expected": city or None, "rawResponse": location_raw, "score": int(scores.get("city") or 0), "isCorrect": bool(scores.get("city"))},
            },
            "rawResponses": answers,
            "reviewRequired": bool(task11.get("review_required")),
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

    def manual_override_for(stage_result: dict) -> dict | None:
        override = stage_result.get("manualScoreOverride")
        if not isinstance(override, dict):
            return None
        score = override.get("overrideScore")
        if isinstance(score, bool) or not isinstance(score, (int, float)):
            return None
        return override

    def effective_score(stage_result: dict) -> int:
        override = manual_override_for(stage_result)
        if override:
            return int(override.get("overrideScore") or 0)
        return int(stage_result.get("score") or 0)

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
    stage_results_for_report = [
        (1, stage1),
        (2, stage2),
        (3, stage3),
        (4, stage4),
        (6, stage6),
        (7, stage7),
        (8, stage8),
        (9, stage9),
        (10, stage10),
        (11, stage11),
    ]
    manual_overrides = [
        {"stage": stage, **override}
        for stage, stage_result in stage_results_for_report
        for override in [manual_override_for(stage_result)]
        if override
    ]
    pending_stages = [
        stage
        for stage, stage_result in stage_results_for_report
        if stage_result.get("gradingStatus") == "pending"
        and not manual_override_for(stage_result)
    ]

    total = (
        None
        if pending_stages
        else sum(effective_score(stage_result) for _, stage_result in stage_results_for_report)
    )
    education_years = metadata.get("educationYears")
    education_bonus = 1 if isinstance(education_years, int) and education_years <= 12 else 0
    total_with_education = min(30, total + education_bonus) if total is not None else None

    completed_stage_count = 0
    for stage in range(1, 12):
        track = track_b if stage in {7, 8} else track_a
        if result_for(track, stage):
            completed_stage_count += 1

    flags = []
    if effective_score(stage11) <= 3:
        flags.append("定向力得分偏低")
    if effective_score(stage10) <= 2:
        flags.append("延迟回忆得分偏低")
    if effective_score(stage6) <= 3:
        flags.append("注意力得分偏低")
    if effective_score(stage7) == 0:
        flags.append("句子复述未达到给分条件")
    if effective_score(stage8) == 0:
        flags.append("词语流畅性未达到给分条件")

    domain_scores = {
        "visuospatialExecutive_5": effective_score(stage1)
        + effective_score(stage2)
        + effective_score(stage3),
        "naming_3": effective_score(stage4),
        "attention_6": effective_score(stage6),
        "language_3": effective_score(stage7) + effective_score(stage8),
        "abstraction_2": None if 9 in pending_stages else effective_score(stage9),
        "delayedRecall_5": effective_score(stage10),
        "orientation_6": effective_score(stage11),
    }

    return {
        "riskLevel": None,
        "completedStageCount": completed_stage_count,
        "flags": flags,
        "manualOverrides": manual_overrides,
        "summary": (
            "MoCA 8.3 自动评分待第 9 题异步判定完成。"
            if pending_stages
            else f"MoCA 8.3 自动评分：{total}/30，教育加分后 {total_with_education}/30。"
        ),
        "generatedBy": _SCORING_VERSION,
        "battery": "moca-8.3-mandarin",
        "confidence": 0.72 if completed_stage_count >= 10 else 0.58,
        "scale": {
            "mocaExact": {
                "domainScores": domain_scores,
                "total_30": total,
                "totalWithEducation_30": total_with_education,
                "educationBonusApplied": education_bonus,
                "isMoCAExact": not pending_stages,
                "gradingPendingStages": pending_stages,
                "note": (
                    "Stage 9 is still awaiting asynchronous grading; no total is available."
                    if pending_stages
                    else "Stage 5 is recorded as a learning stage and does not contribute to the 30-point total."
                ),
            },
            "mocaPartial": (drawing_report.get("scale") or {}).get("mocaPartial"),
        },
        "mocaCoverage": {
            "covered": [f"stage_{stage}" for stage in range(1, 12) if stage != 5] + ["stage_5_learning"],
            "missing_or_weak": [],
            "question_bank_improvements": [
                "Replace hard-coded vigilance timing windows with bank-driven timing metadata.",
            ],
        },
    }
