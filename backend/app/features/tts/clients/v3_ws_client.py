import asyncio
import gzip
import json
import logging
import time
import uuid

from app.features.tts.models import TtsV3Config


_HEADER_PREFIX = b"\x11\x10\x11\x00"


def _parse_outgoing_header(payload: bytes) -> dict:
    if not payload or len(payload) < 4:
        return {
            "protocol_version": None,
            "header_size": None,
            "message_type": None,
            "flags": None,
            "serialization": None,
            "compression": None,
            "payload_len": None,
        }
    protocol_version = payload[0] >> 4
    header_size = payload[0] & 0x0F
    message_type = payload[1] >> 4
    flags = payload[1] & 0x0F
    serialization = payload[2] >> 4
    compression = payload[2] & 0x0F
    payload_len = None
    if len(payload) >= 8:
        payload_len = int.from_bytes(payload[4:8], "big")
    return {
        "protocol_version": protocol_version,
        "header_size": header_size,
        "message_type": message_type,
        "flags": flags,
        "serialization": serialization,
        "compression": compression,
        "payload_len": payload_len,
    }


def _build_request_json(
    *,
    config: TtsV3Config,
    reqid: str,
    text: str,
    operation: str,
) -> dict:
    audio_params = {
        "format": config.encoding,
    }
    if config.sample_rate:
        audio_params["sample_rate"] = config.sample_rate

    req_params = {
        "text": text,
        "speakerid": config.voice_type,
        "model": config.model_resource_id,
        "audio_params": audio_params,
    }

    request_json = {
        "user": {"uid": config.uid},
        "namespace": "BidirectionalTTS",
        "req_params": req_params,
    }
    return request_json


def _build_request_bytes(
    *,
    config: TtsV3Config,
    reqid: str,
    text: str,
    operation: str,
) -> bytes:
    request_json = _build_request_json(
        config=config,
        reqid=reqid,
        text=text,
        operation=operation,
    )

    payload = json.dumps(request_json, ensure_ascii=False).encode("utf-8")
    payload = gzip.compress(payload)

    header = bytearray(_HEADER_PREFIX)
    header.extend(len(payload).to_bytes(4, "big"))
    header.extend(payload)
    return bytes(header)


def _parse_response_bytes(chunk: bytes) -> tuple[bool, bytes | None]:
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
        logging.getLogger("tts.v3").error(
            "tts ws error frame code=%s msg=%s",
            error_code,
            error_msg.decode("utf-8", "ignore"),
        )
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

    logger = logging.getLogger("tts.v3")
    logger.info(
        "tts ws recv unknown frame type=%s flags=%s payload_size=%s",
        message_type,
        message_flags,
        len(payload),
    )
    return False, None


