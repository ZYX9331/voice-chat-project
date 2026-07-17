import asyncio
import os
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

os.environ.setdefault("APP_ENV", "test")

from app.features.ad_test import routes as ad_test_routes


class AdTestResultTransportTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(ad_test_routes.get_router(asyncio.Lock()))
        self.client = TestClient(app)

    def test_http_result_response_is_minimal(self):
        with (
            patch.object(
                ad_test_routes,
                "get_user_from_authorization",
                return_value={"id": "operator-1", "role": "clinician"},
            ),
            patch.object(
                ad_test_routes,
                "record_ad_test_stage_result",
                return_value={"id": "session-1", "messages": ["not returned"]},
            ),
        ):
            response = self.client.post(
                "/api/v1/ad-test/result",
                headers={"Authorization": "Bearer valid-token"},
                json={
                    "stage": 1,
                    "track": "trackA",
                    "result": {"responseKind": "drawing"},
                },
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {"ok": True, "sessionId": "session-1", "stage": 1},
        )

    def test_persistent_websocket_authenticates_and_confirms_each_save(self):
        with (
            patch.object(
                ad_test_routes,
                "get_user_from_token",
                return_value={"id": "operator-1", "role": "clinician"},
            ),
            patch.object(
                ad_test_routes,
                "record_ad_test_stage_result",
                return_value={"id": "session-1"},
            ) as record_result,
        ):
            with self.client.websocket_connect(
                "/api/v1/ad-test/result/ws"
            ) as websocket:
                websocket.send_json({"type": "start", "token": "valid-token"})
                self.assertEqual(websocket.receive_json(), {"type": "ready"})

                websocket.send_json({"type": "ping"})
                self.assertEqual(websocket.receive_json(), {"type": "pong"})

                websocket.send_json(
                    {
                        "type": "save",
                        "requestId": "request-1",
                        "payload": {
                            "stage": 2,
                            "track": "trackA",
                            "result": {"responseKind": "drawing"},
                        },
                    }
                )
                self.assertEqual(
                    websocket.receive_json(),
                    {
                        "type": "saved",
                        "requestId": "request-1",
                        "sessionId": "session-1",
                        "stage": 2,
                    },
                )

        record_result.assert_called_once_with(
            "operator-1",
            2,
            "trackA",
            {"responseKind": "drawing"},
            session_id=None,
        )

    def test_websocket_rejects_query_token_without_first_frame_auth(self):
        with patch.object(ad_test_routes, "get_user_from_token") as get_user:
            with self.client.websocket_connect(
                "/api/v1/ad-test/result/ws?token=leaked"
            ) as websocket:
                websocket.send_json({"type": "ping"})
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
