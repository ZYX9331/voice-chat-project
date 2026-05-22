from app.features.companion.strategies.base import (
    CompanionStrategy,
    CompanionStrategyContext,
    CompanionStrategyResult,
)


class LightCheckinStrategy(CompanionStrategy):
    strategy_name = "light_checkin"

    def can_handle(self, ctx: CompanionStrategyContext) -> bool:
        return ctx.trigger_reason in ("idle_timeout", "reopen_session")

    def build_prompt_context(self, ctx: CompanionStrategyContext) -> CompanionStrategyResult:
        return CompanionStrategyResult(
            strategy_name=self.strategy_name,
            topic_type="light_checkin",
            trigger_reason=ctx.trigger_reason,
            style_hint="brief, warm, and low-pressure",
            prompt_context=(
                "Generate a short, gentle check-in or opener. "
                "Avoid pressure and follow-up interrogation. Keep it natural and concise."
            ),
            user_visible_goal="gentle check-in",
        )

