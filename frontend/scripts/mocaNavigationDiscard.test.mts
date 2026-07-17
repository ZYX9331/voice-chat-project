import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createMocaNavigationDiscardRegistry,
  createMocaNavigationResourceScope,
} from "../src/shared/audio/mocaNavigationDiscard.ts";
import { createRecorderObserverLifecycle } from "../src/shared/audio/recorderObserverLifecycle.ts";
import { createMocaAudioRunScope } from "../src/features/chat/hooks/mocaAudioRunScope.ts";

function deferred() {
  let resolve: (() => void) | null = null;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve: () => resolve?.() };
}

test("discard registry awaits all resources and surfaces cleanup failure", async () => {
  const registry = createMocaNavigationDiscardRegistry();
  const audio = deferred();
  const recorder = deferred();
  const order: string[] = [];

  registry.register(async () => {
    order.push("audio-start");
    await audio.promise;
    order.push("audio-end");
  });
  registry.register(async () => {
    order.push("recorder-start");
    await recorder.promise;
    order.push("recorder-end");
    throw new Error("recorder cleanup failed");
  });

  const result = registry.discard();
  void result.catch(() => {});
  await Promise.resolve();
  assert.deepEqual(order, ["audio-start", "recorder-start"]);

  audio.resolve();
  await Promise.resolve();
  assert.deepEqual(order, ["audio-start", "recorder-start", "audio-end"]);
  recorder.resolve();
  await assert.rejects(result, AggregateError);
  assert.deepEqual(order, [
    "audio-start",
    "recorder-start",
    "audio-end",
    "recorder-end",
  ]);
});

test("resource scope invalidates first, aborts requests, clears timers, and rejects late blobs", async () => {
  const scope = createMocaNavigationResourceScope();
  const activity = scope.captureActivity();
  const requestControllers = [
    scope.createAbortController(),
    scope.createAbortController(),
    scope.createAbortController(),
    scope.createAbortController(),
  ];
  const cleared: string[] = [];
  scope.trackTimer("countdown", () => cleared.push("countdown"));
  scope.trackTimer("retry", () => cleared.push("retry"));
  scope.trackTimer("delayed-prompt", () => cleared.push("delayed-prompt"));
  scope.trackTimer("reconnect", () => cleared.push("reconnect"));

  let recordingCompleteCalls = 0;
  const recorderStop = deferred();
  const discard = (async () => {
    scope.invalidate();
    assert.equal(scope.isActivityCurrent(activity), false);
    await recorderStop.promise;
    if (scope.isActivityCurrent(activity)) recordingCompleteCalls += 1;
  })();

  assert.equal(requestControllers.every(({ signal }) => signal.aborted), true);
  assert.deepEqual(cleared, [
    "countdown",
    "retry",
    "delayed-prompt",
    "reconnect",
  ]);
  recorderStop.resolve();
  await discard;
  assert.equal(recordingCompleteCalls, 0);
});

test("late SSE, request, submit, stop, and upload continuations cannot advance after discard", async () => {
  const scope = createMocaNavigationResourceScope();
  const activity = scope.captureActivity();
  const request = scope.createAbortController();
  let sseOpen = true;
  let submitCalls = 0;
  let stopCalls = 0;
  let uploadCalls = 0;
  let stateMutations = 0;

  const lateContinuation = () => {
    if (!scope.isActivityCurrent(activity)) return;
    stateMutations += 1;
    submitCalls += 1;
    stopCalls += 1;
    uploadCalls += 1;
  };

  scope.invalidate();
  sseOpen = false;
  lateContinuation();

  assert.equal(request.signal.aborted, true);
  assert.equal(sseOpen, false);
  assert.equal(stateMutations, 0);
  assert.equal(submitCalls, 0);
  assert.equal(stopCalls, 0);
  assert.equal(uploadCalls, 0);
});

test("DEV-only hook registrations use the dedicated discard path", () => {
  const root = new URL("../src/", import.meta.url);
  const sources = [
    "features/ad-test/components/VoiceRecordButton.tsx",
    "features/ad-test/components/moca/MocaMultiStepStage.tsx",
  ].map((path) => readFileSync(new URL(path, root), "utf8"));

  for (const source of sources) {
    assert.match(source, /import\.meta\.env\.DEV/);
    assert.match(source, /registerMocaNavigationDiscardHandler/);
  }
  assert.match(sources[0], /discardNextBlobRef\.current = true;[\s\S]*await discard\(\);/);
  assert.match(sources[1], /return debugPauseRecording\(\);/);
});

