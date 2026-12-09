"""Signed system-control receipts using only disposable SQLite and loopback Turso."""

import unittest

from test_assistant_volume import AssistantVolumeFixture

from app.services.conversation_history import action_record


class SystemControlTests(AssistantVolumeFixture):
    def setUp(self):
        super().setUp()
        self.prepare()

    def prepare(self):
        super().prepare()
        self.volume_token = self.simulation
        response = self.api("POST", "/system/sessions", token=self.management, json={})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["scope"], "assistant:system")
        self.simulation = response.json()["access_token"]

    def test_control_scope_claim_and_outcome_match_the_exact_target(self):
        for target, valid, invalid, key in (
            (
                "flashlight_on",
                "verified",
                "handoff_requested",
                "11111111-1111-4111-8111-111111111111",
            ),
            (
                "wifi_settings",
                "handoff_requested",
                "verified",
                "22222222-2222-4222-8222-222222222222",
            ),
            (
                "media_next",
                "handoff_requested",
                "verified",
                "33333333-3333-4333-8333-333333333333",
            ),
        ):
            action = {"capability_id": "system.control", "target": target}
            operation = {
                "protocol_version": 2,
                "plan_id": key,
                "plan_revision": 1,
                "step_id": 0,
                "action": action,
            }
            self.assertEqual(
                self.api(
                    "POST",
                    "/system/operations",
                    token=self.volume_token,
                    json=operation,
                ).status_code,
                401,
            )
            self.assertEqual(
                self.api(
                    "POST",
                    "/system/operations",
                    json={**operation, "action": {**action, "target": "wifi_off"}},
                ).status_code,
                422,
            )
            task = self.api("POST", "/system/operations", json=operation)
            self.assertEqual(task.status_code, 200, task.text)
            path = "/system/tasks/" + task.json()["task_id"]
            challenge = self.api(
                "POST", path + "/authorization-challenge", json={"expected_revision": 1}
            )
            self.assertEqual(challenge.status_code, 200, challenge.text)
            permit = self.api(
                "POST",
                path + "/authorize",
                json={"expected_revision": 1, **self.proof(challenge.json())},
            )
            self.assertEqual(permit.status_code, 200, permit.text)
            claim_body = self.claim_body(permit.json())
            claim = self.api("POST", path + "/claim", json=claim_body)
            self.assertEqual(claim.status_code, 200, claim.text)
            self.assertEqual(claim.json()["execution"], "android_system_control")
            self.assertEqual(
                self.api("POST", path + "/claim", json=claim_body).status_code, 409
            )
            result = {
                "expected_revision": 3,
                "claim_id": claim.json()["claim_id"],
                "outcome": valid,
            }
            self.assertEqual(
                self.api(
                    "POST",
                    path + "/receipt-challenge",
                    json={**result, "outcome": invalid},
                ).status_code,
                409,
            )
            receipt = self.api("POST", path + "/receipt-challenge", json=result)
            self.assertEqual(receipt.status_code, 200, receipt.text)
            saved = self.api(
                "POST", path + "/receipt", json={**result, **self.proof(receipt.json())}
            )
            self.assertEqual(saved.status_code, 200, saved.text)
            evidence = action_record(
                self.alice.id, self.device, key, "system.control", invalid
            )
            self.assertEqual(evidence["outcome"], valid)
            self.assertEqual(evidence["evidence"], "device_receipt")


class TursoSystemControlTests(SystemControlTests):
    setUp = AssistantVolumeFixture.setUp_turso


if __name__ == "__main__":
    unittest.main()
