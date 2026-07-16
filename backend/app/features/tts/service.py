import asyncio
import base64
import hashlib
import json
import re
import uuid

import httpx

from app.core.config import (
    ARK_TIMEOUT_SEC,
    VOLC_ACCESS_TOKEN,
    TTS_APP_ID,
    TTS_ACCESS_TOKEN,
    TTS_V3_ACCESS_KEY,
    TTS_V3_API_KEY,
    TTS_V1_ACCESS_TOKEN,
    TTS_V1_RESOURCE_ID,
    TTS_ENCODING,
    TTS_RESOURCE_ID,
    TTS_WS_RESOURCE_ID,
    TTS_WS_URL,
    TTS_WS_AUTH_MODE,
    TTS_WS_CONNECT_RESOURCE_ID,
    TTS_MODEL_RESOURCE_ID,
    TTS_SAMPLE_RATE,
    TTS_SPEED_RATIO,
    TTS_CLUSTER,
    TTS_WS_CONNECT_TIMEOUT_SEC,
    TTS_WS_READ_TIMEOUT_SEC,
    TTS_SEGMENT_HARD_LEN,
    TTS_SEGMENT_SOFT_MIN_LEN,
    TTS_UNI_URL,
    TTS_SSE_URL,
    TTS_STREAM_TIMEOUT_SEC,
    TTS_STREAM_READ_TIMEOUT_SEC,
    TTS_UID,
    TTS_VOICE_TYPE,
    TTS_CACHE_INDEX_FILE,
    TTS_SEGMENTS_DIR,
)
from app.features.tts.models import TtsV3Config
from app.features.tts.clients.v3_ws_client import V3TTSWebSocketClient


def has_tts_env() -> bool:
    return has_tts_v3_env() or has_tts_v1_env()


def has_tts_v3_env() -> bool:
    return bool(
        _has_v3_credentials()
        and _resolve_v3_access_key()
        and TTS_VOICE_TYPE
        and _resolve_ws_connect_resource_id()
        and TTS_WS_URL
    )


def has_tts_v1_env() -> bool:
    return bool(TTS_APP_ID and _resolve_v1_access_token() and TTS_VOICE_TYPE)


def has_tts_sse_env() -> bool:
    return bool(
        _has_v3_credentials()
        and _resolve_v3_access_key()
        and _resolve_ws_connect_resource_id()
        and TTS_VOICE_TYPE
        and TTS_SSE_URL
    )


def require_tts_env():
    missing = []
    if not TTS_APP_ID:
        missing.append("TTS_APP_ID")
    if not _resolve_v1_access_token():
        missing.append("TTS_V1_ACCESS_TOKEN/TTS_ACCESS_TOKEN")
    if not TTS_VOICE_TYPE:
        missing.append("TTS_VOICE_TYPE")
    if not TTS_RESOURCE_ID:
        missing.append("TTS_RESOURCE_ID")
    if not TTS_UNI_URL:
        missing.append("TTS_UNI_URL")
    if missing:
        raise RuntimeError("TTS V1 缂哄皯鐜鍙橀噺: " + ", ".join(missing))


def require_tts_v1_env():
    missing = []
    if not TTS_APP_ID:
        missing.append("TTS_APP_ID")
    if not _resolve_v1_access_token():
        missing.append("TTS_V1_ACCESS_TOKEN/TTS_ACCESS_TOKEN")
    if not TTS_VOICE_TYPE:
        missing.append("TTS_VOICE_TYPE")
    if missing:
        raise RuntimeError("TTS V1 缂哄皯鐜鍙橀噺: " + ", ".join(missing))


def require_tts_v3_env():
    missing = []
    if TTS_WS_AUTH_MODE == "x_api" and not TTS_APP_ID:
        missing.append("TTS_APP_ID")
    if not _resolve_v3_access_key():
        missing.append(
            "TTS_V3_API_KEY"
            if TTS_WS_AUTH_MODE == "api_key"
            else "TTS_V3_ACCESS_KEY/TTS_ACCESS_TOKEN"
        )
    if not TTS_VOICE_TYPE:
        missing.append("TTS_VOICE_TYPE")
    if not _resolve_ws_connect_resource_id():
        missing.append("TTS_RESOURCE_ID")
    if not TTS_WS_URL:
        missing.append("TTS_WS_URL")
    if missing:
        raise RuntimeError("TTS V3 缂哄皯鐜鍙橀噺: " + ", ".join(missing))


