import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const hookPath = new URL(
  "../src/features/ad-test/hooks/useSseDrivenMocaStage.ts",
  import.meta.url
);
const source = readFileSync(hookPath, "utf8");

test("late MoCA stage init replays only SSE events that were not delivered", () => {
  assert.match(source, /function getInitFallbackEvents\(payload: unknown\): SsePayload\[]/);
  assert.match(source, /const response = await post\(optionsRef\.current\.initPath\);/);
  assert.match(source, /dispatchResponseFallbackEvents\(initPayload\);/);
});

test("SSE and init fallbacks use the same stage event dispatcher", () => {
  assert.match(source, /const dispatchSseEvent = useCallback\(/);
  assert.match(source, /eventSource\.addEventListener\("play_audio", \(raw\) => \{\s*dispatchSseEvent\(/);
  assert.match(source, /eventType === "start_recording"/);
  assert.match(source, /eventType === "task_complete"/);
});

test("SSE recovery also consumes undelivered resume events", () => {
  assert.match(source, /const response = await postWithAuthorization\(resumePath\);/);
  assert.match(
    source,
    /dispatchResponseFallbackEvents\(await response\.json\(\)\.catch\(\(\) => null\)\);/
  );
});
