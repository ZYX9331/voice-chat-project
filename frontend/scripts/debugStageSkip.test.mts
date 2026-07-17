import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const pagePath = new URL("../src/features/ad-test/pages/AdTestPage.tsx", import.meta.url);
const audioChatPath = new URL("../src/features/chat/hooks/useAudioChat.ts", import.meta.url);
const devModePath = new URL("../src/shared/devMode.ts", import.meta.url);
const pageSource = readFileSync(pagePath, "utf8");
const audioChatSource = readFileSync(audioChatPath, "utf8");
const devModeSource = readFileSync(devModePath, "utf8");

test("debug skip is local-only, advances one whole stage, and can finish stage 11", () => {
  const handlerStart = pageSource.indexOf("const handleDebugSkipCurrentQuestion");
  const handlerEnd = pageSource.indexOf("const handleAudioReady", handlerStart);
  const handler = pageSource.slice(handlerStart, handlerEnd);

  assert.ok(handlerStart >= 0);
  assert.match(handler, /import\.meta\.env\.DEV/);
  assert.match(handler, /await requestDebugPauseRecording\(\)/);
  assert.match(handler, /setStageIndex\(stage \+ 1\)/);
  assert.match(handler, /if \(stage > totalStages\) return/);
  assert.doesNotMatch(handler, /completeAdTestStage|fetch\(/);
  assert.match(pageSource, /\{SHOW_MOCA_DEBUG_SKIP \? \(/);
  assert.match(devModeSource, /SHOW_MOCA_DEBUG_SKIP = import\.meta\.env\.DEV/);
  assert.match(devModeSource, /SHOW_MOCA_LLM_DIALOGUE = import\.meta\.env\.DEV/);
  assert.doesNotMatch(
    devModeSource,
    /VITE_(?:MOCA_DEBUG_SKIP|MOCA_LLM_DIALOGUE|SHOW_MOCA)/
  );
  assert.match(pageSource, /Dev 完成筛查/);
});

test("a cancelled audio turn cannot apply delayed TTS to the next stage", () => {
  const requestIndex = audioChatSource.indexOf("const audioUrl = await requestFullTts");
  const cancellationIndex = audioChatSource.indexOf("if (cancelled) return;", requestIndex);
  const autoplayIndex = audioChatSource.indexOf("setAutoPlayAudioUrl", requestIndex);

  assert.ok(requestIndex >= 0);
  assert.ok(cancellationIndex > requestIndex);
  assert.ok(autoplayIndex > cancellationIndex);
});
