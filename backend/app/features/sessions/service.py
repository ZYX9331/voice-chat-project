import re
from datetime import datetime, timezone
from pathlib import Path

from app.core.config import BASE_DIR, AUDIO_DIR, TTS_SEGMENTS_DIR
from app.core.storage import (
    load_store,
    save_store,
    load_audio_registry,
    save_audio_registry,
)
from app.core.database import upsert_companion_session
from app.core.utils import make_session, shorten_title, now_iso, make_message

_SAFE_SESSION_TAG_RE = re.compile(r"[^A-Za-z0-9_-]+")
INITIATIVE_ACCEPT_WINDOW_SEC = 180


def _is_companion_session(session: dict) -> bool:
    title = (session.get("title") or "").strip()
    if session.get("promptMode") != "companion":
        return False
    if session.get("adTest") or session.get("patientId"):
        return False
    if title.startswith("AD \u7b5b\u67e5") or title.startswith("AD筛查"):
        return False
    return True


def _safe_session_tag(value: str) -> str:
    return _SAFE_SESSION_TAG_RE.sub("_", value).strip("_")


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except Exception:
        return None


def _resolve_audio_file(stored_path: str) -> Path | None:
    if not stored_path:
        return None
    try:
        candidate = (BASE_DIR / stored_path).resolve()
    except Exception:
        return None
    audio_base = AUDIO_DIR.resolve()
    if audio_base not in candidate.parents and candidate != audio_base:
        return None
    return candidate


def _safe_unlink(path: Path, base_dir: Path):
    try:
        resolved = path.resolve()
    except Exception:
        return
    base = base_dir.resolve()
    if base not in resolved.parents and resolved != base:
        return
    if resolved.is_file():
        resolved.unlink(missing_ok=True)


def _cleanup_tts_files(session_id: str):
    session_tag = _safe_session_tag(session_id)
    if not session_tag:
        return
    base = TTS_SEGMENTS_DIR.resolve()
    patterns = (
        f"tts_full_{session_tag}_*.mp3",
        f"tts_full_{session_tag}_*.wav",
    )
    for pattern in patterns:
        for path in base.glob(pattern):
            _safe_unlink(path, base)


def list_sessions_meta(user_id: str) -> list[dict]:
    data = load_store()
    sessions = list(data.get("sessions", {}).values())

    items = []
    for sess in sessions:
        if sess.get("userId") != user_id:
            continue
        if not _is_companion_session(sess):
            continue
        messages = sess.get("messages", [])
        last_preview = ""
        if messages:
            last_preview = (messages[-1].get("text") or "").strip()

        items.append(
            {
                "id": sess["id"],
                "title": sess.get("title") or "New Chat",
                "createdAt": sess.get("createdAt"),
                "updatedAt": sess.get("updatedAt"),
                "lastPreview": last_preview[:80],
                "promptMode": sess.get("promptMode"),
            }
        )

    items.sort(key=lambda x: x.get("updatedAt") or "", reverse=True)
    return items


def list_all_sessions_meta() -> list[dict]:
    data = load_store()
    sessions = list(data.get("sessions", {}).values())

    items = []
    for sess in sessions:
        if not _is_companion_session(sess):
            continue
        messages = sess.get("messages", [])
        last_preview = ""
        if messages:
            last_preview = (messages[-1].get("text") or "").strip()

        items.append(
            {
                "id": sess.get("id"),
                "userId": sess.get("userId"),
                "title": sess.get("title") or "New Chat",
                "createdAt": sess.get("createdAt"),
                "updatedAt": sess.get("updatedAt"),
                "lastPreview": last_preview[:80],
                "promptMode": sess.get("promptMode"),
            }
        )

    items.sort(key=lambda x: x.get("updatedAt") or "", reverse=True)
    return items


def get_session_detail(session_id: str, user_id: str) -> dict | None:
    data = load_store()
    session = data.get("sessions", {}).get(session_id)
    if not session:
        return None
    if session.get("userId") != user_id:
        return None
    if not _is_companion_session(session):
        return None
    return session


def get_any_session_detail(session_id: str) -> dict | None:
    data = load_store()
    session = data.get("sessions", {}).get(session_id)
    if not session or not _is_companion_session(session):
        return None
    return session