test("recorder-level discard suppresses the blob before stopping media", () => {
  const source = readFileSync(
    new URL("../src/features/chat/hooks/useRecorder.ts", import.meta.url),
    "utf8"
  );
  const discardStart = source.indexOf("const discard = async () => {");
  const markDiscard = source.indexOf("discardBlobRef.current = true;", discardStart);
  const stopRecorder = source.indexOf("await stop();", markDiscard);
  const blobGuard = source.indexOf("discardBlobRef.current ||", source.indexOf("recorder.onstop"));

  assert.ok(discardStart >= 0);
  assert.ok(markDiscard > discardStart);
  assert.ok(stopRecorder > markDiscard);
  assert.ok(blobGuard > source.indexOf("recorder.onstop"));
});

test("Stage 8-style discard aborts every request before awaiting raw teardown", async () => {
  const scope = createMocaNavigationResourceScope();
  const activity = scope.captureActivity();
  const requestKinds = ["init", "ticket", "segment", "flush", "upload"];
  const requests = requestKinds.map(() => scope.createAbortController());
  const rawStop = deferred();
  let sseOpen = true;
  let asrOpen = true;
  let baseTrackLive = true;
  let cloneTrackLive = true;
  let rawCleared = false;
  let flushCalls = 0;
  let uploadCalls = 0;
  let completionCalls = 0;

  const discard = (async () => {
    scope.invalidate();
    sseOpen = false;
    asrOpen = false;
    baseTrackLive = false;
    cloneTrackLive = false;
    await rawStop.promise;
    rawCleared = true;
  })();

  assert.equal(scope.isActivityCurrent(activity), false);
  assert.equal(requests.every((request) => request.signal.aborted), true);
  assert.equal(sseOpen, false);
  assert.equal(asrOpen, false);
  assert.equal(baseTrackLive, false);
  assert.equal(cloneTrackLive, false);
  assert.equal(rawCleared, false);

  const lateFinish = () => {
    if (!scope.isActivityCurrent(activity)) return;
    flushCalls += 1;
    uploadCalls += 1;
    completionCalls += 1;
  };
  lateFinish();
  rawStop.resolve();
  await discard;

  assert.equal(rawCleared, true);
  assert.equal(flushCalls, 0);
  assert.equal(uploadCalls, 0);
  assert.equal(completionCalls, 0);
});

test("prompt, Stage 8, and drawing use DEV-only dedicated discard guards", () => {
  const root = new URL("../src/", import.meta.url);
  const prompt = readFileSync(
    new URL("features/ad-test/hooks/useMocaPromptFlowController.ts", root),
    "utf8"
  );
  const stage8 = readFileSync(
    new URL("features/ad-test/hooks/useRealtimeAsrTask.ts", root),
    "utf8"
  );
  const drawing = readFileSync(
    new URL("features/ad-test/components/moca/MocaDrawingStage.tsx", root),
    "utf8"
  );
  const transient = readFileSync(
    new URL("shared/audio/transientAudio.ts", root),
    "utf8"
  );
  const streaming = readFileSync(
    new URL("shared/streamingOrigin.ts", root),
    "utf8"
  );

  for (const source of [prompt, stage8, drawing]) {
    assert.match(source, /import\.meta\.env\.DEV/);
    assert.match(source, /registerMocaNavigationDiscardHandler/);
  }
  assert.match(
    prompt,
    /flowTokenRef\.current \+= 1;[\s\S]*clearTimers\(\);[\s\S]*stopExclusiveAudioPlayback\(\);/
  );
  assert.match(stage8, /navigationResourceScopeRef\.current\.invalidate\(\);/);
  assert.match(stage8, /await rawRecorder\.stop\("debug_pause"\);[\s\S]*rawRecorder\.clear\(\);/);
  assert.match(drawing, /exportBackgroundRequestRef\.current\?\.abort\(\);/);
  assert.match(transient, /stopBrowserTtsPlayback\(\);/);
  assert.match(streaming, /openStreamingEventSource\(path: string, signal\?: AbortSignal\)/);
});

test("SSE-stage discard suppresses pending submit, reconnect, and recorder blobs", async () => {
  const scope = createMocaNavigationResourceScope();
  const activity = scope.captureActivity();
  const recorderDiscard = deferred();
  const effects: string[] = [];
  let canSubmit = true;

  scope.trackTimer("sse-reconnect", () => effects.push("reconnect-cleared"));
  const lateSubmit = () => {
    if (!canSubmit || !scope.isActivityCurrent(activity)) return;
    effects.push("submit");
  };
  const lateReconnect = () => {
    if (!scope.isActivityCurrent(activity)) return;
    effects.push("reconnect");
  };
  const lateRecorderBlob = () => {
    if (!canSubmit || !scope.isActivityCurrent(activity)) return;
    effects.push("blob-submit");
  };

  const discard = (async () => {
    canSubmit = false;
    scope.invalidate();
    await recorderDiscard.promise;
    effects.push("recorder-reset");
  })();

  lateSubmit();
  lateReconnect();
  lateRecorderBlob();
  assert.deepEqual(effects, ["reconnect-cleared"]);
  recorderDiscard.resolve();
  await discard;
  assert.deepEqual(effects, ["reconnect-cleared", "recorder-reset"]);
});

