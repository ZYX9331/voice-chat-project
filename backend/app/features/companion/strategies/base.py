from dataclasses import dataclass


@dataclass(frozen=True)
class CompanionStrategyContext:
    trigger_reason: str
    prompt_mode: str | None
    last_topic_type: str | None
    unanswered_count: int
    recent_messages: list[dict]
    has_topic: bool


@dataclass(frozen=True)
class CompanionStrategyResult:
    strategy_name: str
    topic_type: str
    prompt_context: str
    style_hint: str
    trigger_reason: str
    user_visible_goal: str | None = None


class CompanionStrategy:
    strategy_name: str = "base"

    def can_handle(self, ctx: CompanionStrategyContext) -> bool:
        return False

    def build_prompt_context(self, ctx: CompanionStrategyContext) -> CompanionStrategyResult:
        raise NotImplementedError
