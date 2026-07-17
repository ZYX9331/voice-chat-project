import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const hookPath = new URL(
  "../src/features/ad-test/hooks/useRealtimeAsrTask.ts",
  import.meta.url
);
const hookSource = readFileSync(hookPath, "utf8");

test("stage 8 intro resets its startup guard during StrictMode cleanup", () => {
  const cleanupStart = hookSource.lastIndexOf("return () => {", hookSource.indexOf("React StrictMode"));
  const cleanupEnd = hookSource.indexOf("  }, [", cleanupStart);
  const cleanup = hookSource.slice(cleanupStart, cleanupEnd);

  assert.ok(cleanupStart >= 0);
  assert.ok(cleanupEnd > cleanupStart);
  assert.match(cleanup, /introStartedRef\.current = false;/);
  assert.match(cleanup, /cancelFlow\(\);/);
});

test("stage 8 commits stable interim ASR deltas and drains them before submission", () => {
  assert.match(hookSource, /const STABLE_TRANSCRIPT_DELAY_MS = 700;/);
  assert.match(hookSource, /scheduleStableTranscript\(trimmed, isFinal\);/);
  assert.match(hookSource, /if \(!response\.ok\) \{\s*throw new Error\(`Stage 8 segment failed:/);
  const submitEarly = hookSource.indexOf("const submitEarly = useCallback");
  const initialGuard = hookSource.indexOf(
    "if (!isRunActive(runToken)) return;",
    submitEarly
  );
  const submittingState = hookSource.indexOf('setPhase("submitting");', initialGuard);
  const flushStable = hookSource.indexOf(
    "await flushStableTranscriptQueue();",
    submittingState
  );
  const afterStableGuard = hookSource.indexOf(
    "if (!isRunActive(runToken)) return;",
    flushStable
  );
  const stopRecorders = hookSource.indexOf(
    "await stopDualRecorders(stopReason);",
    afterStableGuard
  );
  const afterStopGuard = hookSource.indexOf(
    "if (!isRunActive(runToken)) return;",
    stopRecorders
  );
  const flushSegments = hookSource.indexOf(
    "await flushSegments(runToken);",
    afterStopGuard
  );
  const afterFlushGuard = hookSource.indexOf(
    "if (!isRunActive(runToken)) return;",
    flushSegments
  );
  const finishRecording = hookSource.indexOf(
    "await finishRecording();",
    afterFlushGuard
  );

  assert.ok(submitEarly >= 0);
  assert.ok(initialGuard > submitEarly);
  assert.ok(submittingState > initialGuard);
  assert.ok(flushStable > submittingState);
  assert.ok(afterStableGuard > flushStable);
  assert.ok(stopRecorders > afterStableGuard);
  assert.ok(afterStopGuard > stopRecorders);
  assert.ok(flushSegments > afterStopGuard);
  assert.ok(afterFlushGuard > flushSegments);
  assert.ok(finishRecording > afterFlushGuard);
});