def require_tts_sse_env():
    missing = []
    if TTS_WS_AUTH_MODE == "x_api" and not TTS_APP_ID:
        missing.append("TTS_APP_ID")
    if not _resolve_v3_access_key():
        missing.append(
            "TTS_V3_API_KEY"
            if TTS_WS_AUTH_MODE == "api_key"
            else "TTS_V3_ACCESS_KEY/TTS_ACCESS_TOKEN"
        )
    if not _resolve_ws_connect_resource_id():
        missing.append("TTS_RESOURCE_ID")
    if not TTS_VOICE_TYPE:
        missing.append("TTS_VOICE_TYPE")
    if not TTS_SSE_URL:
        missing.append("TTS_SSE_URL")
    if missing:
        raise RuntimeError("TTS SSE 缂傚搫鐨悳顖氼暔閸欐﹢鍣? " + ", ".join(missing))


_BASE64_RE = re.compile(r"^[A-Za-z0-9+/=]+$")
_SAFE_SESSION_TAG_RE = re.compile(r"[^A-Za-z0-9_-]+")


def _safe_session_tag(value: str) -> str:
    return _SAFE_SESSION_TAG_RE.sub("_", value).strip("_")


def _resolve_resource_id(value: str) -> str:
    rid = (value or "").strip()
    if not rid or rid == "volc.tts.default":
        return "volc.service_type.10029"
    return rid


def _resolve_v3_access_key() -> str:
    if TTS_WS_AUTH_MODE == "api_key":
        return TTS_V3_API_KEY
    return (TTS_V3_ACCESS_KEY or TTS_ACCESS_TOKEN).strip()


def _has_v3_credentials() -> bool:
    if TTS_WS_AUTH_MODE == "api_key":
        return bool(TTS_V3_API_KEY)
    return bool(TTS_APP_ID and _resolve_v3_access_key())


def _build_v3_headers(resource_id: str, request_id: str | None = None) -> dict[str, str]:
    headers = {
        "Content-Type": "application/json",
        "X-Api-Resource-Id": resource_id,
    }
    if request_id:
        headers["X-Api-Request-Id"] = request_id
    if TTS_WS_AUTH_MODE == "api_key":
        headers["X-Api-Key"] = _resolve_v3_access_key()
    elif TTS_WS_AUTH_MODE == "x_api":
        headers["X-Api-App-Key"] = TTS_APP_ID
        headers["X-Api-Access-Key"] = _resolve_v3_access_key()
    else:
        raise RuntimeError(f"unsupported V3 TTS auth mode: {TTS_WS_AUTH_MODE}")
    return headers


def _resolve_v1_access_token() -> str:
    return (TTS_V1_ACCESS_TOKEN or VOLC_ACCESS_TOKEN or TTS_ACCESS_TOKEN).strip()


def _resolve_v1_resource_id() -> str:
    candidates = [TTS_V1_RESOURCE_ID, TTS_RESOURCE_ID]
    for rid in candidates:
        rid = (rid or "").strip()
        if not rid or rid == "volc.tts.default":
            continue
        if rid.startswith("seed-") or rid.startswith("TTS-"):
            continue
        return rid
    return "volc.service_type.10029"


def _resolve_ws_connect_resource_id() -> str:
    return _resolve_resource_id(
        TTS_WS_CONNECT_RESOURCE_ID or TTS_WS_RESOURCE_ID or TTS_RESOURCE_ID
    )


def _resolve_model_resource_id() -> str:
    return TTS_MODEL_RESOURCE_ID.strip()


