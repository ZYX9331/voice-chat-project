from app.core.config import ARK_OUTPUT_FORMAT_PROMPT


def compose_layered_system_prompt(
    mode_prompt: str,
    stage_prompt: str | None = None,
) -> str:
    parts = [
        ARK_OUTPUT_FORMAT_PROMPT.strip(),
        (mode_prompt or "").strip(),
        (stage_prompt or "").strip(),
    ]
    return "\n\n".join(part for part in parts if part)


def build_screening_stage_prompt(stage: int | None) -> str:
    if stage is None:
        return ""
    return (
        "Stage context:\n"
        f"- Current screening stage: {stage}\n"
        "- Only handle the current stage objective.\n"
        "- Do not mix guidance, task rules, or conclusions from other stages.\n"
        "- Keep the reply short and directly usable for voice playback."
    )
