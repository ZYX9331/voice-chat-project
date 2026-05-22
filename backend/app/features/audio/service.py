import base64
import shutil
import subprocess
import uuid
from datetime import datetime
from pathlib import Path

import httpx

from app.core.config import (
    VOLC_APP_ID,
    VOLC_ACCESS_TOKEN,
    NGROK_PUBLIC_URL,
    FFMPEG_BIN,
    AUC_RECOGNIZE_FLASH_URL,
    AUC_RESOURCE_ID,
    AUDIO_DIR,
    COMPANION_AUDIO_DIR,
    AD_TEST_PATIENTS_DIR,
    TMP_DIR,
    BASE_DIR,
)
from app.core.utils import now_iso, ensure_ascii


def require_auc_env():
    missing = []

    if not VOLC_APP_ID:
        missing.append("VOLC_APP_ID")
    if not VOLC_ACCESS_TOKEN:
        missing.append("VOLC_ACCESS_TOKEN")

    if missing:
        raise RuntimeError(f"Missing AUC environment variables: {', '.join(missing)}")


def resolve_ffmpeg_bin() -> str | None:
    candidates = []

    raw_env = (FFMPEG_BIN or "").strip()
    if raw_env:
        candidates.append(raw_env)

    candidates.append("ffmpeg")

    winget_packages_dir = (
        Path.home() / "AppData" / "Local" / "Microsoft" / "WinGet" / "Packages"
    )
    if winget_packages_dir.exists():
        candidates.extend(
            str(path)
            for path in winget_packages_dir.glob("Gyan.FFmpeg*/ffmpeg-*/bin/ffmpeg.exe")
        )

    candidates.extend(
        [
            r"C:\ffmpeg\bin\ffmpeg.exe",
            r"C:\Program Files\ffmpeg\bin\ffmpeg.exe",
            r"C:\Program Files (x86)\ffmpeg\bin\ffmpeg.exe",
        ]
    )

    seen = set()
    for candidate in candidates:
        normalized = str(candidate).strip()
        if not normalized or normalized in seen:
            continue
        seen.add(normalized)

        if shutil.which(normalized) is not None or Path(normalized).exists():
            return normalized

    return None


def ensure_ffmpeg():
    resolved = resolve_ffmpeg_bin()
    if resolved is None:
        raise RuntimeError(
            "ffmpeg was not found. Install it and make sure it is available in PATH, "
            "or set FFMPEG_BIN to the executable path."
        )
    return resolved


def convert_webm_to_wav(webm_path: Path, wav_path: Path):
    ffmpeg_bin = ensure_ffmpeg()
    cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(webm_path),
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        str(wav_path),
    ]

    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg conversion failed: {proc.stderr[:4000]}")


def build_audio_paths(session_id: str, request_id: str, message_id: str) -> dict:
    date_path = datetime.now().strftime("%Y/%m/%d")
    audio_session_dir = COMPANION_AUDIO_DIR / session_id
    audio_session_dir.mkdir(parents=True, exist_ok=True)
    stored_filename = f"{message_id}.webm"
    stored_path = audio_session_dir / stored_filename
    webm_path = TMP_DIR / f"{request_id}.webm"
    wav_path = TMP_DIR / f"{request_id}.wav"
    return {
        "date_path": date_path,
        "audio_session_dir": audio_session_dir,
        "stored_filename": stored_filename,
        "stored_path": stored_path,
        "webm_path": webm_path,
        "wav_path": wav_path,
    }


def safe_storage_name(value: str) -> str:
    safe = "".join(ch if ch.isalnum() or ch in ("-", "_", ".") else "_" for ch in value.strip())
    return safe.strip("._") or "unknown"


def build_ad_test_audio_paths(
    patient_id: str,
    session_id: str,
    request_id: str,
    message_id: str,
    stage: int,
) -> dict:
    patient_dir = AD_TEST_PATIENTS_DIR / safe_storage_name(patient_id)
    audio_session_dir = patient_dir / session_id / "audio"
    audio_session_dir.mkdir(parents=True, exist_ok=True)
    stored_filename = f"stage{stage}_{message_id}.webm"
    stored_path = audio_session_dir / stored_filename
    webm_path = TMP_DIR / f"{request_id}.webm"
    wav_path = TMP_DIR / f"{request_id}.wav"
    return {
        "patient_dir": patient_dir,
        "audio_session_dir": audio_session_dir,
        "stored_filename": stored_filename,
        "stored_path": stored_path,
        "webm_path": webm_path,
        "wav_path": wav_path,
    }