def _v3_log_context(config: TtsV3Config) -> str:
    return (
        f"ws_url={config.ws_url} "
        f"app_id_configured={bool(config.app_id)} "
        f"access_key_configured={bool(config.access_token)} "
        f"auth_mode={config.auth_mode} "
        f"ws_connect_resource_id={config.ws_connect_resource_id} "
        f"model_resource_id={config.model_resource_id} "
        f"cluster={config.cluster} "
        f"voice_type={config.voice_type} "
        f"encoding={config.encoding} "
        f"sample_rate={config.sample_rate}"
    )


def _looks_like_base64(value: str) -> bool:
    if len(value) < 16:
        return False
    if not _BASE64_RE.match(value):
        return False
    mod = len(value) % 4
    return mod in (0, 2, 3)


def _extract_audio_b64(payload) -> str | None:
    if isinstance(payload, str):
        if _looks_like_base64(payload):
            return payload
        return None
    if isinstance(payload, dict):
        for key in ("audio", "audio_data", "audioData", "audio_base64", "chunk", "data"):
            if key in payload:
                val = payload[key]
                if isinstance(val, str) and _looks_like_base64(val):
                    return val
                found = _extract_audio_b64(val)
                if found:
                    return found
        for val in payload.values():
            found = _extract_audio_b64(val)
            if found:
                return found
    elif isinstance(payload, list):
        for item in payload:
            found = _extract_audio_b64(item)
            if found:
                return found
    return None


def pop_tts_segment(buffer: str, force_soft: bool) -> tuple[str | None, str]:
    if not buffer:
        return None, buffer

    punctuations = "銆傦紒锛燂紱\n"
    last_punc = -1
    for i in range(len(buffer) - 1, -1, -1):
        if buffer[i] in punctuations:
            last_punc = i
            break

    if last_punc >= 0:
        segment = buffer[: last_punc + 1].strip()
        rest = buffer[last_punc + 1 :]
        if segment:
            return segment, rest

    if len(buffer) >= TTS_SEGMENT_HARD_LEN:
        segment = buffer[:TTS_SEGMENT_HARD_LEN].strip()
        rest = buffer[TTS_SEGMENT_HARD_LEN :]
        return segment, rest

    if force_soft and len(buffer) >= TTS_SEGMENT_SOFT_MIN_LEN:
        return buffer.strip(), ""

    return None, buffer


