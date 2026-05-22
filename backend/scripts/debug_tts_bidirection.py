import argparse
import asyncio
import gzip
import importlib
import json
import os
import sys
import time
import uuid
from pathlib import Path

TEST_TEXT = "Hello, this is a TTS debug test."

DEFAULT_WS_URL = "wss://openspeech.bytedance.com/api/v3/tts/bidirection"
DEFAULT_CLUSTER = "volcano_tts"
DEFAULT_ENCODING = "mp3"


def get_env(name: str, required: bool = True, default: str = "") -> str:
    value = os.getenv(name, default).strip()
    if required and not value:
        raise RuntimeError(f"missing env: {name}")
    return value


def build_tts_request_bytes(
    *,
    app_id: str,
    token: str,
    cluster: str,
    voice_type: str,
    encoding: str,
    text: str,
    reqid: str,
    operation: str,
) -> bytes:
    request_json = {
        "app": {
            "appid": app_id,
            "token": token,
            "cluster": cluster,
        },
        "user": {"uid": "debug_tts"},
        "audio": {
            "voice_type": voice_type,
            "encoding": encoding,
        },
        "request": {
            "reqid": reqid,
            "text": text,
            "text_type": "plain",
            "operation": operation,
        },
    }

    payload = json.dumps(request_json, ensure_ascii=False).encode("utf-8")
    payload = gzip.compress(payload)

    header = bytearray(b"\x11\x10\x11\x00")
    header.extend(len(payload).to_bytes(4, "big"))
    header.extend(payload)
    return bytes(header)


def parse_tts_response_bytes(chunk: bytes) -> tuple[bool, bytes | None]:
    if len(chunk) < 4:
        return False, None

    header_size = chunk[0] & 0x0F
    message_type = chunk[1] >> 4
    message_flags = chunk[1] & 0x0F
    compression = chunk[2] & 0x0F
    payload = chunk[header_size * 4 :]

    if message_type == 0xF:
        if len(payload) < 8:
            raise RuntimeError("TTS error: response too short")
        error_code = int.from_bytes(payload[:4], "big")
        error_size = int.from_bytes(payload[4:8], "big")
        error_msg = payload[8 : 8 + error_size]
        if compression == 1:
            error_msg = gzip.decompress(error_msg)
        raise RuntimeError(
            f"TTS error: code={error_code}, msg={error_msg.decode('utf-8', 'ignore')}"
        )

    if message_type == 0xB:
        if message_flags == 0 or len(payload) < 8:
            return False, None
        seq = int.from_bytes(payload[:4], "big", signed=True)
        size = int.from_bytes(payload[4:8], "big")
        audio = payload[8 : 8 + size]
        done = seq < 0
        return done, audio

    return False, None


def try_official_sdk() -> bool:
    candidates = [
        ("volcengine", None),
        ("volcengine.speech", None),
        ("volcengine.tts", None),
    ]
    for module_name, _ in candidates:
        try:
            importlib.import_module(module_name)
            print(f"[sdk] detected module: {module_name}")
            print("[sdk] no bidirectional TTS helper detected, falling back to raw WS.")
            return False
        except Exception:
            continue
    print("[sdk] official SDK not available, using raw WS.")
    return False


def mask_secret(value: str) -> str:
    if not value:
        return ""
    if len(value) <= 8:
        return value[:2] + "***"
    return f"{value[:4]}...{value[-4:]}"


