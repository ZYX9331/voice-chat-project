"""Mechanical LLM helpers shared by AD test runtime services."""

from __future__ import annotations

import json
import re
from typing import Any


ABSTRACTION_SYSTEM_PROMPT = """你是 MoCA 抽象思维任务的评分助手。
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


def is_ark_configured() -> bool:
    from app.core.config import ARK_API_KEY, ARK_MODEL

    return bool(ARK_API_KEY and ARK_MODEL)


async def call_ark_chat(
    *,
    system_prompt: str,
    user_payload: str,
    max_tokens: int,
    temperature: int | float = 0,
    timeout: int | float = 30,
) -> str:
    from app.core.config import ARK_API_KEY, ARK_BASE_URL, ARK_MODEL

    if not ARK_API_KEY or not ARK_MODEL:
        raise RuntimeError("ARK chat is not configured")

    import httpx

    async with httpx.AsyncClient(timeout=timeout) as client:
        response = await client.post(
            f"{ARK_BASE_URL}/chat/completions",
            headers={
                "Authorization": f"Bearer {ARK_API_KEY}",
                "Content-Type": "application/json",
            },
            json={
                "model": ARK_MODEL,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_payload},
                ],
                "temperature": temperature,
                "max_tokens": max_tokens,
            },
        )
        response.raise_for_status()
    return response.json().get("choices", [{}])[0].get("message", {}).get("content", "")


async def call_ark_report_json(
    *,
    system_prompt: str,
    payload: dict[str, Any],
    max_tokens: int,
    temperature: int | float = 0,
    timeout: int | float = 30,
) -> dict:
    content = await call_ark_chat(
        system_prompt=system_prompt,
        user_payload=json.dumps(payload, ensure_ascii=False),
        max_tokens=max_tokens,
        temperature=temperature,
        timeout=timeout,
    )
    return extract_report_json(content)


def extract_report_json(content: str) -> dict:
    if "<report_facing>" in content:
        match = re.search(r"<report_facing>\s*(\{.*?\})\s*</report_facing>", content, re.S)
        json_text = match.group(1) if match else content
    else:
        json_text = content
    return json.loads(json_text.strip())