async def synthesize_tts_segment(text: str, output_path):
    require_tts_v3_env()
    reqid = uuid.uuid4().hex
    resource_id = _resolve_ws_connect_resource_id()
    headers = _build_v3_headers(resource_id, reqid)

    body = {
        "user": {"uid": TTS_UID},
        "req_params": {
            "text": text,
            "speaker": TTS_VOICE_TYPE,
            "audio_params": {
                "format": TTS_ENCODING,
                "sample_rate": TTS_SAMPLE_RATE,
            },
        },
    }

    try:
        async with httpx.AsyncClient(timeout=ARK_TIMEOUT_SEC) as client:
            async def fetch_chunked(url: str):
                got_audio_chunked = False
                text_snippet = ""
                async with client.stream("POST", url, headers=headers, json=body) as resp:
                    status = resp.status_code
                    content_type = resp.headers.get("content-type", "")
                    if status != 200:
                        error_text = (await resp.aread())[:1500]
                        return False, status, content_type, error_text.decode("utf-8", "ignore")

                    is_textual = content_type.startswith("text/") or "json" in content_type
                    with output_path.open("wb") as f:
                        async for chunk in resp.aiter_bytes():
                            if chunk:
                                f.write(chunk)
                                got_audio_chunked = True
                                if is_textual and len(text_snippet) < 1000:
                                    text_snippet += chunk.decode("utf-8", "ignore")
                                    if len(text_snippet) > 1000:
                                        text_snippet = text_snippet[:1000]
                return got_audio_chunked, status, content_type, text_snippet

            async with client.stream(
                "POST",
                TTS_UNI_URL,
                headers=headers,
                json=body,
            ) as resp:
                if resp.status_code != 200:
                    error_text = (await resp.aread())[:1500]
                    print(
                        "TTS uni failed: "
                        f"url={TTS_UNI_URL} "
                        f"resource_id={resource_id} "
                        f"voice_type={TTS_VOICE_TYPE} "
                        f"status={resp.status_code} "
                        f"error={error_text.decode('utf-8', 'ignore')}"
                    )
                    raise RuntimeError(f"TTS uni HTTP {resp.status_code}")

                status = resp.status_code
                content_type = resp.headers.get("content-type", "")
                is_sse = "text/event-stream" in content_type or TTS_UNI_URL.endswith("/sse")
                got_audio = False
                debug_sse_lines: list[str] = []
                debug_text_snippet = ""

                with output_path.open("wb") as f:
                    if is_sse:
                        async for line in resp.aiter_lines():
                            if line and (line.startswith("data:") or line.startswith("event:")):
                                if len(debug_sse_lines) < 10:
                                    debug_sse_lines.append(line)
                            if not line:
                                continue
                            if not line.startswith("data:"):
                                continue
                            data_str = line[5:].strip()
                            if not data_str or data_str == "[DONE]":
                                continue
                            try:
                                payload = json.loads(data_str)
                            except Exception:
                                continue
                            audio_b64 = _extract_audio_b64(payload)
                            if audio_b64:
                                try:
                                    audio_bytes = base64.b64decode(audio_b64)
                                except Exception:
                                    continue
                                f.write(audio_bytes)
                                got_audio = True
                    else:
                        is_textual = content_type.startswith("text/") or "json" in content_type
                        async for chunk in resp.aiter_bytes():
                            if chunk:
                                f.write(chunk)
                                got_audio = True
                                if is_textual and len(debug_text_snippet) < 1000:
                                    debug_text_snippet += chunk.decode("utf-8", "ignore")
                                    if len(debug_text_snippet) > 1000:
                                        debug_text_snippet = debug_text_snippet[:1000]

                if not got_audio:
                    print(
                        "TTS uni warning: no audio bytes received "
                        f"url={TTS_UNI_URL} resource_id={resource_id} "
                        f"voice_type={TTS_VOICE_TYPE} status={status} content_type={content_type}"
                    )
                    if is_sse:
                        if debug_sse_lines:
                            print("TTS uni sse sample (first 10 lines):")
                            for item in debug_sse_lines:
                                print(f"  {item}")
                        chunked_url = (
                            TTS_UNI_URL[:-4] if TTS_UNI_URL.endswith("/sse") else TTS_UNI_URL
                        )
                        got_audio_chunked, c_status, c_type, c_text = await fetch_chunked(
                            chunked_url
                        )
                        if got_audio_chunked:
                            return
                        print(
                            "TTS uni chunked fallback no audio "
                            f"url={chunked_url} status={c_status} content_type={c_type}"
                        )
                        if c_text:
                            print("TTS uni chunked text sample:")
                            print(c_text)
                    else:
                        if debug_text_snippet:
                            print("TTS uni text sample:")
                            print(debug_text_snippet)
    except Exception as e:
        print(
            "TTS uni exception: "
            f"url={TTS_UNI_URL} "
            f"resource_id={resource_id} "
            f"voice_type={TTS_VOICE_TYPE} "
            f"error={type(e).__name__}: {e}"
        )
        raise


