from datetime import datetime, timezone

IDLE_THRESHOLD_SEC = 90
REOPEN_THRESHOLD_SEC = 600
COOLDOWN_SEC = 180
MAX_UNANSWERED_INITIATIVE = 2


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except Exception:
        return None


def get_last_user_at(session: dict) -> datetime | None:
    ts = _parse_iso(session.get("lastUserAt"))
    if ts:
        return ts
    for item in reversed(session.get("messages", [])):
        if item.get("role") == "user":
            ts = _parse_iso(item.get("createdAt"))
            if ts:
                return ts
    ts = _parse_iso(session.get("updatedAt"))
    if ts:
        return ts
    return None


def evaluate_proactive_eligibility(
    session: dict,
    event_type: str,
    idle_sec: int | None = None,
    now: datetime | None = None,
) -> dict:
    if session.get("promptMode") != "companion":
        return {"eligible": False, "reason": "not_companion"}
    if session.get("initiativeEnabled") is False:
        return {"eligible": False, "reason": "disabled"}
    if session.get("initiativeMuted") is True:
        return {"eligible": False, "reason": "muted"}
    if int(session.get("unansweredInitiativeCount") or 0) >= MAX_UNANSWERED_INITIATIVE:
        return {"eligible": False, "reason": "paused_unanswered"}

    now = now or datetime.now(timezone.utc)
    last_initiative_at = _parse_iso(session.get("lastAssistantInitiativeAt"))
    if last_initiative_at and (now - last_initiative_at).total_seconds() < COOLDOWN_SEC:
        return {"eligible": False, "reason": "cooldown"}

    if event_type == "idle_timeout":
        if idle_sec is None or idle_sec < IDLE_THRESHOLD_SEC:
            return {"eligible": False, "reason": "idle_not_reached"}
    elif event_type == "reopen_session":
        last_user_at = get_last_user_at(session)
        if not last_user_at:
            return {"eligible": False, "reason": "missing_last_user_at"}
        if (now - last_user_at).total_seconds() < REOPEN_THRESHOLD_SEC:
            return {"eligible": False, "reason": "reopen_not_reached"}

    return {"eligible": True, "reason": "ok"}


def has_topic_context(messages: list[dict]) -> bool:
    if not messages:
        return False
    for item in reversed(messages[-6:]):
        text = (item.get("text") or "").strip()
        if item.get("role") == "user" and len(text) >= 6:
            return True
    return False
