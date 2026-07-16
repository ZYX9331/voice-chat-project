import asyncio
import copy
import os
import unittest
from unittest.mock import patch

from fastapi import HTTPException

os.environ.setdefault("APP_ENV", "test")

from app.features.ad_test import (
    abstraction_routes,
    fluency_routes,
    orientation_routes,
    recall_routes,
    routes as ad_test_routes,
    service as ad_test_service,
)
from app.features.auth import service as auth_service
from app.core.models import StartAdTestSessionRequest


class OperatorStartPrefillTests(unittest.TestCase):
    def setUp(self):
        self.store = {
            "patients": {},
            "sessions": {},
            "activeSessionByUserId": {},
            "sessionIdsByPatientId": {},
            "operatorStartPrefills": {},
        }
        self.saved = []
        self.patches = [
            patch.object(ad_test_service, "load_ad_test_store", lambda: self.store),
            patch.object(ad_test_service, "save_ad_test_store", self._save),
            patch.object(ad_test_service, "_mirror_patient_and_session", lambda *_: None),
        ]
        for item in self.patches:
            item.start()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()

    def _save(self, data):
        self.saved.append(copy.deepcopy(data))

    def test_prefills_are_isolated_by_operator_and_empty_values_use_defaults(self):
        ad_test_service.start_ad_test_session(
            "operator-a",
            "patient-a",
            metadata={
                "testEnvironment": "",
                "orientationLocationName": "门诊 A",
                "orientationLocationCity": "",
            },
        )
        ad_test_service.start_ad_test_session(
            "operator-b",
            "patient-b",
            metadata={
                "testEnvironment": "家中远程",
                "orientationLocationName": "门诊 B",
                "orientationLocationCity": "三亚",
            },
        )

        self.assertEqual(
            ad_test_service.get_operator_start_prefill("operator-a"),
            {
                "testEnvironment": "安静诊室",
                "orientationLocationName": "门诊 A",
                "orientationLocationCity": "海南三亚",
            },
        )
        self.assertEqual(
            ad_test_service.get_operator_start_prefill("operator-b"),
            {
                "testEnvironment": "家中远程",
                "orientationLocationName": "门诊 B",
                "orientationLocationCity": "三亚",
            },
        )

    def test_latest_patient_metadata_excludes_operator_prefill_fields(self):
        session = ad_test_service.start_ad_test_session(
            "operator-a",
            "patient-a",
            metadata={
                "patientName": "患者甲",
                "testEnvironment": "安静诊室",
                "orientationLocationName": "记忆门诊",
                "orientationLocationCity": "海南三亚",
            },
        )

        self.assertEqual(
            session["adTest"]["metadata"]["orientationLocationName"], "记忆门诊"
        )
        self.assertEqual(
            self.store["patients"]["patient-a"]["latestMetadata"],
            {"patientName": "患者甲"},
        )

    def test_historical_session_prefill_is_migrated_once_for_operator(self):
        self.store["sessions"] = {
            "older": {
                "operatorUserId": "operator-a",
                "createdAt": "2026-07-01T00:00:00+08:00",
                "adTest": {
                    "startedAt": "2026-07-01T00:00:00+08:00",
                    "metadata": {"orientationLocationName": "旧门诊"},
                },
            },
            "newer": {
                "operatorUserId": "operator-a",
                "createdAt": "2026-07-02T00:00:00+08:00",
                "adTest": {
                    "startedAt": "2026-07-02T00:00:00+08:00",
                    "metadata": {
                        "testEnvironment": "病房",
                        "orientationLocationName": "新门诊",
                        "orientationLocationCity": "海口",
                    },
                },
            },
        }

        self.assertEqual(
            ad_test_service.get_operator_start_prefill("operator-a"),
            {
                "testEnvironment": "病房",
                "orientationLocationName": "新门诊",
                "orientationLocationCity": "海口",
            },
        )
        self.assertIn("operator-a", self.store["operatorStartPrefills"])

    def test_self_assessment_first_use_prefill_uses_online_defaults(self):
        defaults = ad_test_service.get_start_prefill_defaults_for_role("user")

        self.assertEqual(
            ad_test_service.get_operator_start_prefill("u_self", defaults),
            {
                "testEnvironment": "线上自测",
                "orientationLocationName": "个人居所",
                "orientationLocationCity": "海南三亚",
            },
        )


