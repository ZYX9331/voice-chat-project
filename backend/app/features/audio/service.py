import gzip
import json
import shutil
import subprocess
import uuid
import wave
from datetime import datetime
from pathlib import Path

from app.core.config import (
    VOLC_APP_ID,
    VOLC_ACCESS_TOKEN,
    SAUC_API_KEY,
    SAUC_CHUNK_MS,
    SAUC_RESOURCE_ID,
    SAUC_WS_URL,
    FFMPEG_BIN,
    AUDIO_DIR,
    COMPANION_AUDIO_DIR,
    AD_TEST_PATIENTS_DIR,
    TMP_DIR,
    BASE_DIR,
)
from app.core.utils import now_iso, ensure_ascii


def has_sauc_env() -> bool:
    return bool(SAUC_API_KEY) or bool(VOLC_APP_ID and VOLC_ACCESS_TOKEN)


def require_sauc_env():
    if has_sauc_env():
        return

    raise RuntimeError(
        "Missing SAUC environment variables: configure SAUC_API_KEY or both "
        "VOLC_APP_ID and VOLC_ACCESS_TOKEN."
    )


def _build_sauc_auth_headers() -> dict[str, str]:
    if VOLC_APP_ID and VOLC_ACCESS_TOKEN:
        ensure_ascii("VOLC_APP_ID", VOLC_APP_ID)
        ensure_ascii("VOLC_ACCESS_TOKEN", VOLC_ACCESS_TOKEN)
        if not VOLC_APP_ID.isdigit():
            raise RuntimeError("VOLC_APP_ID must be a numeric APPID, not an instance name.")
        return {
            "X-Api-App-Key": VOLC_APP_ID,
            "X-Api-Access-Key": VOLC_ACCESS_TOKEN,
        }

    if SAUC_API_KEY:
        ensure_ascii("SAUC_API_KEY", SAUC_API_KEY)
        return {"X-Api-Key": SAUC_API_KEY}

    raise RuntimeError("Missing SAUC environment variables")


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


def convert_webm_to_wav(
    webm_path: Path,
    wav_path: Path,
    *,
    timeout_seconds: float | None = None,
):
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

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("ffmpeg conversion timed out") from exc
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg conversion failed: {proc.stderr[:4000]}")


def read_sauc_pcm(wav_path: Path) -> bytes:
    try:
        with wave.open(str(wav_path), "rb") as wav_file:
            if (
                wav_file.getnchannels() != 1
                or wav_file.getsampwidth() != 2
                or wav_file.getframerate() != 16000
                or wav_file.getcomptype() != "NONE"
            ):
                raise RuntimeError("SAUC requires 16 kHz mono PCM WAV input")
            return wav_file.readframes(wav_file.getnframes())
    except wave.Error as exc:
        raise RuntimeError("invalid wav file for SAUC") from exc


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


def _build_sauc_header(message_type: int, flags: int, serialization: int, compression: int) -> bytes:
    version = 0x1
    header_size_units = 0x1
    b0 = (version << 4) | header_size_units
    b1 = ((message_type & 0x0F) << 4) | (flags & 0x0F)
    b2 = ((serialization & 0x0F) << 4) | (compression & 0x0F)
    return bytes([b0, b1, b2, 0x00])


def _pack_sauc_frame(header: bytes, payload: bytes) -> bytes:
    return header + len(payload).to_bytes(4, byteorder="big", signed=False) + payload


