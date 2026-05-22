import re
from collections import Counter
from math import floor


COOKIE_THEFT_UNITS = {
    "has_mother": ("妈妈", "母亲", "女人", "女士", "洗碗", "大人"),
    "has_spilled_water": ("水溢", "水流", "溢出来", "流出来", "漏水"),
    "has_boy": ("男孩", "小孩", "孩子", "儿子"),
    "has_falling_stool": ("凳子倒", "椅子倒", "摔", "跌", "不稳"),
    "has_cookie_jar": ("饼干罐", "罐子", "瓶子"),
    "has_cookies": ("饼干", "点心"),
    "has_boy_reaching": ("伸手", "够", "拿", "取"),
    "has_boy_on_stool": ("站在凳", "站在椅", "踩着凳", "踩着椅"),
    "has_tap_running": ("水龙头", "龙头", "开着水"),
    "has_window": ("窗", "窗帘"),
    "has_sink": ("水槽", "洗碗池", "池子"),
    "has_dishes": ("碗", "盘", "碟"),
    "has_cabinet": ("柜", "橱", "架子"),
    "has_mother_unaware": ("没注意", "没看见", "背对", "不知道"),
    "has_water_on_floor": ("地上", "地板", "流到地"),
}

NAMING_ITEMS = [
    ("手表", ("手表", "表", "腕表")),
    ("铅笔", ("铅笔", "笔")),
    ("眼镜", ("眼镜",)),
    ("剪刀", ("剪刀",)),
    ("扳手", ("扳手", "扳子")),
    ("望远镜", ("望远镜",)),
    ("天平", ("天平", "秤")),
    ("犀牛", ("犀牛",)),
    ("蜗牛", ("蜗牛",)),
    ("调色板", ("调色板", "颜料盘")),
]

ANIMAL_WORDS = {
    "猫", "狗", "牛", "羊", "马", "猪", "鸡", "鸭", "鹅", "鱼", "鸟", "虎",
    "老虎", "狮子", "猴", "猴子", "兔", "兔子", "蛇", "大象", "熊", "狼",
    "狐狸", "鹿", "熊猫", "长颈鹿", "斑马", "犀牛", "河马", "老鼠", "松鼠",
    "青蛙", "乌龟", "鲸鱼", "海豚", "鲨鱼", "企鹅", "孔雀", "鸽子", "鹰",
}


def _normalize_text(text: str | None) -> str:
    return re.sub(r"\s+", "", text or "")


def _contains_any(text: str, keywords: tuple[str, ...]) -> bool:
    return any(keyword in text for keyword in keywords)


def _split_terms(text: str) -> list[str]:
    return re.findall(r"[\u4e00-\u9fffA-Za-z0-9]+", text or "")


def score_stage1(transcripts: list[str]) -> dict:
    text = _normalize_text("。".join(transcripts))
    hesitation_count = sum(text.count(word) for word in ("嗯", "呃", "那个", "这个", "就是"))
    terms = _split_terms(text)
    counts = Counter(terms)
    repetition_count = sum(count - 1 for count in counts.values() if count > 1)
    concrete_hits = sum(
        text.count(word)
        for word in ("今天", "早饭", "家", "路", "孩子", "工作", "医院", "公园", "买菜")
    )
    if len(text) >= 80 and concrete_hits >= 2:
        info_density = "high"
    elif len(text) >= 30:
        info_density = "medium"
    else:
        info_density = "low"
    return {
        "is_off_topic": False,
        "hesitation_count": hesitation_count,
        "repetition_count": repetition_count,
        "info_density": info_density,
        "transcript_length": len(text),
    }


def score_stage2(transcripts: list[str]) -> dict:
    text = _normalize_text("。".join(transcripts))
    result = {
        key: _contains_any(text, keywords)
        for key, keywords in COOKIE_THEFT_UNITS.items()
    }
    core_logic = [
        result["has_mother"],
        result["has_spilled_water"] or result["has_tap_running"],
        result["has_boy"],
        result["has_cookies"] or result["has_cookie_jar"],
    ]
    if all(core_logic) and (
        result["has_mother_unaware"] or result["has_falling_stool"]
    ):
        logic_level = 2
    elif sum(core_logic) >= 3:
        logic_level = 1
    else:
        logic_level = 0
    result["logic_level"] = logic_level
    result["iu_count"] = sum(1 for value in result.values() if value is True)
    return result


