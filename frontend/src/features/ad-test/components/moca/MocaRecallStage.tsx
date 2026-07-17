import { useCallback, useEffect, useState } from "react";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import MocaLateStageOperatorFeedback from "@features/ad-test/components/moca/MocaLateStageOperatorFeedback";
import MocaPromptGuideCard from "@features/ad-test/components/moca/MocaPromptGuideCard";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useRealtimeAsrRecorderBridge } from "@features/ad-test/hooks/useRealtimeAsrRecorderBridge";
import { useSseDrivenMocaStage } from "@features/ad-test/hooks/useSseDrivenMocaStage";
import { mapStage10PayloadToMocaUnitId } from "@features/ad-test/components/moca/mocaRuntimeUnitMapping";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import type { LlmDialogueEntryInput } from "@features/ad-test/types/llmDialogue";

type RecallPhase = "free_recall" | "cued_recall" | "done";
type RecallStep = "category" | "multiple_choice" | "free_recall";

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

function readRecallPhase(payload: Record<string, unknown>): RecallPhase | null {
  const phase = readString(payload, "phase");
  return phase === "free_recall" || phase === "cued_recall" || phase === "done" ? phase : null;
}

function readRecallStep(payload: Record<string, unknown>): RecallStep | null {
  const step = readString(payload, "step");
  return step === "category" || step === "multiple_choice" || step === "free_recall" ? step : null;
}

function getPromptText(payload: Record<string, unknown>) {
  const phase = readRecallPhase(payload);
  const step = readRecallStep(payload);
  if (phase === "free_recall") return "请尽可能回忆刚才学习过的词语。";
  if (step === "category") return "请根据类别提示，回忆对应的词语。";
  if (step === "multiple_choice") return "请从刚才播放的三个选项中选择一个。";
  return "请回答当前提示。";
}

export default function MocaRecallStage({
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
    onMocaUnitChange?.("10-free_recall");
  }, [onMocaUnitChange]);

  const [isFreeRecallListening, setIsFreeRecallListening] = useState(false);
  const realtimeAsr = useRealtimeAsrRecorderBridge(stage);

  const handleTaskComplete = useCallback(() => {
    setIsFreeRecallListening(false);
    onAudioReady(new Blob([], { type: "audio/webm" }), {
      shouldAdvanceStage: true,
      advanceImmediately: true,
      skipAudioUpload: true,
    });
  }, [onAudioReady]);

  const runtime = useSseDrivenMocaStage({
    disabled,
    streamPath: "/api/v1/ad-test/recall/stream",
    streamTicketPath: "/api/v1/ad-test/recall/stream-ticket",
    resumePath: "/api/v1/ad-test/recall/resume",
    initPath: "/api/v1/ad-test/recall/init",
    submitPath: "/api/v1/ad-test/recall/segment",
    stopPath: "/api/v1/ad-test/recall/stop",
    audioDonePath: "/api/v1/ad-test/recall/audio-done",
    audioFileName: `stage${stage}-recall.webm`,
    defaultTimeoutSeconds: 15,
    recorderOptions: { autoStopOnSilence: false },
    protectedAudioPath: (audioId) => `/api/v1/ad-test/recall/audio/${encodeURIComponent(audioId)}`,
    useAuthorizationHeader: true,
    onRecordingStateChange,
    onRecorderStreamStart: realtimeAsr.onRecorderStreamStart,
    onRecorderStreamStop: realtimeAsr.onRecorderStreamStop,
    getRealtimeTranscript: realtimeAsr.getRealtimeTranscript,
    realtimeTranscriptSource: true,
    uploadStatusText: "正在上传音频并识别...",
    emptyTranscriptText: "(no clear speech detected)",
    transcriptUnavailableText: "转写结果暂不可用",
    shouldRecordUntilManualStop: (payload) => readRecallPhase(payload) === "free_recall",
    onStartRecording: (payload) => {
      const unitId = mapStage10PayloadToMocaUnitId(payload);
      if (unitId) onMocaUnitChange?.(unitId);
      setIsFreeRecallListening(readRecallPhase(payload) === "free_recall");
    },
    onPlayAudio: (payload) => {
      const unitId = mapStage10PayloadToMocaUnitId(payload);
      if (unitId) onMocaUnitChange?.(unitId);
      setIsFreeRecallListening(false);
      onLlmDialogueEntry?.({ stage: 10, speaker: "examiner", content: getPromptText(payload) });
    },
    onTranscript: (transcript) => {
      onLlmDialogueEntry?.({ stage: 10, speaker: "participant", content: transcript });
    },
    onTaskComplete: () => {
      onLlmDialogueEntry?.({ stage: 10, speaker: "system", content: "本题作答已结束。" });
      handleTaskComplete();
    },
    customEvents: {
      show_stop_button: () => setIsFreeRecallListening(true),
      hide_stop_button: () => setIsFreeRecallListening(false),
    },
    onDebugPause: () => {
      setIsFreeRecallListening(false);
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
            onClick={
              runtime.phase === "listening"
                ? () => void (isFreeRecallListening
                    ? runtime.stopAfterCurrentRecording()
                    : runtime.submitCurrent())
                : undefined
            }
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
