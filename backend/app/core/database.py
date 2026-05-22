import json
import sqlite3
from contextlib import contextmanager
from typing import Any

from app.core.config import SQLITE_DB_FILE


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(SQLITE_DB_FILE)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def db_conn():
    conn = _connect()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_database():
    with db_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS companion_sessions (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL,
              title TEXT NOT NULL,
              created_at TEXT,
              updated_at TEXT,
              prompt_mode TEXT NOT NULL DEFAULT 'companion',
              payload_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS companion_messages (
              id TEXT PRIMARY KEY,
              session_id TEXT NOT NULL,
              role TEXT NOT NULL,
              text TEXT,
              audio_id TEXT,
              audio_url TEXT,
              input_type TEXT,
              created_at TEXT,
              payload_json TEXT NOT NULL,
              FOREIGN KEY(session_id) REFERENCES companion_sessions(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS companion_audio_assets (
              audio_id TEXT PRIMARY KEY,
              session_id TEXT NOT NULL,
              message_id TEXT,
              stored_path TEXT NOT NULL,
              public_url TEXT NOT NULL,
              content_type TEXT,
              size_bytes INTEGER,
              created_at TEXT,
              payload_json TEXT NOT NULL,
              FOREIGN KEY(session_id) REFERENCES companion_sessions(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS ad_patients (
              patient_id TEXT PRIMARY KEY,
              created_at TEXT,
              updated_at TEXT,
              payload_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ad_sessions (
              id TEXT PRIMARY KEY,
              patient_id TEXT NOT NULL,
              operator_user_id TEXT NOT NULL,
              title TEXT NOT NULL,
              created_at TEXT,
              updated_at TEXT,
              is_active INTEGER NOT NULL DEFAULT 0,
              payload_json TEXT NOT NULL,
              FOREIGN KEY(patient_id) REFERENCES ad_patients(patient_id)
            );

            CREATE TABLE IF NOT EXISTS ad_audio_assets (
              audio_id TEXT PRIMARY KEY,
              session_id TEXT NOT NULL,
              patient_id TEXT NOT NULL,
              stage INTEGER NOT NULL,
              message_id TEXT,
              stored_path TEXT NOT NULL,
              public_url TEXT NOT NULL,
              transcript TEXT,
              assistant_reply TEXT,
              content_type TEXT,
              size_bytes INTEGER,
              created_at TEXT,
              payload_json TEXT NOT NULL,
              FOREIGN KEY(session_id) REFERENCES ad_sessions(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS ad_stage_results (
              id TEXT PRIMARY KEY,
              session_id TEXT NOT NULL,
              patient_id TEXT NOT NULL,
              stage INTEGER NOT NULL,
              track TEXT NOT NULL,
              updated_at TEXT,
              payload_json TEXT NOT NULL,
              FOREIGN KEY(session_id) REFERENCES ad_sessions(id) ON DELETE CASCADE
            );
            """
        )


def _json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def upsert_companion_session(session: dict):
    if session.get("promptMode") != "companion":
        return
    init_database()
    messages = session.get("messages") or []
    with db_conn() as conn:
        conn.execute(
            """
            INSERT INTO companion_sessions
              (id, user_id, title, created_at, updated_at, prompt_mode, payload_json)
            VALUES (?, ?, ?, ?, ?, 'companion', ?)
            ON CONFLICT(id) DO UPDATE SET
              user_id=excluded.user_id,
              title=excluded.title,
              created_at=excluded.created_at,
              updated_at=excluded.updated_at,
              payload_json=excluded.payload_json
            """,
            (
                session.get("id"),
                session.get("userId"),
                session.get("title") or "新对话",
                session.get("createdAt"),
                session.get("updatedAt"),
                _json(session),
            ),
        )
        conn.execute("DELETE FROM companion_messages WHERE session_id=?", (session.get("id"),))
        for item in messages:
            conn.execute(
                """
                INSERT OR REPLACE INTO companion_messages
                  (id, session_id, role, text, audio_id, audio_url, input_type, created_at, payload_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    item.get("id"),
                    session.get("id"),
                    item.get("role"),
                    item.get("text"),
                    item.get("audioId"),
                    item.get("audioUrl"),
                    item.get("inputType"),
                    item.get("createdAt"),
                    _json(item),
                ),
            )


def upsert_companion_audio_asset(item: dict):
    init_database()
    with db_conn() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO companion_audio_assets
              (audio_id, session_id, message_id, stored_path, public_url, content_type,
               size_bytes, created_at, payload_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item.get("audioId"),
                item.get("sessionId"),
                item.get("messageId"),
                item.get("storedPath"),
                item.get("publicUrl"),
                item.get("contentType"),
                item.get("sizeBytes"),
                item.get("createdAt"),
                _json(item),
            ),
        )


def upsert_ad_patient(patient: dict):
    init_database()
    with db_conn() as conn:
        conn.execute(
            """
            INSERT INTO ad_patients (patient_id, created_at, updated_at, payload_json)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(patient_id) DO UPDATE SET
              updated_at=excluded.updated_at,
              payload_json=excluded.payload_json
            """,
            (
                patient.get("patientId"),
                patient.get("createdAt"),
                patient.get("updatedAt"),
                _json(patient),
            ),
        )


def upsert_ad_session(session: dict):
    ad_test = session.get("adTest") or {}
    patient_id = ad_test.get("patientId") or session.get("patientId")
    if not patient_id:
        return
    init_database()
    with db_conn() as conn:
        conn.execute(
            """
            INSERT INTO ad_sessions
              (id, patient_id, operator_user_id, title, created_at, updated_at, is_active, payload_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              patient_id=excluded.patient_id,
              operator_user_id=excluded.operator_user_id,
              title=excluded.title,
              updated_at=excluded.updated_at,
              is_active=excluded.is_active,
              payload_json=excluded.payload_json
            """,
            (
                session.get("id"),
                patient_id,
                session.get("operatorUserId") or session.get("userId"),
                session.get("title") or f"AD 筛查 · {patient_id}",
                session.get("createdAt"),
                session.get("updatedAt"),
                1 if ad_test.get("isActive") else 0,
                _json(session),
            ),
        )


def upsert_ad_audio_asset(item: dict, *, patient_id: str, session_id: str, stage: int):
    init_database()
    with db_conn() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO ad_audio_assets
              (audio_id, session_id, patient_id, stage, message_id, stored_path, public_url,
               transcript, assistant_reply, content_type, size_bytes, created_at, payload_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item.get("id") or item.get("audioId"),
                session_id,
                patient_id,
                stage,
                item.get("messageId"),
                item.get("storedPath"),
                item.get("publicUrl"),
                item.get("transcript"),
                item.get("assistantReply"),
                item.get("contentType"),
                item.get("sizeBytes"),
                item.get("createdAt"),
                _json(item),
            ),
        )


def upsert_ad_stage_result(
    *, session_id: str, patient_id: str, stage: int, track: str, updated_at: str, payload: dict
):
    init_database()
    row_id = f"{session_id}:{track}:{stage}"
    with db_conn() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO ad_stage_results
              (id, session_id, patient_id, stage, track, updated_at, payload_json)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (row_id, session_id, patient_id, stage, track, updated_at, _json(payload)),
        )
