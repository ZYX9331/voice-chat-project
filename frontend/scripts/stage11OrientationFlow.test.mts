import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const componentPath = new URL(
  "../src/features/ad-test/components/moca/MocaOrientationStage.tsx",
  import.meta.url
);
const source = readFileSync(componentPath, "utf8");

test("Stage 11 records until the participant explicitly finishes and resumes through a short SSE ticket", () => {
  assert.match(source, /streamTicketPath:\s*"\/api\/v1\/ad-test\/orientation\/stream-ticket"/);
  assert.match(source, /resumePath:\s*"\/api\/v1\/ad-test\/orientation\/resume"/);
  assert.match(source, /resumeBeforeInit:\s*false/);
  assert.match(source, /useAuthorizationHeader:\s*true/);
  assert.match(source, /recorderOptions:\s*\{\s*autoStopOnSilence:\s*false\s*\}/);
  assert.match(source, /shouldRecordUntilManualStop:\s*\(\)\s*=>\s*true/);
  assert.match(source, /initialAudioFiles:\s*\["11-orientation-date\.mp3"\]/);
  assert.doesNotMatch(source, /defaultTimeoutSeconds:\s*15/);
});

test("Stage 11 participant view does not render scoring or expected-answer fields", () => {
  assert.doesNotMatch(source, /ScoreCard/);
  assert.doesNotMatch(source, /finalReport/);
  assert.doesNotMatch(source, /定向得分/);
  assert.doesNotMatch(source, /MoCA 总分/);
});