test("SSE-driven stages register a submit-free DEV navigation discard", () => {
  const source = readFileSync(
    new URL("../src/features/ad-test/hooks/useSseDrivenMocaStage.ts", import.meta.url),
    "utf8"
  );

  assert.match(source, /import\.meta\.env\.DEV/);
  assert.match(source, /registerMocaNavigationDiscardHandler/);
  assert.match(source, /navigationActivityScopeRef\.current\.invalidate\(\);/);
  assert.match(
    source,
    /const audioBlobActivity = navigationActivityScopeRef\.current\.captureActivity\(\);/
  );
  const handlerStart = source.indexOf("const discardNavigationActivity = useCallback(async () => {");
  const handlerEnd = source.indexOf("\n  }, [", handlerStart);
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart);
  const handler = source.slice(handlerStart, handlerEnd);
  assert.match(handler, /isSubmittingRef\.current = true;/);
  assert.match(handler, /await recorderRef\.current\.discard\(\);/);
  assert.match(handler, /recorderRef\.current\.reset\(\);/);
  assert.doesNotMatch(
    handler,
    /stopPath|submitPath|resumePath|audioDonePath|postStopStage|submitPending/
  );
});

test("recorder discard waits for a late observer start before final teardown", async () => {
  const startGate = deferred();
  let cloneLive = false;
  let asrLive = false;
  const lifecycle = createRecorderObserverLifecycle(async () => {
    cloneLive = false;
    asrLive = false;
  });

  lifecycle.start(async () => {
    cloneLive = true;
    await startGate.promise;
    asrLive = true;
  });
  const discard = lifecycle.discard();
  await Promise.resolve();
  assert.equal(cloneLive, true);
  startGate.resolve();
  await discard;
  assert.equal(cloneLive, false);
  assert.equal(asrLive, false);
});

test("recorder observer teardown runs once per start generation", async () => {
  let stopCount = 0;
  const lifecycle = createRecorderObserverLifecycle(async () => {
    stopCount += 1;
  });

  await lifecycle.start(async () => {});
  await Promise.all([lifecycle.discard(), lifecycle.discard()]);
  await lifecycle.stopAfterPendingStart();
  assert.equal(stopCount, 1);

  await lifecycle.start(async () => {});
  await lifecycle.stopAfterPendingStart();
  await lifecycle.discard();
  assert.equal(stopCount, 2);
});

test("MoCA audio run discard aborts stream and suppresses late stream/TTS callbacks", async () => {
  const scope = createMocaAudioRunScope();
  const run = scope.begin();
  let streamCallbacks = 0;
  let ttsCallbacks = 0;
  let releaseRun: (() => void) | null = null;
  const pending = new Promise<void>((resolve) => {
    releaseRun = resolve;
  });
  const task = (async () => {
    await pending;
    if (run.isCurrent()) streamCallbacks += 1;
    await Promise.resolve();
    if (run.isCurrent()) ttsCallbacks += 1;
  })();
  scope.track(task);

  const discard = scope.discard();
  assert.equal(run.signal.aborted, true);
  let settled = false;
  void discard.then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert.equal(settled, false);
  releaseRun?.();
  await discard;
  assert.equal(streamCallbacks, 0);
  assert.equal(ttsCallbacks, 0);
});

test("audio chat creates navigation scope only inside the DEV opt-in path", () => {
  const source = readFileSync(
    new URL("../src/features/chat/hooks/useAudioChat.ts", import.meta.url),
    "utf8"
  );
  assert.doesNotMatch(source, /useRef\(createMocaAudioRunScope\(\)\)/);
  assert.match(
    source,
    /useRef<ReturnType<typeof createMocaAudioRunScope> \| null>\(null\)/
  );
  const guard = source.indexOf(
    "if (!import.meta.env.DEV || !enableMocaNavigationDiscard) return;"
  );
  const creation = source.indexOf("createMocaAudioRunScope()", guard);
  assert.ok(guard >= 0);
  assert.ok(creation > guard);
});

test("naming delayed prompt timer is cleared by navigation, transient stop, and unmount", () => {
  const source = readFileSync(
    new URL(
      "../src/features/ad-test/components/moca/MocaNamingStage.tsx",
      import.meta.url
    ),
    "utf8"
  );
  assert.match(source, /promptDelayTimerRef/);
  assert.match(source, /const clearPromptDelayTimer = useCallback/);
  const discard = source.indexOf("registerMocaNavigationDiscardHandler");
  const transientStop = source.indexOf("subscribeTransientAudioStop");
  const unmount = source.indexOf("return () => {", transientStop);
  assert.ok(source.indexOf("clearPromptDelayTimer();", discard) > discard);
  assert.ok(source.indexOf("clearPromptDelayTimer();", transientStop) > transientStop);
  assert.ok(source.indexOf("clearPromptDelayTimer();", unmount) > unmount);
});