class ScreeningRoleGateTests(unittest.TestCase):
    def test_sse_screening_routes_allow_self_assessment_user(self):
        patient = {"id": "patient-user", "role": "user"}
        for module in (
            fluency_routes,
            abstraction_routes,
            recall_routes,
            orientation_routes,
        ):
            with self.subTest(module=module.__name__):
                with patch.object(auth_service, "get_user_from_token", return_value=patient):
                    actual = asyncio.run(module._require_user("valid-token"))
                self.assertEqual(actual, patient)

    def test_self_assessment_start_ignores_forged_patient_id(self):
        user = {"id": "u_self", "role": " USER "}
        captured = {}
        router = ad_test_routes.get_router(asyncio.Lock())
        endpoint = next(
            route.endpoint
            for route in router.routes
            if route.path == "/api/v1/ad-test/session/start"
        )

        def start_session(operator_user_id, patient_id, metadata, prefill_defaults):
            captured.update(
                operator_user_id=operator_user_id,
                patient_id=patient_id,
                metadata=metadata,
                prefill_defaults=prefill_defaults,
            )
            return {"id": "session-self", "patientId": patient_id}

        with patch.object(
            ad_test_routes,
            "get_user_from_authorization",
            return_value=user,
        ):
            with patch.object(ad_test_routes, "start_ad_test_session", start_session):
                response = asyncio.run(
                    endpoint(
                        StartAdTestSessionRequest(
                            userId="another-account",
                            testBattery="moca-8.3-mandarin",
                        ),
                        "Bearer valid-token",
                    )
                )

        self.assertEqual(captured["operator_user_id"], "u_self")
        self.assertEqual(captured["patient_id"], "u_self")
        self.assertEqual(captured["metadata"]["testEnvironment"], "线上自测")
        self.assertEqual(captured["metadata"]["orientationLocationName"], "个人居所")
        self.assertEqual(captured["metadata"]["orientationLocationCity"], "海南三亚")
        self.assertEqual(response["patientId"], "u_self")

    def test_professional_start_uses_the_operator_entered_participant_id(self):
        router = ad_test_routes.get_router(asyncio.Lock())
        endpoint = next(
            route.endpoint
            for route in router.routes
            if route.path == "/api/v1/ad-test/session/start"
        )

        for role in ("clinician", "admin"):
            with self.subTest(role=role):
                captured = {}

                def start_session(operator_user_id, patient_id, metadata, prefill_defaults):
                    captured.update(
                        operator_user_id=operator_user_id,
                        patient_id=patient_id,
                        metadata=metadata,
                    )
                    return {"id": f"session-{role}", "patientId": patient_id}

                with patch.object(
                    ad_test_routes,
                    "get_user_from_authorization",
                    return_value={"id": f"{role}-account", "role": role},
                ):
                    with patch.object(ad_test_routes, "start_ad_test_session", start_session):
                        response = asyncio.run(
                            endpoint(
                                StartAdTestSessionRequest(userId="participant-entered"),
                                "Bearer valid-token",
                            )
                        )

                self.assertEqual(captured["operator_user_id"], f"{role}-account")
                self.assertEqual(captured["patient_id"], "participant-entered")
                self.assertEqual(response["patientId"], "participant-entered")

    def test_professional_start_requires_a_participant_id(self):
        router = ad_test_routes.get_router(asyncio.Lock())
        endpoint = next(
            route.endpoint
            for route in router.routes
            if route.path == "/api/v1/ad-test/session/start"
        )

        for role in ("clinician", "admin"):
            with self.subTest(role=role):
                with patch.object(
                    ad_test_routes,
                    "get_user_from_authorization",
                    return_value={"id": f"{role}-account", "role": role},
                ):
                    with self.assertRaises(HTTPException) as error:
                        asyncio.run(
                            endpoint(
                                StartAdTestSessionRequest(userId="   "),
                                "Bearer valid-token",
                            )
                        )

                self.assertEqual(error.exception.status_code, 400)

    def test_self_assessment_user_cannot_read_another_patient_or_admin_list(self):
        user = {"id": "u_self", "role": "user"}
        router = ad_test_routes.get_router(asyncio.Lock())
        patient_endpoint = next(
            route.endpoint
            for route in router.routes
            if route.path == "/api/v1/ad-test/patient/{patient_id}"
        )
        admin_endpoint = next(
            route.endpoint
            for route in router.routes
            if route.path == "/admin/ad-test/patients"
        )

        with patch.object(
            ad_test_routes,
            "get_user_from_authorization",
            return_value=user,
        ):
            with self.assertRaises(HTTPException) as patient_error:
                asyncio.run(patient_endpoint("u_another", "Bearer valid-token"))
            with self.assertRaises(HTTPException) as admin_error:
                asyncio.run(admin_endpoint(None, "Bearer valid-token"))

        self.assertEqual(patient_error.exception.status_code, 403)
        self.assertEqual(admin_error.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