async def run_prod_client(label: str | None = None):
    from app.features.tts.service import _build_v3_config
    from app.features.tts.clients.v3_ws_client import V3TTSWebSocketClient

    config = _build_v3_config()
    client = V3TTSWebSocketClient(config)
    output_dir = Path(__file__).parent / "tmp_tts_test"
    output_dir.mkdir(parents=True, exist_ok=True)
    filename = f"tts_prod_{int(time.time())}_{uuid.uuid4().hex}.{config.encoding}"
    output_path = output_dir / filename

    summary = {
        "connect_success": False,
        "received_any_frame": False,
        "received_audio": False,
        "first_frame_type": None,
        "first_frame_flags": None,
        "first_frame_payload_size": None,
        "stage": None,
        "timeout": False,
        "error": None,
    }

    prefix = f"[prod:{label}]" if label else "[prod]"
    print(f"{prefix} ws_url:", config.ws_url)
    print(f"{prefix} auth_mode:", config.auth_mode)
    print(f"{prefix} app_id:", config.app_id)
    print(f"{prefix} access_key:", mask_secret(config.access_token))
    print(f"{prefix} ws_connect_resource_id:", config.ws_connect_resource_id)
    print(f"{prefix} model_resource_id:", config.model_resource_id)
    print(f"{prefix} cluster:", config.cluster)
    print(f"{prefix} voice_type:", config.voice_type)
    print(f"{prefix} encoding:", config.encoding)
    print(f"{prefix} sample_rate:", config.sample_rate)

    try:
        await client.connect()
        summary["connect_success"] = True
        await client.send_text_chunk(TEST_TEXT, is_final=True)

        audio_chunks = []
        async for audio in client.iter_audio_chunks():
            audio_chunks.append(audio)
        if audio_chunks:
            output_path.write_bytes(b"".join(audio_chunks))
            summary["received_audio"] = True
    except Exception as e:
        summary["error"] = f"{type(e).__name__}: {e}"
        if "timeout" in str(e).lower():
            summary["timeout"] = True
    finally:
        try:
            await client.close()
        except Exception:
            pass

    summary["received_any_frame"] = bool(getattr(client, "_recv_any_frame", False))
    summary["first_frame_type"] = getattr(client, "_first_frame_type", None)
    summary["first_frame_flags"] = getattr(client, "_first_frame_flags", None)
    summary["first_frame_payload_size"] = getattr(
        client, "_first_frame_payload_size", None
    )
    summary["stage"] = getattr(client, "_last_timeout_stage", None)

    print(f"{prefix} summary connect_success:", summary["connect_success"])
    print(f"{prefix} summary received_any_frame:", summary["received_any_frame"])
    print(f"{prefix} summary received_audio:", summary["received_audio"])
    print(f"{prefix} summary first_frame_type:", summary["first_frame_type"])
    print(f"{prefix} summary first_frame_flags:", summary["first_frame_flags"])
    print(f"{prefix} summary first_frame_payload_size:", summary["first_frame_payload_size"])
    print(f"{prefix} summary stage:", summary["stage"])
    print(f"{prefix} summary timeout:", summary["timeout"])
    print(f"{prefix} summary error:", summary["error"])
    if summary["received_audio"]:
        print(f"{prefix} summary audio_saved:", output_path)
    else:
        if output_path.exists():
            output_path.unlink(missing_ok=True)

    return summary


def _with_env(overrides: dict[str, str | None]):
    original = {}
    for key, value in overrides.items():
        original[key] = os.environ.get(key)
        if value is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = value
    return original


def _restore_env(original: dict[str, str | None]):
    for key, value in original.items():
        if value is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = value


async def run_combo_experiments():
    combos = [
        ("bearer_seed", "bearer", "seed-tts-2.0"),
        ("bearer_service", "bearer", "volc.service_type.10029"),
        ("x_api_seed", "x_api", "seed-tts-2.0"),
        ("x_api_service", "x_api", "volc.service_type.10029"),
    ]
    results = []
    for label, auth_mode, connect_rid in combos:
        overrides = {
            "TTS_WS_AUTH_MODE": auth_mode,
            "TTS_WS_CONNECT_RESOURCE_ID": connect_rid,
        }
        original = _with_env(overrides)
        try:
            summary = await run_prod_client(label)
            results.append((label, auth_mode, connect_rid, summary))
        finally:
            _restore_env(original)

    print("\n[combo-summary]")
    for label, auth_mode, connect_rid, summary in results:
        print(
            f"{label} auth={auth_mode} connect_rid={connect_rid} "
            f"connect={summary['connect_success']} any_frame={summary['received_any_frame']} "
            f"audio={summary['received_audio']} first_frame={summary['first_frame_type']} "
            f"timeout={summary['timeout']} error={summary['error']}"
        )

