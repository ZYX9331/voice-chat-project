import { useCallback, useEffect, useRef } from "react";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import MocaLateStageOperatorFeedback from "@features/ad-test/components/moca/MocaLateStageOperatorFeedback";
import MocaPromptGuideCard from "@features/ad-test/components/moca/MocaPromptGuideCard";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useSseDrivenMocaStage } from "@features/ad-test/hooks/useSseDrivenMocaStage";
import { mapStage9PayloadToMocaUnitId } from "@features/ad-test/components/moca/mocaRuntimeUnitMapping";
import { useStreamAsr } from "@shared/asr/useStreamAsr";
import type {
  AdTestAudioReadyOptions,
  TestStage,
} from "@features/ad-test/types/adTest";
import type { LlmDialogueEntryInput } from "@features/ad-test/types/llmDialogue";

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

const AUDIO_BASE = "/api/v1/ad-test/banks/moca-8.3-mandarin/assets/tts-audio";

function readLabel(payload: Record<string, unknown>) {
  return typeof payload.label === "string" ? payload.label : "";
}

function getPromptText(payload: Record<string, unknown>) {
  const files = Array.isArray(payload.files) ? payload.files : [];
  if (files.includes("09-abstraction-example-correct.mp3")) return "对的，它们都是水果。";
  if (files.includes("09-abstraction-hint.mp3")) return "告诉我这些东西属于另外哪个类别。";
  if (files.includes("09-abstraction-example-reveal.mp3")) return "它们也都是水果，对吧。";
  const label = readLabel(payload);
  return label ? `请说明“${label.replace(/^题目\s*\d+：?/, "")}”属于哪一类。` : "请回答当前题目。";
}

export default function MocaAbstractionStage({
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
    onMocaUnitChange?.("9-practice");
  }, [onMocaUnitChange]);

  const realtimeTranscriptRef = useRef("");
  const realtimeStopRef = useRef<Promise<string> | null>(null);
  const realtimeAsr = useStreamAsr({
    stage: 9,
    onTranscript: (text) => {
      realtimeTranscriptRef.current = text.trim();
    },
  });

  const startRealtimeAsr = useCallback(
    (stream: MediaStream) => {
      realtimeTranscriptRef.current = "";
      realtimeStopRef.current = null;
      const asrStream = new MediaStream(stream.getTracks().map((track) => track.clone()));
      void realtimeAsr.start(asrStream);
    },
    [realtimeAsr.start]
  );

  const stopRealtimeAsr = useCallback(() => {
    realtimeStopRef.current = realtimeAsr.stop().then((text) => {
      const normalized = text.trim();
      if (normalized) realtimeTranscriptRef.current = normalized;
      return normalized;
    });
  }, [realtimeAsr.stop]);

  const getRealtimeTranscript = useCallback(async () => {
    const finalText = await realtimeStopRef.current;
    return finalText || realtimeTranscriptRef.current;
  }, []);

  const handleTaskComplete = useCallback(
    () => {
      onAudioReady(new Blob([], { type: "audio/webm" }), {
        shouldAdvanceStage: true,
        advanceImmediately: true,
        skipAudioUpload: true,
      });
    },
    [onAudioReady]
  );

  const runtime = useSseDrivenMocaStage({
    disabled,
    streamPath: "/api/v1/ad-test/abstraction/stream",
    streamTicketPath: "/api/v1/ad-test/abstraction/stream-ticket",
    resumePath: "/api/v1/ad-test/abstraction/resume",
    initPath: "/api/v1/ad-test/abstraction/init",
    submitPath: "/api/v1/ad-test/abstraction/respond",
    audioDonePath: "/api/v1/ad-test/abstraction/audio-done",
    stopPath: "/api/v1/ad-test/abstraction/stop",
    audioFileName: `stage${stage}-abstraction.webm`,
    useAuthorizationHeader: true,
    defaultTimeoutSeconds: 30,
    recorderOptions: { autoStopOnSilence: false },
    getAudioUrl: (file) => `${AUDIO_BASE}/${file}`,
    initialAudioFiles: ["09-abstraction-question-1.mp3"],
    onRecordingStateChange,
    onRecorderStreamStart: startRealtimeAsr,
    onRecorderStreamStop: stopRealtimeAsr,
    getRealtimeTranscript,
    realtimeTranscriptSource: true,
    uploadStatusText: "正在上传音频并识别...",
    emptyTranscriptText: "(timeout: no response)",
    transcriptUnavailableText: "转写结果暂不可用",
    onStartRecording: (payload) => {
      const unitId = mapStage9PayloadToMocaUnitId(payload);
      if (unitId) onMocaUnitChange?.(unitId);
    },
    onPlayAudio: (payload) => {
      const unitId = mapStage9PayloadToMocaUnitId(payload);
      if (unitId) onMocaUnitChange?.(unitId);
      onLlmDialogueEntry?.({ stage: 9, speaker: "examiner", content: getPromptText(payload) });
    },
    onTranscript: (transcript) => {
      onLlmDialogueEntry?.({ stage: 9, speaker: "participant", content: transcript });
    },
    onTaskComplete: () => {
      onLlmDialogueEntry?.({ stage: 9, speaker: "system", content: "本题作答已结束。" });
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
        ) : runtime.submissionError ? (
          <MocaFamilyActionButton
            label="恢复当前题目"
            onClick={() => void runtime.submitCurrent()}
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
          status={runtime.phase === "listening" ? realtimeAsr.status : runtime.transcriptStatus}
          inputLevel={
            runtime.phase === "listening"
              ? realtimeAsr.debug.inputRms
              : runtime.recorder.inputLevel
          }
        />
      </div>
    </MocaStageFrame>
  );
}
