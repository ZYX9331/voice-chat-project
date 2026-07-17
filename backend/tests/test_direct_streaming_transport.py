import os
import unittest

from fastapi.testclient import TestClient

os.environ.setdefault("APP_ENV", "test")

from app.features.ad_test import abstraction_routes, fluency_routes
from app.main import app


class DirectStreamingTransportTests(unittest.TestCase):
    def setUp(self):
        abstraction_routes._sse_tickets.clear()
        fluency_routes._sse_tickets.clear()

    def test_pages_origins_are_allowed_to_call_direct_streaming_routes(self):
        client = TestClient(app)

        for origin in (
            "https://voxsense.pages.dev",
            "https://preview-build.voxsense.pages.dev",
        ):
            response = client.options(
                "/chat/audio/stream",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "authorization,content-type",
                },
            )

            self.assertEqual(response.status_code, 200)
            self.assertEqual(
                response.headers.get("access-control-allow-origin"),
                origin,
            )

    def test_stage8_and_stage9_stream_tickets_expire(self):
        for routes in (fluency_routes, abstraction_routes):
            ticket, expires_in = routes.issue_sse_ticket("contract-user")
            self.assertEqual(expires_in, 300)
            self.assertEqual(routes.resolve_sse_ticket(ticket), "contract-user")

            routes._sse_tickets[ticket] = ("contract-user", 0)
            self.assertIsNone(routes.resolve_sse_ticket(ticket))


if __name__ == "__main__":
    unittest.main()
