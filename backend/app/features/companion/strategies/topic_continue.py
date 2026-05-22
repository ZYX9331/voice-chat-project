from app.features.companion.strategies.base import (
    CompanionStrategy,
    CompanionStrategyContext,
    CompanionStrategyResult,
)


class TopicContinueStrategy(CompanionStrategy):
    strategy_name = "topic_continue"

    def can_handle(self, ctx: CompanionStrategyContext) -> bool:
        if ctx.trigger_reason not in ("idle_timeout", "reopen_session"):
            return False
        return ctx.has_topic or bool(ctx.last_topic_type)

    def build_prompt_context(self, ctx: CompanionStrategyContext) -> CompanionStrategyResult:
        return CompanionStrategyResult(
            strategy_name=self.strategy_name,
            topic_type="topic_continue",
            trigger_reason=ctx.trigger_reason,
            style_hint="continue the prior context without sounding like a reset",
            prompt_context=(
                "Based on the recent conversation, generate one short follow-up line that "
                "naturally continues the earlier topic and avoids a hard restart."
            ),
            user_visible_goal="continue the topic",
        )