async def stream_tts_v3_sse(text: str, session_id: str | None = None):
    require_tts_sse_env()
    cleaned = (text or "").strip()
    if not cleaned:
        return

    url = TTS_SSE_URL or TTS_UNI_URL
    headers = _build_v3_headers(_resolve_ws_connect_resource_id(), uuid.uuid4().hex)
    body = {
        "user": {"uid": session_id or TTS_UID},
        "namespace": "BidirectionalTTS",
        "req_params": {
            "text": cleaned,
            "speaker": TTS_VOICE_TYPE,
            "audio_params": {
                "format": TTS_ENCODING,
                "sample_rate": TTS_SAMPLE_RATE,
            },
        },
    }

    print(
        "TTS SSE start "
        f"url={url} resource_id={_resolve_ws_connect_resource_id()} speaker={TTS_VOICE_TYPE} "
        f"sample_rate={TTS_SAMPLE_RATE} text_len={len(cleaned)}"
    )

    timeout = httpx.Timeout(TTS_STREAM_TIMEOUT_SEC, read=TTS_STREAM_READ_TIMEOUT_SEC)
    async with httpx.AsyncClient(timeout=timeout) as client:
        async with client.stream("POST", url, headers=headers, json=body) as resp:
            if resp.status_code != 200:
                error_text = (await resp.aread())[:1500]
                print(
                    "TTS SSE failed "
                    f"status={resp.status_code} "
                    f"error={error_text.decode('utf-8', 'ignore')[:300]}"
                )
                raise RuntimeError(f"TTS SSE HTTP {resp.status_code}")

            content_type = resp.headers.get("content-type", "")
            event_name: str | None = None
            data_lines: list[str] = []
            chunk_index = 0
            total_bytes = 0
            last_event_keys: list[str] | None = None

            async for line in resp.aiter_lines():
                if line == "":
                    if not data_lines:
                        event_name = None
                        continue
                    data_str = "\n".join(data_lines).strip()
                    data_lines = []
                    if not data_str:
                        event_name = None
                        continue
                    if data_str == "[DONE]":
                        break
                    try:
                        payload = json.loads(data_str)
                    except Exception:
                        print(f"TTS SSE parse warning: non-JSON data={data_str[:200]}")
                        event_name = None
                        continue

                    if event_name == "done":
                        break
                    if isinstance(payload, dict) and (
                        payload.get("type") == "done"
                        or payload.get("event") == "done"
                        or payload.get("is_end") is True
                        or payload.get("done") is True
                    ):
                        break

                    audio_b64 = _extract_audio_b64(payload)
                    if audio_b64:
                        try:
                            audio_bytes = base64.b64decode(audio_b64)
                        except Exception as e:
                            print(f"TTS SSE base64 decode failed: {type(e).__name__}: {e}")
                            event_name = None
                            continue
                        chunk_index += 1
                        total_bytes += len(audio_bytes)
                        if chunk_index == 1:
                            print(
                                "TTS SSE first audio chunk received "
                                f"index={chunk_index} size={len(audio_bytes)}"
                            )
                        yield audio_bytes
                    else:
                        if isinstance(payload, dict):
                            last_event_keys = list(payload.keys())
                        print(
                            "TTS SSE event without audio "
                            f"keys={last_event_keys} content_type={content_type}"
                        )

                    event_name = None
                    continue

                if line.startswith("event:"):
                    event_name = line[6:].strip()
                elif line.startswith("data:"):
                    data_lines.append(line[5:].strip())
                else:
                    continue

            if chunk_index == 0:
                print(
                    "TTS SSE warning: no audio bytes received "
                    f"content_type={content_type} last_event_keys={last_event_keys}"
                )
                raise RuntimeError("TTS SSE no audio")

            print(
                "TTS SSE stream completed "
                f"chunks={chunk_index} total_bytes={total_bytes}"
            )


