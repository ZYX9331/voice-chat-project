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
  const startToken = source.indexOf(
    "const startToken = ++recorderStartTokenRef.current;"
  );
  const recorderStart = source.indexOf("await currentRecorder.start();", startToken);
  const staleStartGuard = source.indexOf(
    "startToken !== recorderStartTokenRef.current ||",
    recorderStart
  );
  const activityGuard = source.indexOf(
    "!isActivityCurrent(activity)",
    staleStartGuard
  );
  const discard = source.indexOf("await currentRecorder.discard();", activityGuard);
  const reset = source.indexOf("currentRecorder.reset();", discard);
  const recordingState = source.indexOf(
    'recorderStatusRef.current = "recording";',
    reset
  );

  assert.ok(startToken >= 0);
  assert.ok(recorderStart > startToken);
  assert.ok(staleStartGuard > recorderStart);
  assert.ok(activityGuard > staleStartGuard);
  assert.ok(discard > activityGuard);
  assert.ok(reset > discard);
  assert.ok(recordingState > reset);

  const staleStartBranch = source.slice(staleStartGuard, recordingState);
  assert.match(staleStartBranch, /return;/);
  assert.doesNotMatch(staleStartBranch, /currentRecorder\.stop\(\)/);
});

test("protected prompt audio is ready before playback starts", () => {
  const protectedAudio = source.indexOf("if (audioId && protectedAudioPath)");
  const response = source.indexOf(
    "const response = await fetchForActivity",
    protectedAudio
  );
  const responseGuard = source.indexOf(
    "if (!isActivityCurrent(activity)) return false;",
    response
  );
  const blob = source.indexOf("const audioBlob = await response.blob();", responseGuard);
  const blobGuard = source.indexOf(
    "if (!isActivityCurrent(activity)) return false;",
    blob
  );
  const objectUrl = source.indexOf(
    "objectUrl = URL.createObjectURL(audioBlob);",
    blobGuard
  );
  const preheat = source.indexOf(
    "await preheatAudioUrls([objectUrl]);",
    objectUrl
  );
  const preheatGuard = source.indexOf(
    "if (!isActivityCurrent(activity)) return false;",
    preheat
  );
  const enqueue = source.indexOf("sourceUrls.push(objectUrl);", preheatGuard);

  assert.ok(protectedAudio >= 0);
  assert.ok(response > protectedAudio);
  assert.ok(responseGuard > response);
  assert.ok(blob > responseGuard);
  assert.ok(blobGuard > blob);
  assert.ok(objectUrl > blobGuard);
  assert.ok(preheat > objectUrl);
  assert.ok(preheatGuard > preheat);
  assert.ok(enqueue > preheatGuard);
});
