import { useCallback, useEffect } from "react";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import MocaLateStageOperatorFeedback from "@features/ad-test/components/moca/MocaLateStageOperatorFeedback";
import MocaPromptGuideCard from "@features/ad-test/components/moca/MocaPromptGuideCard";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useRealtimeAsrRecorderBridge } from "@features/ad-test/hooks/useRealtimeAsrRecorderBridge";
import { useSseDrivenMocaStage } from "@features/ad-test/hooks/useSseDrivenMocaStage";
import { mapStage11PayloadToMocaUnitId } from "@features/ad-test/components/moca/mocaRuntimeUnitMapping";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import type { LlmDialogueEntryInput } from "@features/ad-test/types/llmDialogue";

type OrientationState = "DATE_OPEN" | "DATE_FOLLOWUP" | "LOCATION" | "DONE";

type Props = {
  stage: TestStage;
  title: string;
  description: string;
  onAudioReady: (blob: Blob, options?: AdTestAudioReadyOptions) => void;
  onStageComplete?: () => void;
  onRecordingStateChange?: (s: { isRecording: boolean; secondsLeft: number | null }) => void;
  disabled?: boolean;
  onLlmDialogueEntry?: (entry: LlmDialogueEntryInput) => void;
  onMocaUnitChange?: (unitId: string) => void;
};

function readString(payload: Record<string, unknown>, key: string) {
  return typeof payload[key] === "string" ? String(payload[key]) : "";
}

function readState(payload: Record<string, unknown>): OrientationState | null {
  const state = readString(payload, "state");
  return state === "DATE_OPEN" || state === "DATE_FOLLOWUP" || state === "LOCATION" || state === "DONE"
    ? state
    : null;
}

function getPromptText(payload: Record<string, unknown>) {
  switch (readState(payload)) {
    case "DATE_OPEN":
      return "请告诉我今天的日期。";
    case "DATE_FOLLOWUP":
      return "请告诉我今年是哪一年，哪个月，几号，星期几。";
    case "LOCATION":
      return "现在，请告诉我这个地方的名字，这是在哪个城市？";
    default:
      return "请回答当前提示。";
  }
}

export default function MocaOrientationStage({
  stage,
  title,
  description,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
  onLlmDialogueEntry,
  onMocaUnitChange,
}: Props) {
  useEffect(() => {
    onMocaUnitChange?.("11-DATE_OPEN");
  }, [onMocaUnitChange]);

  const realtimeAsr = useRealtimeAsrRecorderBridge(stage);
  const handleTaskComplete = useCallback(() => {
    onAudioReady(new Blob([], { type: "audio/webm" }), {
      shouldAdvanceStage: true,
      advanceImmediately: true,
      skipAudioUpload: true,
    });
  }, [onAudioReady]);

  const runtime = useSseDrivenMocaStage({
    disabled,
    streamPath: "/api/v1/ad-test/orientation/stream",
    streamTicketPath: "/api/v1/ad-test/orientation/stream-ticket",
    resumePath: "/api/v1/ad-test/orientation/resume",
    resumeBeforeInit: false,
    initPath: "/api/v1/ad-test/orientation/init",
    submitPath: "/api/v1/ad-test/orientation/respond",
    audioDonePath: "/api/v1/ad-test/orientation/audio-done",
    audioFileName: `stage${stage}-orientation.webm`,
    useAuthorizationHeader: true,
    recorderOptions: { autoStopOnSilence: false },
    shouldRecordUntilManualStop: () => true,
    getAudioUrl: (file) => getAssessmentBankAssetUrl("moca-8.3-mandarin", `tts-audio/${file}`),
    initialAudioFiles: ["11-orientation-date.mp3"],
    onRecordingStateChange,
    onRecorderStreamStart: realtimeAsr.onRecorderStreamStart,
    onRecorderStreamStop: realtimeAsr.onRecorderStreamStop,
    getRealtimeTranscript: realtimeAsr.getRealtimeTranscript,
    realtimeTranscriptSource: true,
    uploadStatusText: "正在上传音频并识别...",
    emptyTranscriptText: "(timeout: no response)",
    transcriptUnavailableText: "转写结果暂不可用",
    onStartRecording: (payload) => {
      const unitId = mapStage11PayloadToMocaUnitId(payload);
      if (unitId) onMocaUnitChange?.(unitId);
    },
    onPlayAudio: (payload) => {
      const unitId = mapStage11PayloadToMocaUnitId(payload);
      if (unitId) onMocaUnitChange?.(unitId);
      onLlmDialogueEntry?.({ stage: 11, speaker: "examiner", content: getPromptText(payload) });
    },
    onTranscript: (transcript) => {
      onLlmDialogueEntry?.({ stage: 11, speaker: "participant", content: transcript });
    },
    onTaskComplete: () => {
      onLlmDialogueEntry?.({ stage: 11, speaker: "system", content: "本题作答已结束。" });
      handleTaskComplete();
    },
  });

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      compact
      description={description}
      footer={
        runtime.audioPlaybackError ? (
          <MocaFamilyActionButton
            label="重播"
            onClick={() => runtime.replayPendingAudio()}
            disabled={disabled}
          />
        ) : runtime.phase !== "done" ? (
          <MocaFamilyActionButton
            label="我说完了"
            onClick={runtime.phase === "listening" ? () => void runtime.submitCurrent() : undefined}
            disabled={disabled || runtime.phase !== "listening"}
            active={runtime.phase === "listening"}
          />
        ) : null
      }
    >
      <div className="moca-late-stage-content">
        <MocaPromptGuideCard isPromptPlaying={runtime.phase === "playing"} />
        <MocaLateStageOperatorFeedback
          status={runtime.transcriptStatus}
          inputLevel={runtime.recorder.inputLevel}
        />
      </div>
    </MocaStageFrame>
  );
}
