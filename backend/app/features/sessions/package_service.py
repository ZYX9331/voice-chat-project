import json
import shutil
import zipfile
from pathlib import Path
from uuid import uuid4

from app.core.config import AUDIO_DIR, BASE_DIR, COMPANION_AUDIO_DIR, COMPANION_EXPORTS_DIR
from app.core.database import upsert_companion_session
from app.core.storage import load_audio_registry, load_store, save_audio_registry, save_store
from app.core.utils import now_iso

PACKAGE_VERSION = 1


def _safe_zip_name(value: str) -> str:
    safe = "".join(ch if ch.isalnum() or ch in ("-", "_", ".") else "_" for ch in value)
    return safe.strip("._") or "session"


def _resolve_public_audio(public_url: str) -> Path | None:
    clean = (public_url or "").split("?", 1)[0].strip()
    candidates: list[Path] = []
    if clean.startswith("/companion-audio/"):
        candidates.append(COMPANION_AUDIO_DIR / clean.removeprefix("/companion-audio/"))
    elif clean.startswith("/audio/"):
        candidates.append(AUDIO_DIR / clean.removeprefix("/audio/"))
    elif clean.startswith("data/"):
        candidates.append(BASE_DIR / clean)
    for candidate in candidates:
        try:
            resolved = candidate.resolve()
        except Exception:
            continue
        allowed = [COMPANION_AUDIO_DIR.resolve(), AUDIO_DIR.resolve()]
        if any(base in resolved.parents or resolved == base for base in allowed):
            if resolved.exists() and resolved.is_file():
                return resolved
    return None


def export_companion_session_package(session_id: str, user_id: str) -> dict:
    data = load_store()
    session = data.get("sessions", {}).get(session_id)
    if not session or session.get("userId") != user_id or session.get("promptMode") != "companion":
        raise ValueError("companion session not found")

    export_dir = COMPANION_EXPORTS_DIR / f"session_{_safe_zip_name(session_id)}_{uuid4().hex[:8]}"
    export_dir.mkdir(parents=True, exist_ok=True)
    audio_dir = export_dir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    audio_manifest = []
    for message in session.get("messages") or []:
        src = _resolve_public_audio(message.get("audioUrl") or "")
        if not src:
            continue
        dest_name = f"{message.get('id') or uuid4().hex}{src.suffix.lower() or '.webm'}"
        dest = audio_dir / dest_name
        shutil.copy2(src, dest)
        audio_manifest.append(
            {
                "messageId": message.get("id"),
                "audioId": message.get("audioId"),
                "originalAudioUrl": message.get("audioUrl"),
                "packagePath": f"audio/{dest_name}",
                "contentType": "audio/webm",
            }
        )

    manifest = {
        "packageVersion": PACKAGE_VERSION,
        "packageType": "companion_session",
        "exportedAt": now_iso(),
        "sessionId": session_id,
        "title": session.get("title"),
        "audioCount": len(audio_manifest),
    }
    (export_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (export_dir / "session.json").write_text(json.dumps(session, ensure_ascii=False, indent=2), encoding="utf-8")
    (export_dir / "audio_manifest.json").write_text(json.dumps(audio_manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (export_dir / "README.txt").write_text(
        "Companion session package\nImport this zip through the companion chat import action.\n",
        encoding="utf-8",
    )

    zip_path = export_dir.with_suffix(".zip")
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in export_dir.rglob("*"):
            if file_path.is_file():
                zf.write(file_path, file_path.relative_to(export_dir).as_posix())
    return {"zip_path": zip_path, "zip_name": f"companion_session_{_safe_zip_name(session_id)}.zip"}


def _safe_extract_member(zf: zipfile.ZipFile, member: str, target: Path) -> Path:
    if member.startswith("/") or ".." in Path(member).parts:
        raise ValueError("invalid package path")
    dest = (target / member).resolve()
    base = target.resolve()
    if base not in dest.parents and dest != base:
        raise ValueError("invalid package path")
    zf.extract(member, target)
    return dest


def import_companion_session_package(package_path: Path, user_id: str) -> dict:
    work_dir = COMPANION_EXPORTS_DIR / f"import_{uuid4().hex}"
    work_dir.mkdir(parents=True, exist_ok=True)
    try:
        with zipfile.ZipFile(package_path, "r") as zf:
            names = set(zf.namelist())
            if "manifest.json" not in names or "session.json" not in names:
                raise ValueError("invalid companion session package")
            for name in names:
                if not name.endswith("/"):
                    _safe_extract_member(zf, name, work_dir)

        manifest = json.loads((work_dir / "manifest.json").read_text(encoding="utf-8"))
        if manifest.get("packageType") != "companion_session":
            raise ValueError("invalid companion session package type")

        session = json.loads((work_dir / "session.json").read_text(encoding="utf-8"))
        audio_manifest_path = work_dir / "audio_manifest.json"
        audio_manifest = json.loads(audio_manifest_path.read_text(encoding="utf-8")) if audio_manifest_path.exists() else []

        data = load_store()
        sessions = data.setdefault("sessions", {})
        original_id = session.get("id") or f"imported_{uuid4().hex}"
        session_id = original_id if original_id not in sessions else f"{original_id}_imported_{uuid4().hex[:8]}"

        session["id"] = session_id
        session["userId"] = user_id
        session["promptMode"] = "companion"
        session["importedAt"] = now_iso()
        session["importedFromSessionId"] = original_id

        session_audio_dir = COMPANION_AUDIO_DIR / session_id
        session_audio_dir.mkdir(parents=True, exist_ok=True)
        audio_by_message = {item.get("messageId"): item for item in audio_manifest}
        registry = load_audio_registry()
        registry_items = registry.setdefault("items", [])

        for message in session.get("messages") or []:
            item = audio_by_message.get(message.get("id"))
            if not item:
                continue
            package_rel = item.get("packagePath") or ""
            src = (work_dir / package_rel).resolve()
            if work_dir.resolve() not in src.parents or not src.exists():
                continue
            dest_name = Path(package_rel).name
            dest = session_audio_dir / dest_name
            shutil.copy2(src, dest)
            public_url = f"/companion-audio/{dest.relative_to(COMPANION_AUDIO_DIR).as_posix()}"
            message["audioUrl"] = public_url
            registry_items.append(
                {
                    "audioId": message.get("audioId"),
                    "sessionId": session_id,
                    "messageId": message.get("id"),
                    "sessionTitle": session.get("title"),
                    "inputType": message.get("inputType") or "audio",
                    "originalFilename": dest_name,
                    "storedFilename": dest_name,
                    "storedPath": dest.relative_to(BASE_DIR).as_posix(),
                    "publicUrl": public_url,
                    "contentType": item.get("contentType") or "audio/webm",
                    "sizeBytes": dest.stat().st_size,
                    "createdAt": message.get("createdAt") or now_iso(),
                    "userId": user_id,
                    "promptMode": "companion",
                    "isPersisted": True,
                    "imported": True,
                }
            )

        sessions[session_id] = session
        save_store(data)
        save_audio_registry(registry)
        upsert_companion_session(session)
        return {"sessionId": session_id, "title": session.get("title")}
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
