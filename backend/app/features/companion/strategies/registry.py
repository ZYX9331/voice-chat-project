from app.features.companion.strategies.base import CompanionStrategyContext, CompanionStrategyResult
from app.features.companion.strategies.light_checkin import LightCheckinStrategy
from app.features.companion.strategies.topic_continue import TopicContinueStrategy
from app.features.companion.strategies.micro_prompt import MicroPromptStrategy

_TOPIC_CONTINUE = TopicContinueStrategy()
_LIGHT_CHECKIN = LightCheckinStrategy()
_MICRO_PROMPT = MicroPromptStrategy()


def resolve_proactive_strategy(ctx: CompanionStrategyContext) -> CompanionStrategyResult:
    if ctx.trigger_reason == "reopen_session":
        if _TOPIC_CONTINUE.can_handle(ctx):
            return _TOPIC_CONTINUE.build_prompt_context(ctx)
        return _LIGHT_CHECKIN.build_prompt_context(ctx)

    if ctx.trigger_reason == "idle_timeout":
        if _TOPIC_CONTINUE.can_handle(ctx):
            return _TOPIC_CONTINUE.build_prompt_context(ctx)
        if not ctx.has_topic:
            return _MICRO_PROMPT.build_prompt_context(ctx)
        return _LIGHT_CHECKIN.build_prompt_context(ctx)

    return _LIGHT_CHECKIN.build_prompt_context(ctx)