async def synthesize_tts_v1_full_text(text: str, session_id: str | None = None) -> str:
    require_tts_v1_env()
    reqid = uuid.uuid4().hex
    resource_id = _resolve_v1_resource_id()
    v1_token = _resolve_v1_access_token()
    encoding = (TTS_ENCODING or "mp3").strip().lower()
    if encoding in ("mpeg", ""):
        encoding = "mp3"
    elif encoding == "ogg":
        encoding = "ogg_opus"
    elif encoding == "raw":
        encoding = "pcm"
    elif encoding not in ("mp3", "wav", "ogg_opus", "pcm"):
        encoding = "mp3"
    headers = {
        "Authorization": f"Bearer;{v1_token}",
        "Content-Type": "application/json",
        "X-Api-Resource-Id": resource_id,
    }
    body = {
        "app": {
            "appid": TTS_APP_ID,
            "token": v1_token,
            "cluster": "volcano_tts",
        },
        "user": {"uid": "debug-user"},
        "audio": {
            "voice_type": TTS_VOICE_TYPE,
            "encoding": encoding,
            "speed_ratio": 1.0,
            "sample_rate": TTS_SAMPLE_RATE,
        },
        "request": {
            "reqid": reqid,
            "text": text,
            "operation": "query",
        },
    }

    async with httpx.AsyncClient(timeout=30) as client:
        resp = await client.post(
            "https://openspeech.bytedance.com/api/v1/tts", headers=headers, json=body
        )

    if resp.status_code != 200:
        print(f"TTS v1 failed: status={resp.status_code}")
        print(resp.text[:2000])
        raise RuntimeError(f"TTS v1 HTTP {resp.status_code}")

    try:
        payload = resp.json()
    except Exception:
        print("TTS v1 response not JSON")
        print(resp.text[:2000])
        raise RuntimeError("TTS v1 invalid response")

    data_b64 = payload.get("data")
    if not data_b64:
        print("TTS v1 response missing data")
        print(json.dumps(payload, ensure_ascii=False, indent=2)[:2000])
        raise RuntimeError("TTS v1 missing data")

    try:
        audio_bytes = base64.b64decode(data_b64)
    except Exception as e:
        print(f"TTS v1 base64 decode failed: {type(e).__name__}: {e}")
        raise RuntimeError("TTS v1 decode failed")

    session_tag = _safe_session_tag(session_id) if session_id else ""
    prefix = f"tts_full_{session_tag}_" if session_tag else "tts_full_"
    filename = f"{prefix}{reqid}.{_audio_ext_for_encoding(encoding)}"
    output_path = TTS_SEGMENTS_DIR / filename
    output_path.write_bytes(audio_bytes)
    return f"/tts/{filename}"


def _build_v3_config() -> TtsV3Config:
    encoding = (TTS_ENCODING or "mp3").strip()
    if encoding.lower() == "wav":
        print("TTS v3 warning: wav not recommended for streaming, fallback to mp3")
        encoding = "mp3"
    config = TtsV3Config(
        ws_url=TTS_WS_URL,
        app_id=TTS_APP_ID,
        access_token=_resolve_v3_access_key(),
        auth_mode=(TTS_WS_AUTH_MODE or "x_api"),
        ws_connect_resource_id=_resolve_ws_connect_resource_id(),
        model_resource_id=_resolve_model_resource_id(),
        voice_type=TTS_VOICE_TYPE,
        encoding=encoding,
        sample_rate=TTS_SAMPLE_RATE,
        speed_ratio=TTS_SPEED_RATIO,
        uid=TTS_UID,
        cluster=TTS_CLUSTER,
        connect_timeout_sec=TTS_WS_CONNECT_TIMEOUT_SEC,
        read_timeout_sec=TTS_WS_READ_TIMEOUT_SEC,
    )
    if config.voice_type.startswith("S_") and config.model_resource_id not in {
        "seed-tts-2.0-standard",
        "seed-tts-2.0-expressive",
    }:
        raise RuntimeError(
            "克隆音色需要 TTS_MODEL_RESOURCE_ID=seed-tts-2.0-standard 或 "
            "seed-tts-2.0-expressive"
        )
    return config


def _audio_ext_for_encoding(encoding: str) -> str:
    val = (encoding or "").lower()
    if val in ("mp3", "mpeg"):
        return "mp3"
    if val == "wav":
        return "wav"
    if val in ("ogg_opus", "ogg"):
        return "ogg"
    if val in ("pcm", "raw"):
        return "pcm"
    return "mp3"


def _load_tts_cache_index() -> dict[str, str]:
    if not TTS_CACHE_INDEX_FILE.exists():
        return {}
    try:
        data = json.loads(TTS_CACHE_INDEX_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}
    if not isinstance(data, dict):
        return {}
    return {str(k): str(v) for k, v in data.items()}


def _save_tts_cache_index(index: dict[str, str]) -> None:
    tmp = TTS_CACHE_INDEX_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(TTS_CACHE_INDEX_FILE)


def _build_tts_cache_key(text: str, cache_key: str | None) -> str:
    seed = "|".join(
        [
            (cache_key or text).strip(),
            TTS_VOICE_TYPE,
            TTS_ENCODING,
            str(TTS_SAMPLE_RATE),
            str(TTS_SPEED_RATIO),
            _resolve_model_resource_id(),
            _resolve_ws_connect_resource_id(),
        ]
    )
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:24]
    return f"tts_cache_{digest}"


