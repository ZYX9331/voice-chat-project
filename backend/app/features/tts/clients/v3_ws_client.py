import asyncio
import logging
import uuid

from app.features.tts.clients.v3_protocol import (
    EventType,
    MessageFlag,
    MessageType,
    V3Message,
    encode_json,
)
from app.features.tts.models import TtsV3Config


_FAILURE_EVENTS = {
    EventType.CONNECTION_FAILED,
    EventType.SESSION_FAILED,
    EventType.SESSION_CANCELED,
}


def _is_cloned_voice(voice_type: str) -> bool:
    return voice_type.startswith("S_")


def _speech_rate(speed_ratio: float | None) -> int:
    if speed_ratio is None:
        return 0
    return max(-50, min(100, round((speed_ratio - 1) * 100)))


def _audio_params(config: TtsV3Config) -> dict[str, int | str]:
    audio_params: dict[str, int | str] = {
        "format": config.encoding,
        "speech_rate": _speech_rate(config.speed_ratio),
    }
    if config.sample_rate:
        audio_params["sample_rate"] = config.sample_rate
    return audio_params


def _start_session_payload(config: TtsV3Config) -> bytes:
    audio_params = _audio_params(config)

    req_params = {"speaker": config.voice_type, "audio_params": audio_params}
    if _is_cloned_voice(config.voice_type) and config.model_resource_id:
        req_params["model"] = config.model_resource_id

    return encode_json(
        {
            "user": {"uid": config.uid},
            "namespace": "BidirectionalTTS",
            "req_params": req_params,
        }
    )


def _task_request_payload(config: TtsV3Config, text: str) -> dict:
    return {
        "event": EventType.TASK_REQUEST,
        "namespace": "BidirectionalTTS",
        "req_params": {
            "text": text,
            "speaker": config.voice_type,
            "audio_params": _audio_params(config),
        },
    }


class V3TTSWebSocketClient:
    def __init__(self, config: TtsV3Config, logger: logging.Logger | None = None):
        self.config = config
        self.logger = logger or logging.getLogger("tts.v3")
        self.ws = None
        self.connection_id = str(uuid.uuid4())
        self.session_id = str(uuid.uuid4())
        self._connected = False
        self._session_started = False
        self._session_finished = False
        self._input_finished = False

    def _headers(self) -> dict[str, str]:
        headers = {
            "X-Api-Resource-Id": self.config.ws_connect_resource_id,
            "X-Api-Connect-Id": self.connection_id,
            "X-Control-Require-Usage-Tokens-Return": "*",
        }
        if self.config.auth_mode == "api_key":
            headers["X-Api-Key"] = self.config.access_token
        elif self.config.auth_mode == "x_api":
            headers["X-Api-App-Key"] = self.config.app_id
            headers["X-Api-Access-Key"] = self.config.access_token
        else:
            raise RuntimeError(f"unsupported V3 TTS auth mode: {self.config.auth_mode}")
        return headers

    async def connect(self):
        try:
            import websockets
        except Exception as error:
            raise RuntimeError(f"missing dependency: websockets ({error})") from error

        self.logger.info(
            "tts v3 connect auth_mode=%s resource_id=%s voice_type=%s",
            self.config.auth_mode,
            self.config.ws_connect_resource_id,
            self.config.voice_type,
        )
        try:
            self.ws = await websockets.connect(
                self.config.ws_url,
                additional_headers=self._headers(),
                open_timeout=self.config.connect_timeout_sec,
                ping_interval=None,
                max_size=None,
            )
            self._connected = True
            await self._send_event(EventType.START_CONNECTION, {})
            await self._expect_event(EventType.CONNECTION_STARTED)
            await self._send_event(
                EventType.START_SESSION,
                _start_session_payload(self.config),
                include_session=True,
            )
            await self._expect_event(EventType.SESSION_STARTED)
            self._session_started = True
        except Exception:
            await self.close()
            raise

    async def _send_event(
        self,
        event: EventType,
        payload: dict | bytes,
        *,
        include_session: bool = False,
    ) -> None:
        if not self.ws or not self._connected:
            raise RuntimeError("TTS V3 connection is not open")
        payload_bytes = payload if isinstance(payload, bytes) else encode_json(payload)
        message = V3Message(
            message_type=MessageType.FULL_CLIENT_REQUEST,
            flag=MessageFlag.WITH_EVENT,
            event=event,
            session_id=self.session_id if include_session else "",
            payload=payload_bytes,
        )
        await self.ws.send(message.to_bytes())
        self.logger.info("tts v3 sent event=%s payload_bytes=%s", event.name, len(payload_bytes))

    async def _receive_message(self) -> V3Message:
        if not self.ws:
            raise RuntimeError("TTS V3 connection is not open")
        response = await asyncio.wait_for(self.ws.recv(), timeout=self.config.read_timeout_sec)
        if isinstance(response, str):
            raise RuntimeError("TTS V3 returned an unexpected text frame")
        message = V3Message.from_bytes(response)
        if message.message_type == MessageType.ERROR:
            raise RuntimeError(
                f"TTS V3 error {message.error_code} "
                f"(payload_bytes={len(message.payload)})"
            )
        if message.event in _FAILURE_EVENTS:
            raise RuntimeError(
                f"TTS V3 {message.event.name} "
                f"(payload_bytes={len(message.payload)})"
            )
        self.logger.info(
            "tts v3 received type=%s event=%s sequence=%s payload_bytes=%s",
            message.message_type.name,
            getattr(message.event, "name", message.event),
            message.sequence,
            len(message.payload),
        )
        return message

    async def _expect_event(self, expected: EventType) -> V3Message:
        while True:
            message = await self._receive_message()
            if message.event == expected:
                return message
            self.logger.debug("tts v3 ignored event while waiting: %s", message.event)

    async def send_text_chunk(self, text_chunk: str, is_final: bool = False):
        if not self._session_started:
            raise RuntimeError("TTS V3 session is not started")
        text = (text_chunk or "").strip()
        if text:
            await self._send_event(
                EventType.TASK_REQUEST,
                _task_request_payload(self.config, text),
                include_session=True,
            )
        if is_final:
            self._input_finished = True
            await self._finish_session()

    async def _finish_session(self):
        if self._session_finished:
            return
        await self._send_event(EventType.FINISH_SESSION, {}, include_session=True)
        self._session_finished = True

    async def iter_audio_chunks(self):
        if not self._session_started:
            raise RuntimeError("TTS V3 session is not started")
        while True:
            message = await self._receive_message()
            if message.message_type == MessageType.AUDIO_ONLY_SERVER and message.payload:
                yield message.payload
                continue
            if message.event == EventType.TTS_RESPONSE and message.payload:
                yield message.payload
                continue
            if message.event == EventType.SESSION_FINISHED:
                return
            if message.event == EventType.CONNECTION_FINISHED:
                raise RuntimeError("TTS V3 connection closed before the session finished")

    async def close(self):
        if not self.ws:
            return
        try:
            if self._connected:
                await self._send_event(EventType.FINISH_CONNECTION, {})
            await self.ws.close()
        except Exception:
            pass
        finally:
            self._connected = False
            self._session_started = False