def score_stage3(stage3_snapshot: dict | None = None, stage3_responses: dict | None = None) -> dict:
    snapshot = stage3_snapshot or {}
    responses = stage3_responses or {}

    digit_trials = snapshot.get("digitSpanTrials") or []
    digit_response_map = {
        item.get("trialId"): item
        for item in (responses.get("digit_spans") or [])
        if item.get("trialId")
    }
    scored_digit_trials = []
    digit_span_score = 0
    digit_span_total = 0
    for trial in digit_trials:
        score_value = int(trial.get("scoreValue") or 0)
        digit_span_total += score_value
        response = digit_response_map.get(trial.get("id")) or {}
        expected_digits = [int(item) for item in (trial.get("expectedDigits") or [])]
        selected_digits = [int(item) for item in (response.get("selectedDigits") or [])]
        is_correct = selected_digits == expected_digits
        if is_correct:
            digit_span_score += score_value
        scored_digit_trials.append(
            {
                "trialId": trial.get("id"),
                "mode": trial.get("mode"),
                "instruction": trial.get("instruction"),
                "promptDigits": trial.get("promptDigits") or [],
                "expectedDigits": expected_digits,
                "selectedDigits": selected_digits,
                "isCorrect": is_correct,
                "scoreValue": score_value,
                "createdAt": response.get("createdAt"),
            }
        )

    vigilance_task = snapshot.get("vigilanceTask") or {}
    vigilance_response = responses.get("vigilance") or {}
    vigilance_prompt = [int(item) for item in vigilance_task.get("promptDigits", [])]
    vigilance_target = vigilance_task.get("targetDigit")
    vigilance_expected_indices = [
        index for index, digit in enumerate(vigilance_prompt) if digit == vigilance_target
    ]
    vigilance_selected_indices = [
        int(item) for item in (vigilance_response.get("selectedIndices") or [])
    ]
    vigilance_hits = len(set(vigilance_selected_indices) & set(vigilance_expected_indices))
    vigilance_false_positives = len(set(vigilance_selected_indices) - set(vigilance_expected_indices))
    vigilance_misses = len(set(vigilance_expected_indices) - set(vigilance_selected_indices))
    vigilance_error_count = vigilance_false_positives + vigilance_misses
    vigilance_score = (
        1 if vigilance_prompt and vigilance_error_count <= int(vigilance_task.get("maxErrorsForPoint") or 1) else 0
    )

    serial_task = snapshot.get("serialSevensTask") or {}
    serial_response = responses.get("serial_sevens") or {}
    expected_answers = [int(item) for item in serial_task.get("expectedAnswers", [])]
    selected_answers = [int(item) for item in (serial_response.get("answers") or [])]
    serial_items = []
    serial_correct_count = 0
    for index, expected in enumerate(expected_answers):
        selected = selected_answers[index] if index < len(selected_answers) else None
        is_correct = selected == expected
        if is_correct:
            serial_correct_count += 1
        serial_items.append(
            {
                "index": index + 1,
                "expected": expected,
                "selected": selected,
                "isCorrect": is_correct,
            }
        )
    if serial_correct_count >= 4:
        serial_sevens_score = 3
    elif serial_correct_count >= 2:
        serial_sevens_score = 2
    elif serial_correct_count >= 1:
        serial_sevens_score = 1
    else:
        serial_sevens_score = 0

    return {
        "digit_span_score": digit_span_score,
        "digit_span_total": digit_span_total,
        "digit_span_trials": scored_digit_trials,
        "vigilance_score": vigilance_score,
        "vigilance_task": {
            "promptDigits": vigilance_prompt,
            "targetDigit": vigilance_target,
            "expectedIndices": vigilance_expected_indices,
            "selectedIndices": vigilance_selected_indices,
            "hits": vigilance_hits,
            "falsePositives": vigilance_false_positives,
            "misses": vigilance_misses,
            "errorCount": vigilance_error_count,
        },
        "serial_sevens_score": serial_sevens_score,
        "serial_sevens_total": 3,
        "serial_sevens": {
            "startNumber": serial_task.get("startNumber"),
            "expectedAnswers": expected_answers,
            "answers": selected_answers,
            "correctCount": serial_correct_count,
            "items": serial_items,
        },
        "attention_working_memory_score": digit_span_score + vigilance_score + serial_sevens_score,
        "attention_working_memory_total": 6,
        "completion_status": {
            "digit_span_answered": len([item for item in scored_digit_trials if item.get("selectedDigits")]),
            "digit_span_total": len(digit_trials),
            "vigilance_answered": bool(vigilance_response),
            "serial_sevens_answered": bool(serial_response),
            "is_complete": len([item for item in scored_digit_trials if item.get("selectedDigits")]) == len(digit_trials)
            and bool(vigilance_response)
            and bool(serial_response),
        },
    }


