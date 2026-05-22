from datetime import datetime, timezone
import logging

from fastapi import APIRouter, HTTPException, Header

from app.features.auth.service import get_user_from_authorization
from app.features.chat.service import resolve_system_prompt, generate_companion_proactive_message
from app.features.companion.policy import evaluate_proactive_eligibility, has_topic_context
from app.features.companion.strategies.base import CompanionStrategyContext
from app.features.companion.strategies.registry import resolve_proactive_strategy
from app.core.models import CompanionProactiveRequest
from app.features.sessions.service import (
    get_session_detail as get_session_detail_service,
    append_assistant_initiative as append_assistant_initiative_service,
)
from app.core.utils import make_message

logger = logging.getLogger("companion.proactive")


def get_router(store_lock):
    router = APIRouter()

    def require_user(authorization: str | None):
        user = get_user_from_authorization(authorization)
        if not user:
            raise HTTPException(status_code=401, detail="invalid token")
        return user

    def build_recent_messages(session: dict) -> list[dict]:
        items = []
        for item in session.get("messages", [])[-6:]:
            role = item.get("role")
            text = (item.get("text") or "").strip()
            if role in ("user", "assistant") and text:
                items.append({"role": role, "content": text})
        return items

    async def get_session_detail(session_id: str, user_id: str) -> dict | None:
        async with store_lock:
            return get_session_detail_service(session_id, user_id)

    async def append_initiative(
        session_id: str,
        user_id: str,
        assistant_message: dict,
    ) -> dict | None:
        async with store_lock:
            return append_assistant_initiative_service(
                session_id, user_id, assistant_message
            )

    @router.post("/companion/proactive")
    async def proactive(
        payload: CompanionProactiveRequest,
        authorization: str | None = Header(default=None),
    ):
        user = require_user(authorization)
        sid = (payload.sessionId or "").strip()
        if not sid:
            raise HTTPException(status_code=400, detail="sessionId is required")
        event_type = (payload.eventType or "").strip()
        if event_type not in ("idle_timeout", "reopen_session"):
            raise HTTPException(status_code=400, detail="invalid eventType")

        session = await get_session_detail(sid, user.get("id"))
        if not session:
            raise HTTPException(status_code=404, detail="session not found")

        now = datetime.now(timezone.utc)
        eligibility = evaluate_proactive_eligibility(
            session,
            event_type,
            idle_sec=payload.idleSec,
            now=now,
        )
        if not eligibility.get("eligible"):
            logger.info(
                "proactive skipped trigger_reason=%s eligible=%s reason=%s session_id=%s user_id=%s prompt_mode=%s",
                event_type,
                False,
                eligibility.get("reason"),
                sid,
                user.get("id"),
                session.get("promptMode"),
            )
            return {"shouldInitiate": False}

        recent_messages = build_recent_messages(session)
        strategy_ctx = CompanionStrategyContext(
            trigger_reason=event_type,
            prompt_mode=session.get("promptMode"),
            last_topic_type=session.get("lastInitiativeTopicType"),
            unanswered_count=int(session.get("unansweredInitiativeCount") or 0),
            recent_messages=recent_messages,
            has_topic=has_topic_context(session.get("messages", [])),
        )
        strategy = resolve_proactive_strategy(strategy_ctx)
        topic_type = strategy.topic_type
        logger.info(
            "proactive selected trigger_reason=%s eligible=%s reason=%s strategy=%s topic_type=%s session_id=%s user_id=%s",
            event_type,
            True,
            eligibility.get("reason"),
            strategy.strategy_name,
            topic_type,
            sid,
            user.get("id"),
        )

        _, default_prompt = resolve_system_prompt("companion", None)
        system_prompt = session.get("systemPromptSnapshot") or default_prompt

        history = []
        history.extend(recent_messages)

        assistant_text = await generate_companion_proactive_message(
            history=history,
            system_prompt=system_prompt,
            topic_type=topic_type,
            trigger_reason=event_type,
            last_topic_type=session.get("lastInitiativeTopicType"),
            strategy_name=strategy.strategy_name,
            prompt_context=strategy.prompt_context,
            style_hint=strategy.style_hint,
            user_visible_goal=strategy.user_visible_goal,
        )

        if not assistant_text:
            return {"shouldInitiate": False}

        assistant_message = make_message("assistant", assistant_text)
        assistant_message["initiative"] = True
        assistant_message["topicType"] = topic_type
        assistant_message["triggerReason"] = event_type
        assistant_message["strategyName"] = strategy.strategy_name

        session = await append_initiative(sid, user.get("id"), assistant_message)
        if not session:
            raise HTTPException(status_code=404, detail="session not found")

        return {
            "shouldInitiate": True,
            "message": assistant_message,
        }

    return router

