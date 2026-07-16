"""
Fluency task service - LLM vegetable recognition + session management.
"""

import asyncio
import json
from typing import TypedDict

from app.features.ad_test.fluency_lexicon import (
    canonicalize_vegetable,
    split_fluency_terms,
)

VEG_TARGET = 11
LLM_UNKNOWN_BATCH_SIZE = 2
FLUENCY_TASK_INSTRUCTION = (
    "请您从现在开始，在一分钟内尽量多说蔬菜的名字。想到一个说一个，重复的不算，不着急，直接开始就可以。"
)

FLUENCY_SYSTEM_PROMPT = """你是 MoCA 词语流畅性任务的蔬菜识别助手。
你会收到一个 JSON 输入：
{
  "task_instruction": str,
  "previous_tail_is_nonveg": bool,
  "already_valid": [...],
  "batch": ["仅包含本地词库无法确认的候选词"]
}

你必须：
1. batch 的每一项都是一个待确认词，逐项判断是否为蔬菜；不要新增、合并或遗漏词。
2. 判断为蔬菜时，为 canonical 输出规范名称；允许别名，例如“番茄”等于“西红柿”。
3. already_valid 里已有的词不要再次计入 new_vegetable_words。
4. 统计本批最后一个词是否是非蔬菜。
5. task_instruction 只是题目上下文，不是患者答案。类别词“蔬菜”、元话语、犹豫词、问句、提示语回声都不是蔬菜。

report_facing 输出以下 JSON：
{
  "word_results": [{"word": str, "is_vegetable": bool, "canonical": str | null}],
  "new_vegetable_words": [str],
  "new_vegetable_count": int,
  "tail_is_nonveg": bool
}"""


class WordResult(TypedDict):
    word: str
    is_vegetable: bool
    canonical: str | None
    source: str


class BatchResult(TypedDict):
    word_results: list[WordResult]
    new_vegetable_words: list[str]
    new_vegetable_count: int
    tail_is_nonveg: bool


class FluencySession(TypedDict):
    all_asr_segments: list[str]
    valid_vegetables: list[str]
    invalid_terms: list[str]
    unresolved_terms: list[str]
    word_results: list[WordResult]
    repetition_count: int
    consecutive_nonveg: int
    tail_is_nonveg: bool
    reminder_given: bool
    reached_11: bool
    batch_buffer: list[str]
    score: int | None
    llm_lock: asyncio.Lock
    llm_tasks: set[asyncio.Task[None]]
    finalize_requested: bool
    finalized: bool
    finalization_task: asyncio.Task[None] | None


fluency_sessions: dict[str, FluencySession] = {}


def create_fluency_session() -> FluencySession:
    return FluencySession(
        all_asr_segments=[],
        valid_vegetables=[],
        invalid_terms=[],
        unresolved_terms=[],
        word_results=[],
        repetition_count=0,
        consecutive_nonveg=0,
        tail_is_nonveg=False,
        reminder_given=False,
        reached_11=False,
        batch_buffer=[],
        score=None,
        llm_lock=asyncio.Lock(),
        llm_tasks=set(),
        finalize_requested=False,
        finalized=False,
        finalization_task=None,
    )


def record_segment(session: FluencySession, text: str) -> None:
    text = text.strip()
    if text:
        session["all_asr_segments"].append(text)


def process_local_segment(session: FluencySession, text: str) -> BatchResult:
    """Persist a stable ASR delta and classify every known vegetable locally."""
    record_segment(session, text)
    local_terms, unknown_terms = split_fluency_terms(text)
    result: BatchResult = {
        "word_results": local_terms,
        "new_vegetable_words": [item["canonical"] for item in local_terms],
        "new_vegetable_count": len(local_terms),
        "tail_is_nonveg": False,
    }
    session["batch_buffer"].extend(unknown_terms)
    return result


