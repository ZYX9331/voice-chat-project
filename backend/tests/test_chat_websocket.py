import asyncio
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

os.environ.setdefault("APP_ENV", "test")

from app.features.chat import routes as chat_routes
from app.features.chat import streaming as chat_streaming


class ChatWebSocketTests(unittest.TestCase):
    def test_text_chat_streams_over_authenticated_websocket(self):
        app = FastAPI()
        app.include_router(chat_routes.get_router(asyncio.Lock()))

        async def fake_build_messages(**_kwargs):
            return [{"role": "user", "content": "hello"}]

        async def fake_ark_stream(_messages):
            yield "你"
            yield "好"

        with (
            patch.object(
                chat_routes,
                "get_user_from_token",
                return_value={"id": "u_test", "role": "user"},
            ),
            patch.object(chat_routes, "make_session_id", return_value="s_test"),
            patch.object(chat_routes, "get_session_detail_service", return_value=None),
            patch.object(
                chat_routes,
                "append_chat_turn_service",
                return_value={"id": "s_test", "title": "Test"},
            ),
            patch.object(chat_routes, "resolve_system_prompt", return_value=("companion", "prompt")),
            patch.object(chat_routes, "build_chat_messages_service", fake_build_messages),
            patch.object(chat_routes, "has_tts_sse_env", return_value=False),
            patch.object(chat_streaming, "iter_ark_stream", fake_ark_stream),
            patch.object(chat_streaming, "extract_streamed_patient_text", side_effect=lambda text: text),
            patch.object(
                chat_streaming,
                "parse_structured_reply",
                return_value=SimpleNamespace(patient_text="你好"),
            ),
            patch.object(chat_streaming, "build_structured_reply_meta", return_value={}),
        ):
            with TestClient(app).websocket_connect(
                "/chat/text/stream-tts-ws"
            ) as websocket:
                websocket.send_json(
                    {
                        "type": "start",
                        "token": "valid-token",
                        "payload": {
                            "text": "hello",
                            "promptMode": "companion",
                            "ttsEnabled": False,
                        },
                    }
                )
                events = [websocket.receive_json() for _ in range(5)]

        self.assertEqual(
            [event["type"] for event in events],
            ["start", "delta", "delta", "audio_done", "done"],
        )
        self.assertEqual(
            "".join(event.get("content", "") for event in events),
            "你好",
        )


if __name__ == "__main__":
    unittest.main()
