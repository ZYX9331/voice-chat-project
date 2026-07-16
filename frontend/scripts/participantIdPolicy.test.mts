import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getSystemAssignedParticipantId,
  isSelfAssessmentRole,
} from "../src/features/ad-test/utils/participantIdPolicy.ts";

test("only ordinary accounts receive a system-assigned participant ID", () => {
  assert.equal(getSystemAssignedParticipantId("user", " account-001 "), "account-001");
  assert.equal(getSystemAssignedParticipantId(" USER ", "account-001"), "account-001");
  assert.equal(getSystemAssignedParticipantId("clinician", "10001"), "");
  assert.equal(getSystemAssignedParticipantId("admin", "10001"), "");
});

test("self-assessment role detection matches backend role normalization", () => {
  assert.equal(isSelfAssessmentRole(" USER "), true);
  assert.equal(isSelfAssessmentRole("clinician"), false);
});

test("the intake form never restores or persists a manually entered participant ID", () => {
  const pagePath = new URL("../src/features/ad-test/pages/AdTestPage.tsx", import.meta.url);
  const pageSource = readFileSync(pagePath, "utf8");

  assert.match(pageSource, /setPatientId\(selfAssessmentPatientId\)/);
  assert.match(pageSource, /readOnly=\{isSelfAssessmentUser\}/);
  assert.doesNotMatch(pageSource, /draft\.patientId/);
  assert.doesNotMatch(pageSource, /patientId,\s*\n\s*metadata: omitOperatorStartPrefill/);
});
