"""
Fluency task service - LLM vegetable recognition + session management.
"""

import asyncio
import json
from typing import TypedDict

VEG_TARGET = 11
FLUENCY_TASK_INSTRUCTION = (
    "请您从现在开始，在一分钟内尽量多说蔬菜的名字。想到一个说一个，重复的不算，不着急，直接开始就可以。"
)

FLUENCY_SYSTEM_PROMPT = """你是 MoCA 词语流畅性任务的蔬菜识别助手。
你会收到一个 JSON 输入：
{
  "task_instruction": str,
  "previous_tail_is_nonveg": bool,
  "already_valid": [...],
  "batch": [...]
}

你必须：
1. 将每个 ASR 片段拆分成独立词语。
2. 判断每个词语是否是蔬菜，允许常见同义表达，例如“番茄”等于“西红柿”。
3. already_valid 里已有的词不要再次计入 new_vegetable_words。
4. 统计本批最后一个词是否是非蔬菜。
5. task_instruction 只是出题提示语，不是患者答案。如果 batch 里出现“蔬菜的名字”“重复的不算”“直接开始”“我说完了”等提示语回声或流程语，一律不要计入蔬菜词。
6. 只有明确说出的蔬菜名称才算有效，不要把类别词“蔬菜”、元话语、犹豫词、问句、提示语回声记成蔬菜。

report_facing 输出以下 JSON：
{
  "word_results": [{"word": str, "is_vegetable": bool}],
  "new_vegetable_words": [str],
  "new_vegetable_count": int,
  "tail_is_nonveg": bool
}"""


class WordResult(TypedDict):
    word: str
    is_vegetable: bool


class BatchResult(TypedDict):
    word_results: list[WordResult]
    new_vegetable_words: list[str]
    new_vegetable_count: int
    tail_is_nonveg: bool


class FluencySession(TypedDict):
    all_asr_segments: list[str]
    valid_vegetables: list[str]
    invalid_terms: list[str]
    word_results: list[WordResult]
    repetition_count: int
    consecutive_nonveg: int
    tail_is_nonveg: bool
    reminder_given: bool
    reached_11: bool
    batch_buffer: list[str]
    score: int | None
    llm_lock: asyncio.Lock


fluency_sessions: dict[str, FluencySession] = {}


def create_fluency_session() -> FluencySession:
    return FluencySession(
        all_asr_segments=[],
        valid_vegetables=[],
        invalid_terms=[],
        word_results=[],
        repetition_count=0,
        consecutive_nonveg=0,
        tail_is_nonveg=False,
        reminder_given=False,
        reached_11=False,
        batch_buffer=[],
        score=None,
        llm_lock=asyncio.Lock(),
    )


def record_segment(session: FluencySession, text: str) -> None:
    text = text.strip()
    if text:
        session["all_asr_segments"].append(text)


def apply_batch_result(session: FluencySession, result: BatchResult) -> None:
    existing_valid = set(session["valid_vegetables"])
    new_words: list[str] = []
    for word in result.get("new_vegetable_words", []):
        normalized = str(word or "").strip()
        if not normalized or normalized in existing_valid or normalized in new_words:
            continue
        new_words.append(normalized)
    if new_words:
        session["valid_vegetables"].extend(new_words)

    vegetable_hits = 0
    for item in result.get("word_results", []):
        word = str(item.get("word") or "").strip()
        is_vegetable = bool(item.get("is_vegetable"))
        if not word:
            continue
        session["word_results"].append({"word": word, "is_vegetable": is_vegetable})
        if is_vegetable:
            vegetable_hits += 1
        else:
            session["invalid_terms"].append(word)

    session["repetition_count"] += max(0, vegetable_hits - len(new_words))
    session["tail_is_nonveg"] = bool(result.get("tail_is_nonveg", False))


def persist_result_snapshot(user_id: str, session: FluencySession) -> None:
    from app.features.ad_test.service import merge_ad_test_stage_result_fields

    valid_terms = list(dict.fromkeys(session["valid_vegetables"]))
    merge_ad_test_stage_result_fields(
        user_id,
        8,
        {
            "score": int(session["score"] or 0),
            "maxScore": 1,
            "scoringVersion": "stage8-fluency-llm-v1",
            "validTerms": valid_terms,
            "validCount": len(valid_terms),
            "repetitionCount": int(session["repetition_count"] or 0),
            "invalidTerms": list(session["invalid_terms"]),
            "transcripts": list(session["all_asr_segments"]),
            "wordResults": list(session["word_results"]),
        },
        track_hint="trackB",
    )


async def process_batch(
    already_valid: list[str],
    batch: list[str],
    tail_is_nonveg: bool,
) -> BatchResult | None:
    """Call LLM to classify vegetables in a batch."""
    from app.core.config import ARK_API_KEY, ARK_MODEL, ARK_BASE_URL
    import httpx

    if not ARK_API_KEY or not ARK_MODEL:
        return BatchResult(
            word_results=[],
            new_vegetable_words=[],
            new_vegetable_count=0,
            tail_is_nonveg=tail_is_nonveg,
        )

    prompt = json.dumps(
        {
            "task_instruction": FLUENCY_TASK_INSTRUCTION,
            "previous_tail_is_nonveg": tail_is_nonveg,
            "already_valid": already_valid,
            "batch": batch,
        },
        ensure_ascii=False,
    )

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                f"{ARK_BASE_URL}/chat/completions",
                headers={
                    "Authorization": f"Bearer {ARK_API_KEY}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": ARK_MODEL,
                    "messages": [
                        {"role": "system", "content": FLUENCY_SYSTEM_PROMPT},
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0,
                    "max_tokens": 512,
                },
            )
            resp.raise_for_status()
            data = resp.json()

        content = data.get("choices", [{}])[0].get("message", {}).get("content", "")

        if "<report_facing>" in content:
            start = content.index("<report_facing>") + len("<report_facing>")
            end = content.index("</report_facing>") if "</report_facing>" in content else len(content)
            json_str = content[start:end].strip()
        else:
            json_str = content.strip()

        result = json.loads(json_str)
        return BatchResult(
            word_results=result.get("word_results", []),
            new_vegetable_words=result.get("new_vegetable_words", []),
            new_vegetable_count=result.get("new_vegetable_count", 0),
            tail_is_nonveg=result.get("tail_is_nonveg", tail_is_nonveg),
        )
    except Exception as e:
        print(f"[fluency] LLM batch failed: {e}")
        return BatchResult(
            word_results=[],
            new_vegetable_words=[],
            new_vegetable_count=0,
            tail_is_nonveg=tail_is_nonveg,
        )
