import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getSerialSevensRecordingGate } from "../src/features/ad-test/components/moca/serialSevensRecordingGate.ts";

const stagePath = new URL(
  "../src/features/ad-test/components/moca/MocaMultiStepStage.tsx",
  import.meta.url
);
const stageSource = readFileSync(stagePath, "utf8");

test("serial sevens ignores prompt completions accumulated by earlier sub-questions", () => {
  const result = getSerialSevensRecordingGate({
    isSerialSevensStep: true,
    autoStartCount: 2,
    serialRestartCount: 0,
    previous: { promptCompletionCount: 2, restartCount: 0 },
  });

  assert.equal(result.shouldStart, false);
});

test("serial sevens starts only after its own prompt finishes", () => {
  const result = getSerialSevensRecordingGate({
    isSerialSevensStep: true,
    autoStartCount: 3,
    serialRestartCount: 0,
    previous: { promptCompletionCount: 2, restartCount: 0 },
  });

  assert.equal(result.shouldStart, true);
});

test("serial sevens restarts recording only for an explicit restart request", () => {
  const result = getSerialSevensRecordingGate({
    isSerialSevensStep: true,
    autoStartCount: 3,
    serialRestartCount: 1,
    previous: { promptCompletionCount: 3, restartCount: 0 },
  });

  assert.equal(result.shouldStart, true);
});

test("serial sevens does not submit based on an interim ASR hypothesis", () => {
  assert.match(stageSource, /onTranscript: \(text, isFinal\) => \{/);
  assert.match(stageSource, /if \(!isFinal\) \{\s*return;\s*\}/);
  assert.match(stageSource, /已识别到 5 个数字。确认作答结束后，请点击/);
  assert.match(stageSource, /已识别到放弃作答。确认结束后，请点击/);
});

test("serial sevens keeps its shared action button and prompt guide visible during guidance", () => {
  const serialFooterStart = stageSource.indexOf(
    "isSerialSevensStep || isRealtimeAsrVoiceStep ? ("
  );
  const serialFooterEnd = stageSource.indexOf(") : (", serialFooterStart);
  const serialFooter = stageSource.slice(serialFooterStart, serialFooterEnd);

  assert.ok(serialFooterStart >= 0);
  assert.ok(serialFooterEnd > serialFooterStart);
  assert.match(serialFooter, /<MocaFamilyActionButton/);
  assert.doesNotMatch(serialFooter, /hideWhenDisabled/);
  assert.match(stageSource, /<MocaPromptGuideCard/);
  assert.match(stageSource, /readyText=\{isClickMode \? "请按要求点击下方按钮" : "请开始作答"\}/);
});
