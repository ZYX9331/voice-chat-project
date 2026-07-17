import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path: string) {
  return readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
}

const stageFrame = source("features/ad-test/components/moca/MocaStageFrame.tsx");
const drawingStage = source("features/ad-test/components/moca/MocaDrawingStage.tsx");
const namingStage = source("features/ad-test/components/moca/MocaNamingStage.tsx");
const fluency = source("features/ad-test/components/moca/MocaFluencyStage.tsx");
const abstraction = source("features/ad-test/components/moca/MocaAbstractionStage.tsx");
const recall = source("features/ad-test/components/moca/MocaRecallStage.tsx");
const orientation = source("features/ad-test/components/moca/MocaOrientationStage.tsx");
const lateStageFeedback = source("features/ad-test/components/moca/MocaLateStageOperatorFeedback.tsx");
const multiStep = source("features/ad-test/components/moca/MocaMultiStepStage.tsx");
const simpleVoice = source("features/ad-test/components/moca/MocaSimpleVoiceStage.tsx");
const placeholder = source("features/ad-test/components/moca/MocaPlaceholderStage.tsx");
const promptGuideCard = source("features/ad-test/components/moca/MocaPromptGuideCard.tsx");
const adTestPage = source("features/ad-test/pages/AdTestPage.tsx");
const devMode = source("shared/devMode.ts");
const styles = source("app/App.css");

test("MoCA frame keeps one configurable title inside a unified content card", () => {
  assert.match(stageFrame, /participantTitle\?: string/);
  assert.match(stageFrame, /compact\?: boolean/);
  assert.match(stageFrame, /participantTitle \?\? `第 \$\{stage\} 题`/);
  assert.match(stageFrame, /const layoutClass = compact \? "flex-none" : "flex-1"/);
  assert.match(stageFrame, /moca-task-shell--compact/);
  assert.match(stageFrame, /className="moca-participant-baseplate-header"/);
  assert.match(stageFrame, /MoCA 8\.3 · \{displayedTitle\}/);
  assert.doesNotMatch(drawingStage, /moca-task-header/);
  assert.match(namingStage, /compact/);
  assert.match(namingStage, /className="w-full max-w-5xl/);
  assert.doesNotMatch(stageFrame, /headerAside \?\?/);
  assert.doesNotMatch(stageFrame, /当前题目/);
});

test("drawing stages place the submit action above the drawing toolbar", () => {
  const submitRowIndex = drawingStage.indexOf(
    'className="moca-task-footer moca-drawing-submit-row"'
  );
  const canvasIndex = drawingStage.indexOf("<SketchCanvas");

  assert.ok(submitRowIndex >= 0);
  assert.ok(canvasIndex > submitRowIndex);
  assert.match(styles, /\.moca-drawing-submit-row\s*\{[\s\S]*margin:\s*0 0 clamp/);
});

test("stages 5 and 7 through 11 use the accessible prompt guide without filler cards", () => {
  assert.match(promptGuideCard, /正在播放指导语/);
  assert.match(promptGuideCard, /请开始作答/);
  assert.match(placeholder, /<MocaPromptGuideCard isPromptPlaying=\{isPromptBusy\}/);
  assert.match(multiStep, /<MocaPromptGuideCard\s+isPromptPlaying=\{isPromptBusy\}/);

  for (const component of [fluency, abstraction, recall, orientation]) {
    assert.match(component, /MocaLateStageOperatorFeedback/);
    assert.match(component, /<MocaPromptGuideCard/);
    assert.doesNotMatch(component, /moca-participant-card/);
  }
  assert.match(lateStageFeedback, /RecordingPopover/);
  assert.doesNotMatch(lateStageFeedback, /AsrTranscriptPanel/);
  assert.doesNotMatch(fluency, /runtime\.secondsLeft/);
  assert.doesNotMatch(abstraction, /runtime\.secondsLeft/);
  assert.doesNotMatch(recall, /runtime\.secondsLeft/);
  assert.doesNotMatch(orientation, /runtime\.secondsLeft/);
});

test("stages 5 through 11 compact the outer card to their actual content height", () => {
  for (const component of [placeholder, multiStep, fluency, abstraction, recall, orientation]) {
    assert.match(component, /totalStages=\{MOCA_TOTAL_STAGES\}\s+compact/);
  }
  assert.match(styles, /\.moca-task-shell--compact \.moca-late-stage-content,[\s\S]*flex: none/);
});

test("all recording controls suppress countdowns while stage 6 uses the approved guide copy", () => {
  assert.match(simpleVoice, /showCountdown=\{false\}/);
  assert.match(multiStep, /readyText=\{isClickMode \? "请按要求点击下方按钮" : "请开始作答"\}/);
  assert.match(styles, /\.moca-participant-stage-body \*[\s\S]*color: transparent !important/);
  assert.match(styles, /\.moca-prompt-guide-card p[\s\S]*color: #155e5a !important/);
  assert.match(styles, /\.moca-participant-stage-footer > p[\s\S]*display: none/);
});

test("recording controls remain visible while stage 8 guidance is playing", () => {
  assert.match(fluency, /phase !== "finished" \? \(\s*<MocaFamilyActionButton/);
  assert.match(fluency, /disabled=\{disabled \|\| phase !== "counting"\}/);
});

test("participant progress stays hidden while DEV diagnostics remain available", () => {
  assert.match(styles, /\.ad-test-shell \.ad-test-progress-panel[\s\S]*display: contents/);
  assert.match(styles, /\.ad-test-stage-count,[\s\S]*\.ad-test-progress-track[\s\S]*display: none/);
  assert.doesNotMatch(styles, /\.ad-test-dialogue-button[\s\S]{0,80}display:\s*none/);
  assert.match(adTestPage, /SHOW_MOCA_LLM_DIALOGUE &&/);
  assert.match(devMode, /SHOW_MOCA_LLM_DIALOGUE = import\.meta\.env\.DEV/);
  assert.match(styles, /\.ad-test-stage-tools[\s\S]*justify-content: flex-end/);
});