class V3TTSWebSocketClient:
    def __init__(self, config: TtsV3Config, logger: logging.Logger | None = None):
        self.config = config
        self.logger = logger or logging.getLogger("tts.v3")
        self.ws = None
        self.reqid = uuid.uuid4().hex
        self._connected = False
        self._sent_finish = False
        self._sent_start = False
        self._sent_submit = False
        self._last_frame_at: float | None = None
        self._first_frame_at: float | None = None
        self._first_frame_type: str | None = None
        self._first_frame_flags: int | None = None
        self._first_frame_payload_size: int | None = None
        self._last_non_audio_frame_type: str | None = None
        self._recv_any_frame = False
        self._last_timeout_stage: str | None = None
        self._send_seq = 0
        self._payload_logged = False
        self._last_send_stage: str = "before_send"
        self._last_send_index: int = 0
        self._last_send_type: str | None = None
        self._last_send_len: int | None = None

    def _print_send_meta(
        self,
        *,
        stage: str,
        operation: str,
        payload: bytes | str,
        request_json: dict | None = None,
    ):
        send_type = "str" if isinstance(payload, str) else "bytes"
        send_len = len(payload)
        self._last_send_stage = stage
        self._last_send_index = self._send_seq
        self._last_send_type = send_type
        self._last_send_len = send_len
        print(
            f"[v3] send stage={stage} idx={self._send_seq} op={operation} "
            f"type={send_type} len={send_len}"
        )
        if isinstance(payload, str):
            print(f"[v3] send preview(str)={payload[:120]}")
        else:
            hex_preview = payload[:24].hex()
            print(f"[v3] send preview(bytes)={hex_preview}")

        if request_json and not self._payload_logged:
            try:
                top_keys = list(request_json.keys())
                namespace = request_json.get("namespace")
                uid_present = bool(request_json.get("user", {}).get("uid"))
                req_params = request_json.get("req_params", {}) or {}
                req_keys = list(req_params.keys())
                speaker = req_params.get("speaker")
                audio_params = req_params.get("audio_params")
                text_val = req_params.get("text") or ""
                text_preview = text_val[:80]
                print(f"[v3] send payload #1 top_keys={top_keys}")
                print(f"[v3] send payload #1 namespace={namespace}")
                print(f"[v3] send payload #1 uid_present={uid_present}")
                print(f"[v3] send payload #1 req_keys={req_keys}")
                print(f"[v3] send payload #1 speaker={speaker}")
                print(f"[v3] send payload #1 audio_params={audio_params}")
                print(f"[v3] send payload #1 text_len={len(text_val)} text_preview={text_preview}")
            except Exception:
                pass
            self._payload_logged = True

    def _log_close(self, stage: str, err: Exception | None = None):
        code = getattr(err, "code", None)
        reason = getattr(err, "reason", None)
        self.logger.warning(
            "tts ws closed stage=%s code=%s reason=%s recv_any_frame=%s first_frame_type=%s "
            "last_non_audio_frame_type=%s sent_finish=%s",
            stage,
            code,
            reason,
            self._recv_any_frame,
            self._first_frame_type,
            self._last_non_audio_frame_type,
            self._sent_finish,
        )
        print(
            f"[v3] closed stage={stage} code={code} reason={reason} "
            f"recv_any_frame={self._recv_any_frame} first_frame_type={self._first_frame_type} "
            f"last_non_audio_frame_type={self._last_non_audio_frame_type} sent_finish={self._sent_finish} "
            f"last_send_stage={self._last_send_stage} last_send_index={self._last_send_index} "
            f"last_send_type={self._last_send_type} last_send_len={self._last_send_len}"
        )

    def _mask_secret(self, value: str) -> str:
        if not value:
            return ""
        if len(value) <= 8:
            return value[0:2] + "***"
        return f"{value[:4]}...{value[-4:]}"

    async def connect(self):
        try:
            import websockets
        except Exception as e:
            raise RuntimeError(f"missing dependency: websockets ({e})")

        self.logger.info(
            "tts ws connect start url=%s auth_mode=%s resource_id=%s encoding=%s",
            self.config.ws_url,
            self.config.auth_mode,
            self.config.ws_connect_resource_id,
            self.config.encoding,
        )
        self.logger.info(
            "tts ws connect params app_id=%s access_key=%s cluster=%s voice_type=%s sample_rate=%s",
            self.config.app_id,
            self._mask_secret(self.config.access_token),
            self.config.cluster,
            self.config.voice_type,
            self.config.sample_rate,
        )
        if self.config.auth_mode == "bearer":
            headers = {
                "Authorization": f"Bearer;{self.config.access_token}",
                "Resource-Id": self.config.ws_connect_resource_id,
            }
        else:
            headers = {
                "X-Api-App-Id": self.config.app_id,
                "X-Api-Access-Key": self.config.access_token,
                "X-Api-Resource-Id": self.config.ws_connect_resource_id,
            }
        try:
            self.ws = await websockets.connect(
                self.config.ws_url,
                additional_headers=headers,
                open_timeout=self.config.connect_timeout_sec,
                ping_interval=None,
            )
        except Exception as e:
            self.logger.error(
                "tts ws connect failed url=%s auth_mode=%s resource_id=%s error=%s",
                self.config.ws_url,
                self.config.auth_mode,
                self.config.ws_connect_resource_id,
                e,
            )
            raise
        self._connected = True
        self.logger.info(
            "tts ws connect success url=%s auth_mode=%s app_id=%s resource_id=%s cluster=%s voice_type=%s encoding=%s sample_rate=%s",
            self.config.ws_url,
            self.config.auth_mode,
            self.config.app_id,
            self.config.ws_connect_resource_id,
            self.config.cluster,
            self.config.voice_type,
            self.config.encoding,
            self.config.sample_rate,
        )
        # Use full client request semantics: no separate start frame.

    async def _send_operation(self, operation: str, text: str):
        if not self.ws or not self._connected:
            raise RuntimeError("TTS ws not connected")
        request_json = _build_request_json(
            config=self.config,
            reqid=self.reqid,
            text=text,
            operation=operation,
        )
        payload = _build_request_bytes(
            config=self.config,
            reqid=self.reqid,
            text=text,
            operation=operation,
        )
        try:
            top_keys = list(request_json.keys())
            namespace = request_json.get("namespace")
            uid_present = bool(request_json.get("user", {}).get("uid"))
            req_params = request_json.get("req_params", {}) or {}
            req_keys = list(req_params.keys())
            speaker = req_params.get("speakerid")
            model = req_params.get("model")
            audio_params = req_params.get("audio_params")
            text_val = req_params.get("text") or ""
            text_preview = text_val[:80]
            print(f"[v3] send payload op={operation} top_keys={top_keys}")
            print(f"[v3] send payload op={operation} namespace={namespace}")
            print(f"[v3] send payload op={operation} uid_present={uid_present}")
            print(f"[v3] send payload op={operation} req_keys={req_keys}")
            print(f"[v3] send payload op={operation} speakerid={speaker}")
            print(f"[v3] send payload op={operation} model={model}")
            print(f"[v3] send payload op={operation} audio_params={audio_params}")
            print(
                f"[v3] send payload op={operation} text_len={len(text_val)} text_preview={text_preview}"
            )
        except Exception:
            pass

        try:
            header_meta = _parse_outgoing_header(payload)
            print(
                f"[v3] frame header op={operation} "
                f"ver={header_meta['protocol_version']} header_size={header_meta['header_size']} "
                f"type={header_meta['message_type']} flags={header_meta['flags']} "
                f"ser={header_meta['serialization']} comp={header_meta['compression']} "
                f"payload_len={header_meta['payload_len']}"
            )
        except Exception:
            pass
        text_len = len(text or "")
        self._send_seq += 1
        stage_before = f"before_send_{operation}"
        stage_after = f"after_send_{operation}"
        self.logger.info(
            "tts ws send op=%s text_len=%s is_finish=%s voice_type=%s cluster=%s "
            "ws_connect_resource_id=%s model_resource_id=%s",
            operation,
            text_len,
            operation == "finish",
            bool(self.config.voice_type),
            bool(self.config.cluster),
            self.config.ws_connect_resource_id,
            self.config.model_resource_id,
        )
        self._print_send_meta(
            stage=stage_before,
            operation=operation,
            payload=payload,
            request_json=request_json if operation in ("submit", "start") else None,
        )
        try:
            await self.ws.send(payload)
        except Exception as e:
            self._log_close(self._last_send_stage, e)
            raise
        self._print_send_meta(
            stage=stage_after,
            operation=operation,
            payload=payload,
            request_json=None,
        )

        if operation == "start":
            self._start_payload_bytes = payload
        if operation == "finish":
            start_bytes = getattr(self, "_start_payload_bytes", None)
            if start_bytes is not None:
                same = start_bytes == payload
                print(
                    f"[v3] start_finish_same_bytes={same} start_len={len(start_bytes)} "
                    f"finish_len={len(payload)} start_first16={start_bytes[:16].hex()} "
                    f"finish_first16={payload[:16].hex()}"
                )
        if operation == "submit":
            print(
                f"[v3] submit_frame_len={len(payload)} first16={payload[:16].hex()}"
            )
        if operation == "start":
            self._sent_start = True
        elif operation == "submit":
            self._sent_submit = True
        elif operation == "finish":
            self._sent_finish = True

    async def send_text_chunk(self, text_chunk: str, is_final: bool = False):
        chunk = (text_chunk or "").strip()
        if chunk:
            await self._send_operation("submit", chunk)
            self.logger.info("tts ws send chunk len=%s", len(chunk))
        if is_final and not chunk:
            return

    async def iter_audio_chunks(self):
        if not self.ws or not self._connected:
            raise RuntimeError("TTS ws not connected")
        recv_count = 0
        recv_bytes = 0
        first_audio_logged = False
        while True:
            try:
                resp = await asyncio.wait_for(
                    self.ws.recv(), timeout=self.config.read_timeout_sec
                )
            except asyncio.TimeoutError:
                now = time.monotonic()
                idle_sec = (
                    round(now - self._last_frame_at, 2)
                    if self._last_frame_at
                    else None
                )
                if not self._recv_any_frame:
                    timeout_stage = "before_any_frame"
                elif self._last_non_audio_frame_type == "text":
                    timeout_stage = "after_text_frame"
                elif self._last_non_audio_frame_type:
                    timeout_stage = f"after_frame_{self._last_non_audio_frame_type}"
                else:
                    timeout_stage = "after_audio_or_unknown"
                self._last_timeout_stage = timeout_stage
                self.logger.warning(
                    "tts ws timeout waiting audio stage=%s auth_mode=%s "
                    "ws_connect_resource_id=%s model_resource_id=%s cluster=%s voice_type=%s "
                    "idle_sec=%s sent_finish=%s first_frame_type=%s last_non_audio_frame_type=%s",
                    timeout_stage,
                    self.config.auth_mode,
                    self.config.ws_connect_resource_id,
                    self.config.model_resource_id,
                    self.config.cluster,
                    self.config.voice_type,
                    idle_sec,
                    self._sent_finish,
                    self._first_frame_type,
                    self._last_non_audio_frame_type,
                )
                raise RuntimeError("TTS ws read timeout")
            except Exception as e:
                self._log_close(self._last_send_stage, e)
                raise
            if isinstance(resp, str):
                self._recv_any_frame = True
                self._last_frame_at = time.monotonic()
                if self._first_frame_type is None:
                    self._first_frame_type = "text"
                    self._first_frame_at = self._last_frame_at
                self._last_non_audio_frame_type = "text"
                self.logger.info("tts ws recv text: %s", resp[:200])
                continue
            if resp:
                self._recv_any_frame = True
                self._last_frame_at = time.monotonic()
                header_size = resp[0] & 0x0F
                message_type = resp[1] >> 4
                message_flags = resp[1] & 0x0F
                payload_len = len(resp) - (header_size * 4)
                if self._first_frame_type is None:
                    self._first_frame_type = str(message_type)
                    self._first_frame_at = self._last_frame_at
                    self._first_frame_flags = message_flags
                    self._first_frame_payload_size = payload_len
                self.logger.info(
                    "tts ws recv bytes len=%s type=%s flags=%s payload_len=%s",
                    len(resp),
                    message_type,
                    message_flags,
                    payload_len,
                )
            try:
                done, audio = _parse_response_bytes(resp)
            except Exception as e:
                self.logger.error("tts ws recv error: %s", e)
                raise
            if audio:
                recv_count += 1
                recv_bytes += len(audio)
                if not first_audio_logged:
                    first_audio_logged = True
                    self.logger.info("tts ws recv first audio bytes=%s", len(audio))
                else:
                    self.logger.info("tts ws recv audio bytes=%s", len(audio))
                yield audio
            else:
                if resp:
                    message_type = resp[1] >> 4
                    self._last_non_audio_frame_type = str(message_type)
            if done:
                self.logger.info("tts ws recv end")
                break
        self.logger.info("tts ws recv done chunks=%s bytes=%s", recv_count, recv_bytes)

    async def close(self):
        if self.ws:
            try:
                await self.ws.close()
            except Exception:
                pass
        self._connected = False

