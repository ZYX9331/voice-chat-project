import json

import httpx

from app.core.config import (
    ARK_API_KEY,
    ARK_MODEL,
    ARK_BASE_URL,
    ARK_TIMEOUT_SEC,
    ARK_MAX_TOKENS,
    ARK_SYSTEM_PROMPT,
    ARK_PROMPT_SCREENING,
    ARK_PROMPT_COMPANION,
)
from app.core.utils import make_user_message
from app.features.chat.prompt_layers import (
    build_screening_stage_prompt,
    compose_layered_system_prompt,
)
from app.features.chat.structured_reply import (
    build_structured_reply_meta,
    parse_structured_reply,
)

_PROMPT_PRESETS = {
    "screening": ARK_PROMPT_SCREENING,
    "companion": ARK_PROMPT_COMPANION,
}
_DEFAULT_PROMPT_MODE = "screening"


def require_ark_env():
    missing = []

    if not ARK_API_KEY:
        missing.append("ARK_API_KEY")
    if not ARK_MODEL:
        missing.append("ARK_MODEL")
    if not ARK_BASE_URL:
        missing.append("ARK_BASE_URL")

    if missing:
        raise RuntimeError(f"Missing Ark environment variables: {', '.join(missing)}")


async def build_chat_messages(
    session_id: str,
    user_text: str,
    history_provider,
    system_prompt: str = ARK_SYSTEM_PROMPT,
) -> list[dict[str, str]]:
    history = await history_provider(session_id)
    return [
        {"role": "system", "content": system_prompt},
        *history,
        {"role": "user", "content": user_text},
    ]


def resolve_system_prompt(
    prompt_mode: str | None,
    system_prompt_override: str | None,
    stage: int | None = None,
) -> tuple[str, str]:
    mode = (prompt_mode or "").strip().lower()
    if mode not in _PROMPT_PRESETS:
        mode = _DEFAULT_PROMPT_MODE
    override = (system_prompt_override or "").strip()
    mode_prompt = override or _PROMPT_PRESETS[mode]
    stage_prompt = build_screening_stage_prompt(stage) if mode == "screening" else ""
    system_prompt = compose_layered_system_prompt(mode_prompt, stage_prompt)
    return mode, system_prompt


async def call_chat_model(messages: list[dict[str, str]]) -> str:
    require_ark_env()

    url = f"{ARK_BASE_URL}/chat/completions"
    headers = {
        "Authorization": f"Bearer {ARK_API_KEY}",
        "Content-Type": "application/json",
    }
    body = {
        "model": ARK_MODEL,
        "messages": messages,
        "max_tokens": ARK_MAX_TOKENS,
        "stream": False,
    }

    async with httpx.AsyncClient(timeout=ARK_TIMEOUT_SEC) as client:
        resp = await client.post(url, headers=headers, json=body)

    if resp.status_code != 200:
        raise RuntimeError(
            f"Ark request failed: HTTP {resp.status_code} {resp.text[:1500]}"
        )

    data = resp.json()

    try:
        text = data["choices"][0]["message"]["content"]
    except Exception:
        raise RuntimeError(f"Ark returned an unexpected payload: {str(data)[:1500]}")

    if text is None:
        raise RuntimeError("Ark returned empty content.")

    if isinstance(text, list):
        text = "".join(
            part.get("text", "")
            for part in text
            if isinstance(part, dict)
        )

    text = str(text).strip()
    if not text:
        raise RuntimeError("Ark returned an empty string.")

    return text


async def iter_ark_stream(messages: list[dict[str, str]]):
    require_ark_env()

    url = f"{ARK_BASE_URL}/chat/completions"
    headers = {
        "Authorization": f"Bearer {ARK_API_KEY}",
        "Content-Type": "application/json",
    }
    body = {
        "model": ARK_MODEL,
        "messages": messages,
        "max_tokens": ARK_MAX_TOKENS,
        "stream": True,
    }

    async with httpx.AsyncClient(timeout=ARK_TIMEOUT_SEC) as client:
        async with client.stream("POST", url, headers=headers, json=body) as resp:
            if resp.status_code != 200:
                error_text = await resp.aread()
                raise RuntimeError(
                    f"Ark stream request failed: HTTP {resp.status_code} {error_text[:1500]}"
                )

            async for line in resp.aiter_lines():
                if not line:
                    continue
                if not line.startswith("data:"):
                    continue

                data_str = line[5:].strip()
                if not data_str:
                    continue
                if data_str == "[DONE]":
                    break

                try:
                    data = json.loads(data_str)
                except Exception:
                    continue

                try:
                    choice = (data.get("choices") or [])[0]
                    delta = (choice.get("delta") or {}).get("content") or ""
                except Exception:
                    delta = ""

                if delta:
                    yield delta


async def generate_reply_with_memory(
    session_id: str,
    user_text: str,
    history_provider,
    append_chat_turn_func,
    user_message: dict | None = None,
    system_prompt: str = ARK_SYSTEM_PROMPT,
) -> tuple[str, dict]:
    messages = await build_chat_messages(
        session_id, user_text, history_provider, system_prompt=system_prompt
    )
    raw_assistant_text = await call_chat_model(messages)
    structured_reply = parse_structured_reply(raw_assistant_text)
    assistant_text = structured_reply.patient_text
    if user_message is None:
        user_message = make_user_message(user_text, input_type="text")
    session = await append_chat_turn_func(
        session_id,
        user_message,
        assistant_text,
        build_structured_reply_meta(structured_reply),
    )
    return assistant_text, session


def _build_history_snippet(history: list[dict[str, str]], max_items: int = 6) -> str:
    lines = []
    for item in history[-max_items:]:
        role = item.get("role") or ""
        content = (item.get("content") or "").strip()
        if not content:
            continue
        label = "User" if role == "user" else "Assistant"
        lines.append(f"{label}: {content}")
    return "\n".join(lines)


async def generate_companion_proactive_message(
    history: list[dict[str, str]],
    system_prompt: str,
    topic_type: str,
    trigger_reason: str,
    last_topic_type: str | None = None,
    strategy_name: str | None = None,
    prompt_context: str | None = None,
    style_hint: str | None = None,
    user_visible_goal: str | None = None,
) -> str:
    context = _build_history_snippet(history)
    avoid_note = (
        f"Avoid repeating the previous topic type: {last_topic_type}."
        if last_topic_type
        else ""
    )
    system_text = (
        f"{system_prompt}\n"
        "You are generating one proactive companion opener.\n"
        "Reply in Chinese, keep it brief, natural, low-pressure, and focus on one topic only.\n"
        f"Topic type: {topic_type}. Trigger reason: {trigger_reason}. "
        f"{avoid_note}"
    )
    if strategy_name:
        system_text = f"{system_text}\nStrategy: {strategy_name}"
    if style_hint:
        system_text = f"{system_text}\nStyle hint: {style_hint}"
    if user_visible_goal:
        system_text = f"{system_text}\nUser-visible goal: {user_visible_goal}"

    user_text = "Generate one proactive opening line."
    prompt_context = (prompt_context or "").strip()
    if prompt_context:
        user_text = f"{prompt_context}\n{user_text}"
    if context:
        user_text = f"Recent conversation:\n{context}\n\n{user_text}"

    messages = [
        {"role": "system", "content": system_text},
        {"role": "user", "content": user_text},
    ]
    text = await call_chat_model(messages)
    text = text.strip().replace("\n", " ")
    if len(text) > 60:
        text = text[:60].rstrip()
    return text