def _resolve_cached_audio_url(cache_key: str) -> str | None:
    index = _load_tts_cache_index()
    filename = index.get(cache_key)
    if not filename:
        return None
    path = TTS_SEGMENTS_DIR / filename
    if not path.exists():
        return None
    return f"/tts/{filename}"


def _save_cached_audio_url(cache_key: str, audio_url: str) -> None:
    filename = audio_url.removeprefix("/tts/")
    index = _load_tts_cache_index()
    index[cache_key] = filename
    _save_tts_cache_index(index)


async def synthesize_tts_v3_full_text(text: str, session_id: str | None = None) -> str:
    require_tts_v3_env()
    config = _build_v3_config()
    client = V3TTSWebSocketClient(config)
    try:
        await client.connect()
    except Exception as e:
        print(f"TTS v3 ws connect failed: {e} ctx={_v3_log_context(config)}")
        raise

    audio_chunks: list[bytes] = []
    try:
        await client.send_text_chunk(text, is_final=True)
        async for audio in client.iter_audio_chunks():
            audio_chunks.append(audio)
    finally:
        await client.close()

    if not audio_chunks:
        print(f"TTS v3 returned empty audio ctx={_v3_log_context(config)}")
        raise RuntimeError("TTS v3 returned empty audio")

    audio_bytes = b"".join(audio_chunks)
    session_tag = _safe_session_tag(session_id) if session_id else ""
    prefix = f"tts_full_{session_tag}_" if session_tag else "tts_full_"
    filename = f"{prefix}{uuid.uuid4().hex}.{_audio_ext_for_encoding(config.encoding)}"
    output_path = TTS_SEGMENTS_DIR / filename
    output_path.write_bytes(audio_bytes)
    return f"/tts/{filename}"


async def synthesize_tts_full_text_cached(
    text: str,
    session_id: str | None = None,
    cache_key: str | None = None,
) -> str:
    effective_cache_key = _build_tts_cache_key(text, cache_key)
    cached_url = _resolve_cached_audio_url(effective_cache_key)
    if cached_url:
        return cached_url

    try:
        audio_url = await synthesize_tts_v3_full_text(text, session_id)
    except Exception as e:
        if _resolve_ws_connect_resource_id().startswith("seed-"):
            raise RuntimeError("Seed TTS 音频生成失败，未回退到 V1 以保持音色一致") from e
        print(f"TTS v3 failed, fallback to v1: {e}")
        audio_url = await synthesize_tts_v1_full_text(text, session_id)

    _save_cached_audio_url(effective_cache_key, audio_url)
    return audio_url


async def synthesize_tts_v3_stream(text_async_iter, session_id: str | None = None):
    require_tts_v3_env()
    config = _build_v3_config()
    client = V3TTSWebSocketClient(config)
    try:
        await client.connect()
    except Exception as e:
        print(f"TTS v3 ws connect failed: {e} ctx={_v3_log_context(config)}")
        raise

    audio_queue: asyncio.Queue[bytes | Exception | None] = asyncio.Queue()
    done_event = asyncio.Event()

    async def recv_audio():
        try:
            async for audio in client.iter_audio_chunks():
                await audio_queue.put(audio)
        except Exception as e:
            await audio_queue.put(e)
        finally:
            done_event.set()

    recv_task = asyncio.create_task(recv_audio())

    try:
        async for text_chunk in text_async_iter:
            await client.send_text_chunk(text_chunk, is_final=False)
        await client.send_text_chunk("", is_final=True)

        while True:
            if done_event.is_set() and audio_queue.empty():
                break
            item = await audio_queue.get()
            if item is None:
                continue
            if isinstance(item, Exception):
                raise item
            yield item
    except Exception as e:
        print(f"TTS v3 stream failed: {e} ctx={_v3_log_context(config)}")
        raise
    finally:
        recv_task.cancel()
        await client.close()

