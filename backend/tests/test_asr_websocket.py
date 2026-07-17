import asyncio
import os
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

os.environ.setdefault("APP_ENV", "test")

from app.features.ad_test import routes as ad_test_routes


class AsrWebSocketTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(ad_test_routes.get_router(asyncio.Lock()))
        self.client = TestClient(app)

    def test_authenticates_with_first_json_frame_and_streams_pcm(self):
        received = []

        async def fake_sauc_stream(chunks, language):
            self.assertEqual(language, "zh-CN")
            async for chunk in chunks:
                received.append(chunk)
                yield {"text": "测试", "is_final": True}

        with (
            patch.object(
                ad_test_routes,
                "get_user_from_token",
                return_value={"id": "user-1"},
            ),
            patch.object(
                ad_test_routes,
                "sauc_stream_realtime",
                fake_sauc_stream,
            ),
        ):
            with self.client.websocket_connect(
                "/api/v1/ad-test/audio/stream-ws?stage=6"
            ) as websocket:
                websocket.send_json({"type": "start", "token": "valid-token"})
                websocket.send_bytes(b"\x00\x01")
                self.assertEqual(
                    websocket.receive_json(),
                    {"type": "transcript", "text": "测试", "isFinal": True},
                )
                websocket.send_json({"type": "done"})

        self.assertEqual(received, [b"\x00\x01"])

    def test_rejects_invalid_first_frame_without_accepting_query_token(self):
        with patch.object(ad_test_routes, "get_user_from_token") as get_user:
            with self.client.websocket_connect(
                "/api/v1/ad-test/audio/stream-ws?stage=6&token=leaked"
            ) as websocket:
                websocket.send_json({"type": "done"})
                self.assertEqual(
                    websocket.receive_json(),
                    {
                        "type": "error",
                        "message": "invalid WebSocket start message",
                    },
                )
                with self.assertRaises(Exception):
                    websocket.receive_json()

        get_user.assert_not_called()


if __name__ == "__main__":
    unittest.main()
