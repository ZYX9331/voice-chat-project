import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const hookPath = new URL("../src/features/ad-test/hooks/useSseDrivenMocaStage.ts", import.meta.url);
const source = readFileSync(hookPath, "utf8");

test("resume start_recording keeps an active recorder and only synchronizes UI state", () => {
  const guard = source.indexOf('currentRecorder.status === "recording" ||');
  const reset = source.indexOf("currentRecorder.reset()", guard);
  const start = source.indexOf("await currentRecorder.start()", guard);
  const notify = source.indexOf("notifyRecordingState({", guard);
  const guardReturn = source.indexOf("return;", notify);

  assert.ok(guard >= 0);
  assert.ok(notify > guard);
  assert.ok(guardReturn > notify);
  assert.ok(reset > guardReturn);
  assert.ok(start > guardReturn);
});

test("prompt playback cancels an in-flight recorder start and discards only its interrupted blob", () => {
  assert.match(source, /const recorderStartTokenRef = useRef\(0\);/);
  assert.match(source, /const startToken = \+\+recorderStartTokenRef\.current;/);
  assert.match(source, /if \(startToken !== recorderStartTokenRef\.current\) \{\s*await currentRecorder\.stop\(\);/);
  assert.match(source, /discardNextBlobRef\.current = true;/);
  assert.match(source, /if \(skipPendingStartRecordingRef\.current\) \{\s*skipPendingStartRecordingRef\.current = false;\s*return;/);
});

test("protected prompt audio is ready before playback starts", () => {
  assert.match(
    source,
    /objectUrl = URL\.createObjectURL\(await response\.blob\(\)\);\s*await preheatAudioUrls\(\[objectUrl\]\);\s*sourceUrls\.push\(objectUrl\);/
  );
});