def _decode_sauc_payload(raw: bytes) -> dict:
    if len(raw) < 8:
        raise RuntimeError("SAUC response frame too short")
    header_units = raw[0] & 0x0F
    header_size = header_units * 4
    if len(raw) < header_size + 4:
        raise RuntimeError("SAUC response frame missing payload length")

    message_type = (raw[1] >> 4) & 0x0F
    flags = raw[1] & 0x0F
    serialization = (raw[2] >> 4) & 0x0F
    compression = raw[2] & 0x0F

    offset = header_size
    sequence = None
    if message_type == 0x09 and flags in (0x01, 0x03):
        if len(raw) < offset + 4:
            raise RuntimeError("SAUC response frame missing sequence")
        sequence = int.from_bytes(raw[offset:offset + 4], byteorder="big", signed=True)
        offset += 4

    if message_type == 0x0F:
        if len(raw) < offset + 8:
            raise RuntimeError("SAUC error frame too short")
        error_code = int.from_bytes(raw[offset:offset + 4], byteorder="big", signed=False)
        offset += 4
        error_size = int.from_bytes(raw[offset:offset + 4], byteorder="big", signed=False)
        offset += 4
        error_text = raw[offset:offset + error_size].decode("utf-8", errors="replace")
        raise RuntimeError(f"SAUC error: code={error_code}, message={error_text}")

    payload_size = int.from_bytes(raw[offset:offset + 4], byteorder="big", signed=False)
    offset += 4
    payload = raw[offset:offset + payload_size]
    if compression == 0x01 and payload:
        payload = gzip.decompress(payload)

    payload_data: dict | None = None
    if serialization == 0x01 and payload:
        try:
            payload_data = json.loads(payload.decode("utf-8"))
        except Exception:
            payload_data = None

    return {
        "message_type": message_type,
        "flags": flags,
        "sequence": sequence,
        "payload": payload_data or {},
    }


def _extract_sauc_text(payload: dict) -> str:
    result = payload.get("result")
    if isinstance(result, dict):
        text = result.get("text")
        if isinstance(text, str):
            return text
    if isinstance(result, list):
        parts = []
        for item in result:
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item.get("text") or "")
        if parts:
            return "".join(parts)
    if isinstance(payload.get("text"), str):
        return payload.get("text") or ""
    return ""


def _get_websocket_response_header(ws, name: str) -> str | None:
    response = getattr(ws, "response", None)
    if response is not None:
        headers = getattr(response, "headers", None)
        if headers is not None:
            return headers.get(name)
    headers = getattr(ws, "response_headers", None)
    if headers is not None:
        return headers.get(name)
    return None


async def sauc_submit_and_query_streaming(wav_path: Path, language: str | None = None):
    if not wav_path.exists():
        raise RuntimeError(f"SAUC wav file not found: {wav_path}")

    pcm_data = read_sauc_pcm(wav_path)
    chunk_ms = max(100, min(400, SAUC_CHUNK_MS))
    bytes_per_200ms = 16000 * 2 * 200 // 1000
    chunk_size = max(640, int(bytes_per_200ms * chunk_ms / 200))

    transcript = ""

    async def pcm_chunks():
        for offset in range(0, len(pcm_data), chunk_size):
            yield pcm_data[offset : offset + chunk_size]

    async for result in sauc_stream_realtime(pcm_chunks(), language=language):
        text = str(result.get("text") or "").strip()
        if text:
            transcript = text

    return transcript, {
        "transport": "sauc_ws_streaming",
    }


async def transcribe_wav_with_sauc(wav_path: Path, language: str | None = None):
    return await sauc_submit_and_query_streaming(wav_path, language=language)


