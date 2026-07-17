import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path: string) {
  return readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
}

const multiStep = source("features/ad-test/components/moca/MocaMultiStepStage.tsx");
const abstraction = source("features/ad-test/components/moca/MocaAbstractionStage.tsx");
const naming = source("features/ad-test/components/moca/MocaNamingStage.tsx");
const placeholder = source("features/ad-test/components/moca/MocaPlaceholderStage.tsx");
const recall = source("features/ad-test/components/moca/MocaRecallStage.tsx");
const orientation = source("features/ad-test/components/moca/MocaOrientationStage.tsx");
const lateStageHook = source("features/ad-test/hooks/useSseDrivenMocaStage.ts");
const recorder = source("features/chat/hooks/useRecorder.ts");
const voiceRecordButton = source("features/ad-test/components/VoiceRecordButton.tsx");
const adTestApi = source("features/ad-test/api/adTestApi.ts");

test("stage 6 digit spans use a shared capture for realtime ASR and archival audio", () => {
  assert.match(multiStep, /const isRealtimeAsrVoiceStep =\s*stage === 6 && !isClickMode && !isSerialSevensStep/);
  assert.match(multiStep, /onSequenceEnd: \(\) => \{\s*if \(!isRealtimeAsrVoiceStep\) return;\s*void startDualRecordersRef\.current/);
  assert.match(multiStep, /async function handleRealtimeVoiceStop\(\)/);
  assert.match(multiStep, /await stopDualRecorders\("manual_stop", true\);/);
  assert.match(multiStep, /await handleRecordingComplete\(audioBlob, transcript, "sauc_realtime"\);/);
  assert.match(multiStep, /transcriptText,/);
  assert.match(multiStep, /transcriptSource,/);
  assert.match(multiStep, /isSerialSevensStep \|\| isRealtimeAsrVoiceStep/);
  assert.match(multiStep, /isRealtimeAsrVoiceStep \? \(\s*<MocaLateStageOperatorFeedback/);
  assert.match(multiStep, /inputLevel=\{streamRecorder\.debug\.inputRms\}/);
  assert.doesNotMatch(multiStep, /<MocaLateStageOperatorFeedback[\s\S]*?transcript=/);
});

test("stage 9 submits the final SAUC text from its shared recorder capture", () => {
  assert.match(abstraction, /const realtimeAsr = useStreamAsr\(\{\s*stage: 9,/);
  assert.match(abstraction, /const asrStream = new MediaStream\(\s*stream\.getTracks\(\)\.map\(\(track\) => track\.clone\(\)\)\s*\)/);
  assert.match(abstraction, /onRecorderStreamStart: startRealtimeAsr/);
  assert.match(abstraction, /onRecorderStreamStop: stopRealtimeAsr/);
  assert.match(abstraction, /getRealtimeTranscript,/);
  assert.match(abstraction, /realtimeStopRef\.current = realtimeAsr\.stop\(\)\.then/);
  assert.match(
    abstraction,
    /status=\{runtime\.phase === "listening" \? realtimeAsr\.status : runtime\.transcriptStatus\}/
  );
  assert.doesNotMatch(abstraction, /<MocaLateStageOperatorFeedback[\s\S]*?transcript=/);
  assert.match(lateStageHook, /onRecorderStreamStart\?: \(stream: MediaStream\)/);
  assert.match(lateStageHook, /getRealtimeTranscript\?: \(\) => string \| Promise<string>/);
  assert.match(lateStageHook, /const asrStream = new MediaStream\(\s*stream\.getTracks\(\)\.map\(\(track\) => track\.clone\(\)\)\s*\)/);
  assert.match(lateStageHook, /realtimeTranscriptSource\?: boolean/);
  assert.match(lateStageHook, /formData\.append\("transcriptSource", "sauc_realtime"\)/);
  assert.match(lateStageHook, /formData\.append\("text", transcript \|\| ""\)/);
  assert.match(recorder, /onStreamReady\?: \(stream: MediaStream\)/);
  assert.match(recorder, /await options\.onStreamStopped\?\.\(\);/);
});

test("all remaining spoken MoCA stages submit the realtime SAUC transcript without a second ASR pass", () => {
  for (const stageComponent of [naming, placeholder]) {
    assert.match(stageComponent, /useRealtimeAsrRecorderBridge/);
    assert.match(stageComponent, /onRecorderStreamStart=\{realtimeAsr\.onRecorderStreamStart\}/);
    assert.match(stageComponent, /onRecorderStreamStop=\{realtimeAsr\.onRecorderStreamStop\}/);
    assert.match(stageComponent, /transcriptSource: "sauc_realtime"/);
  }

  assert.match(multiStep, /stage === 7 \? voiceRealtimeAsr\.getRealtimeTranscript\(\) : undefined/);
  assert.match(multiStep, /stage === 7 \? "sauc_realtime" : undefined/);
  assert.match(multiStep, /onRecorderStreamStart=\{\s*stage === 7 \? voiceRealtimeAsr\.onRecorderStreamStart : undefined\s*\}/);

  for (const stageComponent of [recall, orientation]) {
    assert.match(stageComponent, /useRealtimeAsrRecorderBridge/);
    assert.match(stageComponent, /onRecorderStreamStart: realtimeAsr\.onRecorderStreamStart/);
    assert.match(stageComponent, /onRecorderStreamStop: realtimeAsr\.onRecorderStreamStop/);
    assert.match(stageComponent, /realtimeTranscriptSource: true/);
  }

  assert.match(voiceRecordButton, /const asrStream = new MediaStream\(\s*stream\.getTracks\(\)\.map\(\(track\) => track\.clone\(\)\)\s*\)/);
  assert.match(voiceRecordButton, /onRecorderStreamStop\?: \(\) => string \| undefined \| Promise<string \| undefined>/);
  assert.match(adTestApi, /formData\.append\("transcriptText", payload\.transcriptText \|\| ""\)/);
  assert.match(adTestApi, /formData\.append\("transcriptSource", payload\.transcriptSource\)/);
});