def apply_batch_result(session: FluencySession, result: BatchResult) -> None:
    existing_valid = set(session["valid_vegetables"])
    new_words: list[str] = []
    word_results = result.get("word_results", [])
    for item in word_results:
        if not bool(item.get("is_vegetable")):
            continue
        word = str(item.get("canonical") or item.get("word") or "").strip()
        normalized = canonicalize_vegetable(word) or word
        if not normalized or normalized in existing_valid or normalized in new_words:
            continue
        new_words.append(normalized)
    for word in result.get("new_vegetable_words", []):
        normalized = canonicalize_vegetable(word) or str(word or "").strip()
        if not normalized or normalized in existing_valid or normalized in new_words:
            continue
        new_words.append(normalized)
    if new_words:
        session["valid_vegetables"].extend(new_words)

    vegetable_hits = 0
    for item in word_results:
        word = str(item.get("word") or "").strip()
        is_vegetable = bool(item.get("is_vegetable"))
        source = str(item.get("source") or "llm")
        canonical = str(item.get("canonical") or "").strip() or None
        if not word:
            continue
        session["word_results"].append(
            {
                "word": word,
                "is_vegetable": is_vegetable,
                "canonical": canonical,
                "source": source,
            }
        )
        if is_vegetable:
            vegetable_hits += 1
        elif source == "unresolved":
            session["unresolved_terms"].append(word)
        else:
            session["invalid_terms"].append(word)

    session["repetition_count"] += max(0, vegetable_hits - len(new_words))
    session["tail_is_nonveg"] = bool(result.get("tail_is_nonveg", False))


def persist_result_snapshot(
    user_id: str,
    session: FluencySession,
    *,
    grading_status: str = "completed",
) -> None:
    from app.features.ad_test.service import merge_ad_test_stage_result_fields

    valid_terms = list(dict.fromkeys(session["valid_vegetables"]))
    merge_ad_test_stage_result_fields(
        user_id,
        8,
        {
            "score": int(session["score"] or 0),
            "maxScore": 1,
            "gradingStatus": grading_status,
            "scoringVersion": "stage8-fluency-local-llm-v2",
            "classificationStrategy": "local-vocabulary-with-llm-fallback-v1",
            "validTerms": valid_terms,
            "validCount": len(valid_terms),
            "repetitionCount": int(session["repetition_count"] or 0),
            "invalidTerms": list(session["invalid_terms"]),
            "unresolvedTerms": list(session["unresolved_terms"]),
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
        return _unresolved_batch_result(batch, tail_is_nonveg)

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
        raw_word_results = result.get("word_results", [])
        if not isinstance(raw_word_results, list):
            return _unresolved_batch_result(batch, tail_is_nonveg)
        word_results: list[WordResult] = []
        returned_words: set[str] = set()
        for item in raw_word_results:
            if not isinstance(item, dict):
                continue
            word = str(item.get("word") or "").strip()
            if not word:
                continue
            is_vegetable = bool(item.get("is_vegetable"))
            canonical = (
                canonicalize_vegetable(item.get("canonical") or word)
                or str(item.get("canonical") or word).strip()
            )
            word_results.append(
                {
                    "word": word,
                    "is_vegetable": is_vegetable,
                    "canonical": canonical if is_vegetable else None,
                    "source": "llm",
                }
            )
            returned_words.add(word)
        for word in batch:
            if word not in returned_words:
                word_results.append(
                    {
                        "word": word,
                        "is_vegetable": False,
                        "canonical": None,
                        "source": "unresolved",
                    }
                )
        if not word_results:
            return _unresolved_batch_result(batch, tail_is_nonveg)
        return BatchResult(
            word_results=word_results,
            new_vegetable_words=[
                str(item["canonical"] or item["word"])
                for item in word_results
                if item["is_vegetable"]
            ],
            new_vegetable_count=sum(1 for item in word_results if item["is_vegetable"]),
            tail_is_nonveg=not bool(word_results[-1]["is_vegetable"]),
        )
    except Exception as exc:
        print(f"[fluency] LLM batch failed: {exc}")
        return _unresolved_batch_result(batch, tail_is_nonveg)


def _unresolved_batch_result(batch: list[str], tail_is_nonveg: bool) -> BatchResult:
    return BatchResult(
        word_results=[
            {
                "word": word,
                "is_vegetable": False,
                "canonical": None,
                "source": "unresolved",
            }
            for word in batch
        ],
        new_vegetable_words=[],
        new_vegetable_count=0,
        tail_is_nonveg=tail_is_nonveg,
    )