def score_stage4(transcripts: list[str]) -> dict:
    item_results = []
    correct_count = 0
    for index, (target, aliases) in enumerate(NAMING_ITEMS):
        transcript = _normalize_text(transcripts[index] if index < len(transcripts) else "")
        is_correct = _contains_any(transcript, aliases)
        if is_correct:
            paraphasia_type = "None"
            correct_count += 1
        elif transcript:
            paraphasia_type = "Circumlocution" if len(transcript) >= 8 else "Semantic"
        else:
            paraphasia_type = "NoResponse"
        item_results.append(
            {
                "index": index + 1,
                "target": target,
                "transcript": transcript,
                "is_correct": is_correct,
                "paraphasia_type": paraphasia_type,
            }
        )
    return {
        "correct_count": correct_count,
        "total": len(NAMING_ITEMS),
        "accuracy": correct_count / len(NAMING_ITEMS),
        "items": item_results,
    }


def score_stage5(transcripts: list[str], stage2_result: dict | None = None) -> dict:
    text = _normalize_text("。".join(transcripts))
    stage2_recall_count = 0
    if stage2_result:
        recalled_keys = [
            key
            for key, keywords in COOKIE_THEFT_UNITS.items()
            if stage2_result.get(key) and _contains_any(text, keywords)
        ]
        stage2_recall_count = len(recalled_keys)
    stage4_recall_count = sum(
        1 for _target, aliases in NAMING_ITEMS if _contains_any(text, aliases)
    )
    denominator = max(1, min(15, (stage2_result or {}).get("iu_count", 5) + len(NAMING_ITEMS)))
    recall_accuracy = min(1.0, (stage2_recall_count + stage4_recall_count) / denominator)
    return {
        "stage2_recall_count": stage2_recall_count,
        "stage4_recall_count": stage4_recall_count,
        "recall_accuracy": round(recall_accuracy, 3),
    }


def score_stage6(transcripts: list[str]) -> dict:
    text = _normalize_text("、".join(transcripts))
    tokens = []
    for animal in sorted(ANIMAL_WORDS, key=len, reverse=True):
        if animal in text:
            tokens.extend([animal] * text.count(animal))
    counts = Counter(tokens)
    valid_count = len(counts)
    perseveration_errors = sum(count - 1 for count in counts.values() if count > 1)
    rough_terms = _split_terms(text)
    category_errors = max(0, len(rough_terms) - len(tokens))
    return {
        "valid_count": valid_count,
        "perseveration_errors": perseveration_errors,
        "category_errors": category_errors,
    }


def score_stage7(transcripts: list[str]) -> dict:
    targets = [
        "今天天气很好",
        "他拿着一本书走进了房间",
        "如果明天不下雨我们就去公园散步",
    ]
    items = []
    for index, target in enumerate(targets):
        transcript = _normalize_text(transcripts[index] if index < len(transcripts) else "")
        overlap = len(set(target) & set(transcript))
        accuracy_rate = overlap / max(1, len(set(target)))
        items.append(
            {
                "index": index + 1,
                "target": target,
                "transcript": transcript,
                "edit_distance": abs(len(target) - len(transcript)),
                "semantic_similarity": round(accuracy_rate, 3),
                "accuracy_rate": round(accuracy_rate, 3),
            }
        )
    avg_accuracy = sum(item["accuracy_rate"] for item in items) / len(items)
    return {
        "items": items,
        "average_accuracy_rate": round(avg_accuracy, 3),
    }


def _to_int_score(value: float, max_score: int) -> int:
    return max(0, min(max_score, int(round(value))))


def build_moca_like_scale(results: dict, metadata: dict | None = None) -> dict:
    metadata = metadata or {}
    track_a = results.get("trackA") or {}
    track_b = results.get("trackB") or {}

    stage1 = (track_a.get("1") or {}).get("result") or {}
    stage2 = (track_a.get("2") or {}).get("result") or {}
    stage3 = (track_a.get("3") or {}).get("result") or {}
    stage4 = (track_a.get("4") or {}).get("result") or {}
    stage5 = (track_a.get("5") or {}).get("result") or {}
    stage6 = (track_a.get("6") or {}).get("result") or {}
    stage7 = (track_b.get("7") or {}).get("result") or {}

    visuospatial_executive = _to_int_score((stage2.get("logic_level", 0) / 2) * 5, 5)
    naming = _to_int_score((stage4.get("accuracy", 0.0) or 0.0) * 3, 3)
    attention = _to_int_score(
        (
            (stage3.get("attention_working_memory_score", 0) / max(1, stage3.get("attention_working_memory_total", 6))) * 3
        ),
        3,
    )
    language = _to_int_score(
        (
            (1 if stage1.get("info_density") in {"medium", "high"} else 0)
            + (1 if stage7.get("average_accuracy_rate", 0) >= 0.6 else 0)
            + (1 if stage6.get("valid_count", 0) >= 11 else 0)
        ),
        3,
    )
    abstraction = _to_int_score((stage2.get("logic_level", 0) / 2) * 2, 2)
    delayed_recall = _to_int_score((stage5.get("recall_accuracy", 0) or 0.0) * 5, 5)
    orientation = None

    observed_total = (
        visuospatial_executive
        + naming
        + attention
        + language
        + abstraction
        + delayed_recall
    )
    observed_max = 23
    estimated_without_orientation = round((observed_total / observed_max) * 30, 1)

    education_years = metadata.get("educationYears")
    education_bonus = 1 if isinstance(education_years, int) and education_years <= 12 else 0
    estimated_total_with_education = min(30.0, estimated_without_orientation + education_bonus)

    return {
        "domainScores": {
            "visuospatial_executive_5": visuospatial_executive,
            "naming_3": naming,
            "attention_3": attention,
            "language_3": language,
            "abstraction_2": abstraction,
            "delayed_recall_5": delayed_recall,
            "orientation_6": orientation,
        },
        "observedTotal_23": observed_total,
        "estimatedTotal_30": estimated_without_orientation,
        "estimatedTotalWithEducation_30": estimated_total_with_education,
        "educationBonusApplied": education_bonus,
        "isMoCAExact": False,
        "note": "This is a MoCA-like proxy score mapped from the 7-stage digital language screening, not an exact administered MoCA total.",
    }


