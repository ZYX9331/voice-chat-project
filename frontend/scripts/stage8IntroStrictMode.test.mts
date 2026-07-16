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
  assert.match(
    hookSource,
    /await flushStableTranscriptQueue\(\);\s*await stopDualRecorders\(stopReason\);\s*await flushSegments\(\);\s*await finishRecording\(\);/
  );
});