def append_chat_turn(
    session_id: str,
    user_id: str,
    user_message: dict,
    assistant_text: str,
    assistant_meta: dict | None = None,
    prompt_mode: str | None = None,
    system_prompt_snapshot: str | None = None,
    assistant_message_id: str | None = None,
) -> dict | None:
    data = load_store()
    sessions = data.setdefault("sessions", {})

    session = sessions.get(session_id)
    if not session:
        session = make_session(
            session_id=session_id,
            title=shorten_title((user_message.get("text") or "").strip()),
        )
        session["userId"] = user_id
        if prompt_mode:
            session["promptMode"] = prompt_mode
        if prompt_mode == "companion":
            session.setdefault("initiativeEnabled", True)
        if system_prompt_snapshot:
            session["systemPromptSnapshot"] = system_prompt_snapshot
        sessions[session_id] = session
    elif session.get("userId") != user_id:
        return None
    elif prompt_mode and not session.get("promptMode"):
        session["promptMode"] = prompt_mode
        if prompt_mode == "companion":
            session.setdefault("initiativeEnabled", True)

    if not session.get("title") or session.get("title") == "New Chat":
        session["title"] = shorten_title((user_message.get("text") or "").strip())

    session.setdefault("messages", [])
    if not user_message.get("createdAt"):
        user_message["createdAt"] = now_iso()
    session["messages"].append(user_message)
    assistant_extra = dict(assistant_meta or {})
    if assistant_message_id:
        assistant_extra["id"] = assistant_message_id
    session["messages"].append(make_message("assistant", assistant_text, assistant_extra))
    if user_message.get("role") == "user":
        session["lastUserAt"] = user_message.get("createdAt") or now_iso()
        session["unansweredInitiativeCount"] = 0
        last_initiative_at = _parse_iso(session.get("lastAssistantInitiativeAt"))
        last_accepted_at = _parse_iso(session.get("lastInitiativeAcceptedAt"))
        user_at = _parse_iso(user_message.get("createdAt")) or datetime.now(timezone.utc)
        if last_initiative_at:
            within_window = (
                user_at - last_initiative_at
            ).total_seconds() <= INITIATIVE_ACCEPT_WINDOW_SEC
            if within_window and (
                not last_accepted_at or last_accepted_at < last_initiative_at
            ):
                session["initiativeAcceptedCount"] = int(
                    session.get("initiativeAcceptedCount") or 0
                ) + 1
                session["lastInitiativeAcceptedAt"] = user_message.get("createdAt") or now_iso()
        text = (user_message.get("text") or "").strip()
        if text:
            lowered = text.lower()
            muted_keywords = [
                "别一直问",
                "别问了",
                "别再问",
                "不要再问",
                "不要一直",
                "别主动",
                "不要主动",
                "先别",
                "别打扰",
                "先别聊",
                "不需要陪聊",
                "不用陪聊",
                "stop asking",
                "leave me alone",
            ]
            if any(k in lowered for k in muted_keywords):
                session["initiativeMuted"] = True
    session["updatedAt"] = now_iso()

    save_store(data)
    if _is_companion_session(session):
        upsert_companion_session(session)
    return session


def update_message_audio_url(
    session_id: str,
    user_id: str,
    message_id: str,
    audio_url: str,
) -> dict | None:
    data = load_store()
    session = data.get("sessions", {}).get(session_id)
    if not session or session.get("userId") != user_id:
        return None

    updated = False
    for message in session.get("messages") or []:
        if message.get("id") == message_id:
            message["audioUrl"] = audio_url
            updated = True
            break
    if not updated:
        return None

    session["updatedAt"] = now_iso()
    save_store(data)
    if _is_companion_session(session):
        upsert_companion_session(session)
    return session


def append_assistant_initiative(
    session_id: str,
    user_id: str,
    assistant_message: dict,
) -> dict | None:
    data = load_store()
    sessions = data.get("sessions", {})
    session = sessions.get(session_id)
    if not session or session.get("userId") != user_id:
        return None

    session.setdefault("messages", [])
    if not assistant_message.get("createdAt"):
        assistant_message["createdAt"] = now_iso()
    session["messages"].append(assistant_message)
    if assistant_message.get("initiative"):
        session["lastAssistantInitiativeAt"] = assistant_message.get("createdAt") or now_iso()
        session["lastInitiativeTopicType"] = assistant_message.get("topicType")
        session["initiativeTriggerCount"] = int(
            session.get("initiativeTriggerCount") or 0
        ) + 1
        session["unansweredInitiativeCount"] = int(
            session.get("unansweredInitiativeCount") or 0
        ) + 1
    session["updatedAt"] = now_iso()

    save_store(data)
    if _is_companion_session(session):
        upsert_companion_session(session)
    return session


def update_session_settings(session_id: str, user_id: str, settings: dict) -> dict | None:
    data = load_store()
    sessions = data.get("sessions", {})
    session = sessions.get(session_id)
    if not session or session.get("userId") != user_id:
        return None

    if "initiativeEnabled" in settings:
        session["initiativeEnabled"] = bool(settings["initiativeEnabled"])
        if session["initiativeEnabled"]:
            session["initiativeMuted"] = False
            session["unansweredInitiativeCount"] = 0

    if "initiativeMuted" in settings:
        session["initiativeMuted"] = bool(settings["initiativeMuted"])

    if "unansweredInitiativeCount" in settings:
        try:
            session["unansweredInitiativeCount"] = max(
                0, int(settings["unansweredInitiativeCount"])
            )
        except Exception:
            pass

    session["updatedAt"] = now_iso()
    save_store(data)
    if _is_companion_session(session):
        upsert_companion_session(session)
    return session


def delete_session_data(session_id: str, user_id: str) -> bool:
    data = load_store()
    sessions = data.get("sessions", {})
    session = sessions.get(session_id)
    if not session or session.get("userId") != user_id:
        return False
    if not _is_companion_session(session):
        return False
    existed = True
    if existed:
        sessions.pop(session_id, None)
        save_store(data)
        registry = load_audio_registry()
        items = registry.get("items", [])
        kept_items = []
        for item in items:
            if item.get("sessionId") == session_id:
                stored_path = item.get("storedPath") or ""
                audio_file = _resolve_audio_file(stored_path)
                if audio_file:
                    _safe_unlink(audio_file, AUDIO_DIR)
                continue
            kept_items.append(item)
        if len(kept_items) != len(items):
            registry["items"] = kept_items
            save_audio_registry(registry)

        _cleanup_tts_files(session_id)
    return existed