def score_stage(
    stage: int,
    transcripts: list[str],
    existing_results: dict | None = None,
    *,
    stage3_snapshot: dict | None = None,
    stage3_responses: dict | None = None,
) -> tuple[str, dict] | None:
    existing_results = existing_results or {}
    if stage == 1:
        return "trackA", score_stage1(transcripts)
    if stage == 2:
        return "trackA", score_stage2(transcripts)
    if stage == 3:
        return "trackA", score_stage3(stage3_snapshot, stage3_responses)
    if stage == 4:
        return "trackA", score_stage4(transcripts)
    if stage == 5:
        stage2_result = (
            (existing_results.get("trackA") or {}).get("2") or {}
        ).get("result")
        return "trackA", score_stage5(transcripts, stage2_result)
    if stage == 6:
        return "trackA", score_stage6(transcripts)
    if stage == 7:
        return "trackB", score_stage7(transcripts)
    return None


def build_final_report(ad_test: dict) -> dict:
    results = ad_test.get("results") or {}
    track_a = results.get("trackA") or {}
    track_b = results.get("trackB") or {}
    flags = []

    stage1 = (track_a.get("1") or {}).get("result") or {}
    if stage1.get("info_density") == "low":
        flags.append("自发言语信息密度偏低")

    stage2 = (track_a.get("2") or {}).get("result") or {}
    if stage2.get("logic_level", 0) <= 0:
        flags.append("图片描述逻辑整合不足")

    stage5 = (track_a.get("5") or {}).get("result") or {}
    if stage5.get("recall_accuracy", 1) < 0.4:
        flags.append("延迟回忆准确率偏低")

    stage6 = (track_a.get("6") or {}).get("result") or {}
    if stage6.get("valid_count", 99) < 8:
        flags.append("语义流畅性动物命名数量偏低")

    stage7 = (track_b.get("7") or {}).get("result") or {}
    if stage7.get("average_accuracy_rate", 1) < 0.6:
        flags.append("复述准确率偏低")

    completed_stage_count = len(track_a) + len(track_b)
    risk_level = "low"
    if len(flags) >= 3:
        risk_level = "high"
    elif len(flags) >= 1:
        risk_level = "medium"

    moca_like = build_moca_like_scale(results, ad_test.get("metadata") or {})
    moca_coverage = {
        "covered": [
            "naming_proxy",
            "language_proxy",
            "delayed_recall_proxy",
            "attention_proxy",
            "abstraction_proxy",
            "visuospatial_executive_proxy",
        ],
        "missing_or_weak": [
            "orientation_exact",
            "digit_span_exact",
            "serial_subtraction_exact",
            "clock_drawing_exact",
            "cube_or_bed_copy_exact",
        ],
        "question_bank_improvements": [
            "Add exact orientation questions (year/month/date/week/place/city).",
            "Add exact digit span forward/backward items with strict scoring.",
            "Add exact serial subtraction sequence (60-7) item-level scoring.",
            "Add standardized visuospatial drawing scoring checklist (clock + 3D copy).",
            "Keep current language-rich stages for AD sensitivity but report them as digital-extended domains.",
        ],
    }
    return {
        "riskLevel": risk_level,
        "completedStageCount": completed_stage_count,
        "flags": flags,
        "summary": "；".join(flags) if flags else "本轮规则型筛查未发现明显异常信号",
        "scale": {
            "mocaLike": moca_like,
        },
        "mocaCoverage": moca_coverage,
        "generatedBy": "rule_based_fallback",
        "confidence": min(0.9, 0.4 + floor(completed_stage_count / 2) * 0.1),
    }
