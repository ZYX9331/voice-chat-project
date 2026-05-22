from app.features.companion.strategies.base import (
    CompanionStrategy,
    CompanionStrategyContext,
    CompanionStrategyResult,
)


class MicroPromptStrategy(CompanionStrategy):
    strategy_name = "micro_prompt"

    def can_handle(self, ctx: CompanionStrategyContext) -> bool:
        return ctx.trigger_reason in ("idle_timeout", "reopen_session")

    def build_prompt_context(self, ctx: CompanionStrategyContext) -> CompanionStrategyResult:
        return CompanionStrategyResult(
            strategy_name=self.strategy_name,
            topic_type="micro_prompt",
            trigger_reason=ctx.trigger_reason,
            style_hint="light guidance with one concise question",
            prompt_context=(
                "Generate one light prompt or a small question that helps the user keep talking "
                "without sounding forceful."
            ),
            user_visible_goal="light continuation prompt",
        )

