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

test("late-stage bootstrap starts init without waiting for an SSE onopen event", () => {
  assert.match(hook, /void connectSse\(false\)\.catch\(\(\) => \{/);
  assert.doesNotMatch(hook, /await connectSse\(false\);\s*const response = await post\(optionsRef\.current\.initPath\)/);
  assert.match(hook, /const response = await post\(optionsRef\.current\.initPath\);/);
});

test("the initial SSE connection does not resume and duplicate the init prompt", () => {
  assert.match(hook, /const connectSse = useCallback\(async \(shouldResume: boolean\) => \{/);
  assert.match(hook, /void connectSse\(false\)\.catch/);
  assert.match(hook, /void connectSse\(true\)\.catch/);
  assert.match(hook, /shouldResume &&\s*resumePath/);
});

test("stage 9 preheats the first prompt and consumes REST fallback events", () => {
  assert.match(stage, /initialAudioFiles:\s*\["09-abstraction-question-1\.mp3"\]/);
  assert.match(hook, /void preheatAudioUrls\(initialAudioFiles\.map\(getAudioUrl\)\);/);
  assert.match(hook, /const dispatchResponseFallbackEvents = useCallback/);
  assert.match(hook, /dispatchResponseFallbackEvents\(initPayload\);/);
  assert.match(hook, /dispatchResponseFallbackEvents\(payload\);/);
});

test("StrictMode cleanup permits the mounted stage to bootstrap again", () => {
  const cleanupStart = hook.indexOf("return () => {", hook.indexOf("mountedRef.current = true"));
  const cleanupEnd = hook.indexOf("  }, []);", cleanupStart);
  const cleanup = hook.slice(cleanupStart, cleanupEnd);

  assert.ok(cleanupStart >= 0);
  assert.match(cleanup, /didInitRef\.current = false;/);
  assert.match(cleanup, /bootstrapAttemptRef\.current \+= 1;/);
});