def persist_uploaded_audio(data: bytes, stored_path: Path, webm_path: Path):
    stored_path.write_bytes(data)
    webm_path.write_bytes(data)


def build_public_audio_urls(wav_path: Path, stored_path: Path) -> tuple[str, str]:
    if NGROK_PUBLIC_URL:
        public_wav_url = f"{NGROK_PUBLIC_URL}/download/{wav_path.name}"
    else:
        public_wav_url = f"/download/{wav_path.name}"
    if COMPANION_AUDIO_DIR.resolve() in stored_path.resolve().parents:
        public_audio_url = f"/companion-audio/{stored_path.relative_to(COMPANION_AUDIO_DIR).as_posix()}"
    elif AD_TEST_PATIENTS_DIR.resolve() in stored_path.resolve().parents:
        public_audio_url = f"/ad-screening-audio/{stored_path.relative_to(AD_TEST_PATIENTS_DIR).as_posix()}"
    else:
        public_audio_url = f"/audio/{stored_path.relative_to(AUDIO_DIR).as_posix()}"
    return public_wav_url, public_audio_url


def build_audio_registry_item(
    *,
    audio_id: str,
    session_id: str,
    message_id: str,
    session_title: str,
    input_type: str,
    original_filename: str,
    stored_filename: str,
    stored_path: Path,
    public_url: str,
    content_type: str,
    transcript: str,
    assistant_reply: str,
    user_id: str | None = None,
    prompt_mode: str | None = None,
    is_persisted: bool | None = None,
) -> dict:
    return {
        "audioId": audio_id,
        "sessionId": session_id,
        "messageId": message_id,
        "sessionTitle": session_title,
        "inputType": input_type,
        "originalFilename": original_filename,
        "storedFilename": stored_filename,
        "storedPath": stored_path.relative_to(BASE_DIR).as_posix(),
        "publicUrl": public_url,
        "contentType": content_type,
        "sizeBytes": stored_path.stat().st_size if stored_path.exists() else 0,
        "transcript": transcript,
        "assistantReply": assistant_reply,
        "createdAt": now_iso(),
        "isOrphaned": False,
        "userId": user_id,
        "promptMode": prompt_mode,
        "isPersisted": is_persisted if is_persisted is not None else True,
    }


def cleanup_temp_audio_files(webm_path: Path, wav_path: Path):
    if webm_path.exists():
        webm_path.unlink(missing_ok=True)
    if wav_path.exists():
        wav_path.unlink(missing_ok=True)


async def auc_submit_and_query(wav_path: Path, language: str | None = None):
    ensure_ascii("VOLC_APP_ID", VOLC_APP_ID)
    ensure_ascii("VOLC_ACCESS_TOKEN", VOLC_ACCESS_TOKEN)
    ensure_ascii("AUC_RESOURCE_ID", AUC_RESOURCE_ID)

    if not VOLC_APP_ID.isdigit():
        raise RuntimeError("VOLC_APP_ID must be a numeric APPID, not an instance name.")
    if not wav_path.exists():
        raise RuntimeError(f"AUC wav file not found: {wav_path}")

    request_id = str(uuid.uuid4())
    audio_b64 = base64.b64encode(wav_path.read_bytes()).decode("ascii")

    headers = {
        "Content-Type": "application/json",
        "X-Api-App-Key": VOLC_APP_ID,
        "X-Api-Access-Key": VOLC_ACCESS_TOKEN,
        "X-Api-Resource-Id": AUC_RESOURCE_ID,
        "X-Api-Request-Id": request_id,
        "X-Api-Sequence": "-1",
    }

    body = {
        "user": {"uid": "wayfarer"},
        "audio": {
            "format": "wav",
            "data": audio_b64,
        },
        "request": {
            "model_name": "bigmodel",
            "enable_itn": True,
            "enable_punc": True,
            "enable_ddc": False,
            "show_utterances": False,
        },
    }

    if language:
        body["audio"]["language"] = language

    timeout = httpx.Timeout(120.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(AUC_RECOGNIZE_FLASH_URL, headers=headers, json=body)

    code = resp.headers.get("X-Api-Status-Code")
    msg = resp.headers.get("X-Api-Message")
    logid = resp.headers.get("X-Tt-Logid")

    if code != "20000000":
        raise RuntimeError(
            f"AUC recognize failed: code={code}, msg={msg}, logid={logid}"
        )

    data = resp.json()
    text = (data.get("result") or {}).get("text", "")
    return text, {
        "requestId": request_id,
        "logid": logid,
        "raw": data,
        "transport": "flash_inline_audio",
    }
