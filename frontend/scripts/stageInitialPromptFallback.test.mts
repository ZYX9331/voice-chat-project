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
  const dispatcher = source.indexOf("const dispatchSseEvent = useCallback");
  const startRecording = source.indexOf(
    'eventType === "start_recording"',
    dispatcher
  );
  const taskComplete = source.indexOf('eventType === "task_complete"', startRecording);
  const guardedListener = source.indexOf("const dispatchIfCurrent = (raw: Event)");
  const activityGuard = source.indexOf(
    "if (!isActivityCurrent(activity)) return;",
    guardedListener
  );
  const dispatch = source.indexOf(
    "dispatchSseEvent(parseSsePayload",
    activityGuard
  );
  const playAudioListener = source.indexOf(
    'eventSource.addEventListener("play_audio", dispatchIfCurrent);',
    dispatch
  );

  assert.ok(dispatcher >= 0);
  assert.ok(startRecording > dispatcher);
  assert.ok(taskComplete > startRecording);
  assert.ok(guardedListener > taskComplete);
  assert.ok(activityGuard > guardedListener);
  assert.ok(dispatch > activityGuard);
  assert.ok(playAudioListener > dispatch);
});

test("SSE recovery also consumes undelivered resume events", () => {
  const resumeRequest = source.indexOf(
    "const response = await postWithAuthorization(resumePath);"
  );
  const responseGuard = source.indexOf(
    "if (!isActivityCurrent(activity)) return;",
    resumeRequest
  );
  const payload = source.indexOf(
    "const payload = await response.json().catch(() => null);",
    responseGuard
  );
  const payloadGuard = source.indexOf(
    "if (!isActivityCurrent(activity)) return;",
    payload
  );
  const dispatch = source.indexOf(
    "dispatchResponseFallbackEvents(payload);",
    payloadGuard
  );

  assert.ok(resumeRequest >= 0);
  assert.ok(responseGuard > resumeRequest);
  assert.ok(payload > responseGuard);
  assert.ok(payloadGuard > payload);
  assert.ok(dispatch > payloadGuard);
});
