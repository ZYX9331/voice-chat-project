import asyncio
import json
import unittest
from unittest.mock import AsyncMock, call

from app.features.tts.clients.v3_ws_client import (
    V3TTSWebSocketClient,
    _start_session_payload,
    _task_request_payload,
)
from app.features.tts.models import TtsV3Config
from app.features.tts.clients.v3_protocol import (
    EventType,
    MessageFlag,
    MessageType,
    V3Message,
)


class TtsV3ProtocolTests(unittest.TestCase):
    def test_builtin_voice_omits_cloned_voice_model(self):
        config = TtsV3Config(
            ws_url="wss://example.test",
            app_id="app-id",
            access_token="access-token",
            auth_mode="x_api",
            ws_connect_resource_id="seed-tts-2.0",
            model_resource_id="seed-tts-2.0-standard",
            voice_type="zh_female_kefunvsheng_uranus_bigtts",
            encoding="mp3",
            sample_rate=24000,
            speed_ratio=0.95,
            uid="test-user",
            cluster="volcano_tts",
            connect_timeout_sec=10,
            read_timeout_sec=30,
        )

        payload = json.loads(_start_session_payload(config).decode("utf-8"))

        self.assertEqual(payload["req_params"]["speaker"], config.voice_type)
        self.assertNotIn("model", payload["req_params"])
        self.assertEqual(payload["req_params"]["audio_params"]["speech_rate"], -5)

    def test_task_request_keeps_text_and_audio_context_in_req_params(self):
        config = TtsV3Config(
            ws_url="wss://example.test",
            app_id="app-id",
            access_token="access-token",
            auth_mode="api_key",
            ws_connect_resource_id="seed-tts-2.0",
            model_resource_id="",
            voice_type="zh_female_kefunvsheng_uranus_bigtts",
            encoding="mp3",
            sample_rate=24000,
            speed_ratio=1,
            uid="test-user",
            cluster="volcano_tts",
            connect_timeout_sec=10,
            read_timeout_sec=30,
        )

        payload = _task_request_payload(config, "测试文本")

        self.assertEqual(payload["event"], EventType.TASK_REQUEST)
        self.assertEqual(payload["namespace"], "BidirectionalTTS")
        self.assertEqual(payload["req_params"]["text"], "测试文本")
        self.assertEqual(payload["req_params"]["speaker"], config.voice_type)
        self.assertEqual(payload["req_params"]["audio_params"]["sample_rate"], 24000)

    def test_x_api_headers_include_required_usage_response(self):
        config = TtsV3Config(
            ws_url="wss://example.test",
            app_id="app-id",
            access_token="access-token",
            auth_mode="x_api",
            ws_connect_resource_id="seed-tts-2.0",
            model_resource_id="",
            voice_type="zh_female_kefunvsheng_uranus_bigtts",
            encoding="mp3",
            sample_rate=24000,
            speed_ratio=1,
            uid="test-user",
            cluster="volcano_tts",
            connect_timeout_sec=10,
            read_timeout_sec=30,
        )

        headers = V3TTSWebSocketClient(config)._headers()

        self.assertEqual(headers["X-Api-App-Key"], "app-id")
        self.assertEqual(headers["X-Api-Access-Key"], "access-token")
        self.assertEqual(headers["X-Control-Require-Usage-Tokens-Return"], "*")

    def test_start_session_frame_round_trip(self):
        payload = json.dumps({"namespace": "BidirectionalTTS"}).encode("utf-8")
        message = V3Message(
            message_type=MessageType.FULL_CLIENT_REQUEST,
            flag=MessageFlag.WITH_EVENT,
            event=EventType.START_SESSION,
            session_id="session-1",
            payload=payload,
        )

        parsed = V3Message.from_bytes(message.to_bytes())

        self.assertEqual(parsed.event, EventType.START_SESSION)
        self.assertEqual(parsed.session_id, "session-1")
        self.assertEqual(parsed.payload, payload)

    def test_audio_frame_round_trip(self):
        message = V3Message(
            message_type=MessageType.AUDIO_ONLY_SERVER,
            flag=MessageFlag.NEGATIVE_SEQUENCE,
            sequence=-1,
            payload=b"audio-bytes",
        )

        parsed = V3Message.from_bytes(message.to_bytes())

        self.assertEqual(parsed.sequence, -1)
        self.assertEqual(parsed.payload, b"audio-bytes")

    def test_final_text_finishes_session_after_sending_task_text(self):
        config = TtsV3Config(
            ws_url="wss://example.test",
            app_id="app-id",
            access_token="access-token",
            auth_mode="x_api",
            ws_connect_resource_id="seed-tts-2.0",
            model_resource_id="",
            voice_type="zh_female_kefunvsheng_uranus_bigtts",
            encoding="mp3",
            sample_rate=24000,
            speed_ratio=1,
            uid="test-user",
            cluster="volcano_tts",
            connect_timeout_sec=10,
            read_timeout_sec=30,
        )
        client = V3TTSWebSocketClient(config)
        client._session_started = True
        client._send_event = AsyncMock()

        asyncio.run(client.send_text_chunk("\u6d4b\u8bd5\u6587\u672c", is_final=True))

        self.assertEqual(
            client._send_event.await_args_list,
            [
                call(
                    EventType.TASK_REQUEST,
                    {
                        "event": EventType.TASK_REQUEST,
                        "namespace": "BidirectionalTTS",
                        "req_params": {
                            "text": "\u6d4b\u8bd5\u6587\u672c",
                            "speaker": config.voice_type,
                            "audio_params": {
                                "format": "mp3",
                                "speech_rate": 0,
                                "sample_rate": 24000,
                            },
                        },
                    },
                    include_session=True,
                ),
                call(EventType.FINISH_SESSION, {}, include_session=True),
            ],
        )

    def test_task_request_serializes_text_with_its_audio_context(self):
        config = TtsV3Config(
            ws_url="wss://example.test",
            app_id="app-id",
            access_token="access-token",
            auth_mode="api_key",
            ws_connect_resource_id="seed-tts-2.0",
            model_resource_id="",
            voice_type="zh_female_kefunvsheng_uranus_bigtts",
            encoding="mp3",
            sample_rate=24000,
            speed_ratio=1,
            uid="test-user",
            cluster="volcano_tts",
            connect_timeout_sec=10,
            read_timeout_sec=30,
        )
        client = V3TTSWebSocketClient(config)
        client._connected = True
        client._session_started = True
        client.ws = AsyncMock()

        asyncio.run(client.send_text_chunk("测试文本"))

        frame = client.ws.send.await_args.args[0]
        message = V3Message.from_bytes(frame)
        payload = json.loads(message.payload.decode("utf-8"))
        self.assertEqual(message.event, EventType.TASK_REQUEST)
        self.assertEqual(payload["req_params"]["text"], "测试文本")
        self.assertEqual(payload["req_params"]["speaker"], config.voice_type)

    def test_error_payload_is_not_in_the_exception_message(self):
        config = TtsV3Config(
            ws_url="wss://example.test",
            app_id="app-id",
            access_token="access-token",
            auth_mode="api_key",
            ws_connect_resource_id="seed-tts-2.0",
            model_resource_id="",
            voice_type="zh_female_kefunvsheng_uranus_bigtts",
            encoding="mp3",
            sample_rate=24000,
            speed_ratio=1,
            uid="test-user",
            cluster="volcano_tts",
            connect_timeout_sec=10,
            read_timeout_sec=30,
        )
        client = V3TTSWebSocketClient(config)
        client.ws = AsyncMock()
        client.ws.recv = AsyncMock(
            return_value=V3Message(
                message_type=MessageType.ERROR,
                error_code=123,
                payload=b"private business text",
            ).to_bytes()
        )

        with self.assertRaisesRegex(RuntimeError, r"error 123 \(payload_bytes=21\)") as error:
            asyncio.run(client._receive_message())

        self.assertNotIn("private business text", str(error.exception))

    def test_stream_can_receive_after_finish_session(self):
        config = TtsV3Config(
            ws_url="wss://example.test",
            app_id="app-id",
            access_token="access-token",
            auth_mode="x_api",
            ws_connect_resource_id="seed-tts-2.0",
            model_resource_id="",
            voice_type="zh_female_kefunvsheng_uranus_bigtts",
            encoding="mp3",
            sample_rate=24000,
            speed_ratio=1,
            uid="test-user",
            cluster="volcano_tts",
            connect_timeout_sec=10,
            read_timeout_sec=30,
        )
        client = V3TTSWebSocketClient(config)
        client._session_started = True
        client._receive_message = AsyncMock(
            side_effect=[
                V3Message(
                    message_type=MessageType.FULL_SERVER_RESPONSE,
                    flag=MessageFlag.WITH_EVENT,
                    event=EventType.TTS_RESPONSE,
                    payload=b"audio",
                ),
                V3Message(
                    message_type=MessageType.FULL_SERVER_RESPONSE,
                    flag=MessageFlag.WITH_EVENT,
                    event=EventType.SESSION_FINISHED,
                ),
            ]
        )

        async def collect():
            return [chunk async for chunk in client.iter_audio_chunks()]

        self.assertEqual(asyncio.run(collect()), [b"audio"])