async def run_handshake_matrix():
    app_id = get_env("TTS_APP_ID")
    token = os.getenv("TTS_V3_ACCESS_KEY", "").strip() or os.getenv("TTS_ACCESS_TOKEN", "").strip()
    if not token:
        raise RuntimeError("missing env: TTS_V3_ACCESS_KEY/TTS_ACCESS_TOKEN")
    resource_id = (
        os.getenv("TTS_WS_RESOURCE_ID", "").strip()
        or os.getenv("TTS_RESOURCE_ID", "").strip()
    )
    if not resource_id:
        raise RuntimeError("missing env: TTS_WS_RESOURCE_ID/TTS_RESOURCE_ID")
    voice_type = get_env("TTS_VOICE_TYPE")
    ws_url = get_env("TTS_WS_URL", required=False, default=DEFAULT_WS_URL)

    cluster = os.getenv("TTS_CLUSTER", DEFAULT_CLUSTER).strip() or DEFAULT_CLUSTER
    encoding = os.getenv("TTS_ENCODING", DEFAULT_ENCODING).strip() or DEFAULT_ENCODING

    print(f"[config] ws_url: {ws_url}")
    print(f"[config] resource_id(header): {resource_id}")
    print(f"[config] voice_type: {voice_type}")
    print(f"[config] app.cluster: {cluster}")
    print(f"[config] encoding: {encoding}")

    try:
        import websockets
    except Exception as e:
        raise RuntimeError(f"missing dependency: websockets ({e})")

    token_mask = token[:6] + ("..." if len(token) > 6 else "")
    cases = [
        (
            "A1",
            {
                "Authorization": f"Bearer;{token}",
                "Resource-Id": resource_id,
            },
            f"Bearer;{token_mask}",
        ),
        (
            "A2",
            {
                "Authorization": f"Bearer; {token}",
                "Resource-Id": resource_id,
            },
            f"Bearer; {token_mask}",
        ),
        (
            "A3",
            {
                "Authorization": f"Bearer {token}",
                "Resource-Id": resource_id,
            },
            f"Bearer {token_mask}",
        ),
        (
            "B1",
            {
                "Authorization": f"Bearer;{token}",
                "X-Api-Resource-Id": resource_id,
            },
            f"Bearer;{token_mask}",
        ),
        (
            "B2",
            {
                "Authorization": f"Bearer; {token}",
                "X-Api-Resource-Id": resource_id,
            },
            f"Bearer; {token_mask}",
        ),
        (
            "B3",
            {
                "Authorization": f"Bearer {token}",
                "X-Api-Resource-Id": resource_id,
            },
            f"Bearer {token_mask}",
        ),
    ]

    output_dir = Path(__file__).parent / "tmp_tts_test"
    output_dir.mkdir(parents=True, exist_ok=True)

    def log_ws_error(case_name: str, err: Exception):
        print(f"[case {case_name}] handshake failed: {type(err).__name__}: {err}")
        exc_mod = sys.modules.get("websockets.exceptions")
        if exc_mod:
            invalid_status = getattr(exc_mod, "InvalidStatusCode", None)
            if invalid_status and isinstance(err, invalid_status):
                status = getattr(err, "status_code", None)
                headers = getattr(err, "headers", None)
                print(f"[case {case_name}] ws status: {status}")
                if headers:
                    print(f"[case {case_name}] ws headers: {headers}")

    success = False

    for case_name, headers, auth_display in cases:
        header_names = ", ".join(headers.keys())
        print(f"[case {case_name}] headers: {header_names}")
        print(f"[case {case_name}] authorization: {auth_display}")

        connected = False
        sent_start = False
        sent_submit = False
        sent_finish = False
        got_audio = False

        try:
            async with websockets.connect(
                ws_url, additional_headers=headers, ping_interval=None
            ) as ws:
                connected = True
                print(f"[case {case_name}] handshake ok")

                reqid = uuid.uuid4().hex
                filename = f"tts_test_{case_name}_{int(time.time())}_{uuid.uuid4().hex}.{encoding}"
                output_path = output_dir / filename

                print(f"[case {case_name}] start -> send")
                await ws.send(
                    build_tts_request_bytes(
                        app_id=app_id,
                        token=token,
                        cluster=cluster,
                        voice_type=voice_type,
                        encoding=encoding,
                        text="",
                        reqid=reqid,
                        operation="start",
                    )
                )
                sent_start = True
                print(f"[case {case_name}] start -> sent")

                print(f"[case {case_name}] submit -> send")
                await ws.send(
                    build_tts_request_bytes(
                        app_id=app_id,
                        token=token,
                        cluster=cluster,
                        voice_type=voice_type,
                        encoding=encoding,
                        text=TEST_TEXT,
                        reqid=reqid,
                        operation="submit",
                    )
                )
                sent_submit = True
                print(f"[case {case_name}] submit -> sent")

                print(f"[case {case_name}] finish -> send")
                await ws.send(
                    build_tts_request_bytes(
                        app_id=app_id,
                        token=token,
                        cluster=cluster,
                        voice_type=voice_type,
                        encoding=encoding,
                        text="",
                        reqid=reqid,
                        operation="finish",
                    )
                )
                sent_finish = True
                print(f"[case {case_name}] finish -> sent")

                with output_path.open("wb") as f:
                    while True:
                        resp = await ws.recv()
                        if isinstance(resp, str):
                            print(f"[case {case_name}] recv text: {resp[:200]}")
                            continue
                        done, audio = parse_tts_response_bytes(resp)
                        if audio:
                            got_audio = True
                            f.write(audio)
                        if done:
                            break

                print(f"[case {case_name}] connected:", "yes" if connected else "no")
                print(f"[case {case_name}] sent start:", "yes" if sent_start else "no")
                print(f"[case {case_name}] sent submit:", "yes" if sent_submit else "no")
                print(f"[case {case_name}] sent finish:", "yes" if sent_finish else "no")
                print(f"[case {case_name}] received audio:", "yes" if got_audio else "no")

                if got_audio:
                    print(f"[case {case_name}] saved: {output_path}")
                else:
                    if output_path.exists():
                        output_path.unlink(missing_ok=True)
                    print(f"[case {case_name}] no audio received; output file removed")

                print(f"[case {case_name}] success; stop further tests")
                success = True
                break
        except Exception as e:
            log_ws_error(case_name, e)
            continue

    if not success:
        print("[summary] all handshake combinations failed")
        print("[summary] likely service capability or permission issue, not body params")


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--matrix", action="store_true", help="run header matrix tests")
    parser.add_argument("--combo", action="store_true", help="run auth/resource combos")
    parser.add_argument("--auth-mode", choices=["x_api", "bearer"])
    parser.add_argument("--ws-connect-resource-id")
    parser.add_argument("--model-resource-id")
    parser.add_argument("--cluster")
    args = parser.parse_args()

    try_official_sdk()
    overrides = {}
    if args.auth_mode:
        overrides["TTS_WS_AUTH_MODE"] = args.auth_mode
    if args.ws_connect_resource_id:
        overrides["TTS_WS_CONNECT_RESOURCE_ID"] = args.ws_connect_resource_id
    if args.model_resource_id:
        overrides["TTS_MODEL_RESOURCE_ID"] = args.model_resource_id
    if args.cluster:
        overrides["TTS_CLUSTER"] = args.cluster

    original = _with_env(overrides) if overrides else None
    try:
        await run_prod_client()
    finally:
        if original is not None:
            _restore_env(original)
    if args.combo:
        await run_combo_experiments()
    if args.matrix:
        await run_handshake_matrix()


if __name__ == "__main__":
    asyncio.run(main())