async def sauc_stream_realtime(
    pcm_chunks, language: str | None = None
):
    """实时流式 ASR——接收 PCM 分块 generator，边收边转给 SAUC，yield 中间结果。

    pcm_chunks: async generator of bytes (16kHz, mono, s16le PCM)
    yields: {"text": str, "is_final": bool}

    收发解耦：send 和 recv 跑在独立 task 中，不依赖"每发一包必回一包"。
    """
    import asyncio as _asyncio
    import websockets

    require_sauc_env()
    ensure_ascii("SAUC_RESOURCE_ID", SAUC_RESOURCE_ID)

    connect_id = str(uuid.uuid4())
    request_id = str(uuid.uuid4())
    headers = {
        "X-Api-Resource-Id": SAUC_RESOURCE_ID,
        "X-Api-Request-Id": request_id,
        "X-Api-Connect-Id": connect_id,
        "X-Api-Sequence": "-1",
    }
    headers.update(_build_sauc_auth_headers())

    request_payload = {
        "user": {"uid": "wayfarer"},
        "audio": {
            "format": "pcm",
            "rate": 16000,
            "bits": 16,
            "channel": 1,
        },
        "request": {
            "model_name": "bigmodel",
            "enable_itn": True,
            "enable_punc": True,
            "enable_ddc": False,
            "enable_nonstream": False,
            "show_utterances": True,
            "result_type": "single",
            "end_window_size": 3000,
            "vad_segment_duration": 3000,
        },
    }
    if language:
        request_payload["audio"]["language"] = language

    payload_bytes = gzip.compress(
        json.dumps(request_payload, ensure_ascii=False).encode("utf-8")
    )
    full_request_header = _build_sauc_header(0x01, 0x00, 0x01, 0x01)
    full_request_frame = _pack_sauc_frame(full_request_header, payload_bytes)

    async with websockets.connect(
        SAUC_WS_URL,
        additional_headers=headers,
        open_timeout=10,
        ping_interval=None,
    ) as ws:
        await ws.send(full_request_frame)
        ack_raw = await ws.recv()
        ack = _decode_sauc_payload(ack_raw)
        first_text = _extract_sauc_text(ack["payload"]).strip()
        if first_text:
            yield {"text": first_text, "is_final": False}

        result_queue: _asyncio.Queue = _asyncio.Queue()
        send_done = _asyncio.Event()
        recv_done = _asyncio.Event()

        async def send_loop():
            sent_count = 0
            try:
                async for chunk in pcm_chunks:
                    if not chunk:
                        continue
                    compressed_chunk = gzip.compress(chunk)
                    header = _build_sauc_header(0x02, 0x00, 0x00, 0x01)
                    frame = _pack_sauc_frame(header, compressed_chunk)
                    await ws.send(frame)
                    sent_count += 1
                # 发送结束帧
                compressed = gzip.compress(b"")
                final_header = _build_sauc_header(0x02, 0x02, 0x00, 0x01)
                final_frame = _pack_sauc_frame(final_header, compressed)
                await ws.send(final_frame)
            except Exception:
                pass
            finally:
                send_done.set()

        async def recv_loop():
            last_text = ""
            saw_final = False
            consecutive_timeouts = 0
            max_consecutive_timeouts = 6  # 30s 上限 (6 × 5s)
            while not saw_final:
                try:
                    raw = await _asyncio.wait_for(ws.recv(), timeout=5.0)
                    consecutive_timeouts = 0
                except _asyncio.TimeoutError:
                    consecutive_timeouts += 1
                    if send_done.is_set():
                        # 发送已结束：有文本就 final，超过阈值也强制退出
                        if last_text:
                            await result_queue.put({"text": last_text, "is_final": True})
                            saw_final = True
                        elif consecutive_timeouts >= max_consecutive_timeouts:
                            saw_final = True
                    continue
                except Exception:
                    if last_text:
                        await result_queue.put({"text": last_text, "is_final": True})
                    saw_final = True
                    break

                response = _decode_sauc_payload(raw)
                text = _extract_sauc_text(response["payload"]).strip()
                is_final = response.get("flags") == 0x03
                # SAUC may send flags=0x03 prematurely (VAD timeout / end_window_size).
                # Only treat as "real final" if our send_loop has also finished.
                really_final = is_final and send_done.is_set()
                if is_final and not text:
                    print(f"[sauc_stream] VAD-triggered final with NO text (flags=0x03). send_done={send_done.is_set()}, signal may be too weak.")
                if text and text != last_text:
                    last_text = text
                    await result_queue.put({"text": text, "is_final": really_final})
                if really_final:
                    saw_final = True

            await result_queue.put(None)  # sentinel
            if not saw_final and not last_text:
                print(f"[sauc_stream] recv_loop ended: no transcript produced. SAUC VAD likely rejected signal as silence.")
            recv_done.set()

        send_task = _asyncio.create_task(send_loop())
        recv_task = _asyncio.create_task(recv_loop())

        try:
            while True:
                item = await result_queue.get()
                if item is None:
                    break
                yield item
                if item.get("is_final"):
                    break
        finally:
            send_task.cancel()
            recv_task.cancel()
