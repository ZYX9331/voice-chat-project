import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const hook = readFileSync(
  new URL("../src/features/ad-test/hooks/useSseDrivenMocaStage.ts", import.meta.url),
  "utf8"
);
const stage = readFileSync(
  new URL("../src/features/ad-test/components/moca/MocaAbstractionStage.tsx", import.meta.url),
  "utf8"
);

test("audio submission has a bounded request timeout", () => {
  assert.match(hook, /const AUDIO_SUBMIT_TIMEOUT_MS = 55_000;/);
  assert.match(hook, /const controller = new AbortController\(\);/);
  assert.match(hook, /window\.setTimeout\(\(\) => controller\.abort\(\), AUDIO_SUBMIT_TIMEOUT_MS\)/);
  assert.match(hook, /if \(!response\.ok\) \{/);
});

test("recovery queries the resume endpoint instead of resubmitting an empty answer", () => {
  assert.match(stage, /resumePath:\s*"\/api\/v1\/ad-test\/abstraction\/resume"/);
  assert.match(
    hook,
    /recovery && recoveryPath \? recoveryPath : optionsRef\.current\.submitPath/
  );
  assert.match(hook, /if \(payload\.retry\) \{/);
  assert.match(hook, /pendingSubmissionRef\.current = null;/);
});

test("a failed submission exposes an explicit recovery action", () => {
  assert.match(stage, /runtime\.submissionError \? \(/);
  assert.match(stage, /label="恢复当前题目"/);
  assert.match(stage, /runtime\.submissionError \|\| runtime\.recorder\.errorMessage/);
});
