import { useEffect } from "react";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import MocaLateStageOperatorFeedback from "@features/ad-test/components/moca/MocaLateStageOperatorFeedback";
import MocaPromptGuideCard from "@features/ad-test/components/moca/MocaPromptGuideCard";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useRealtimeAsrTask } from "@features/ad-test/hooks/useRealtimeAsrTask";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import type { LlmDialogueEntryInput } from "@features/ad-test/types/llmDialogue";

type Props = {
  stage: TestStage;
  title: string;
  description: string;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: AdTestAudioReadyOptions) => void;
  onRecordingStateChange?: (s: { isRecording: boolean; secondsLeft: number | null }) => void;
  disabled?: boolean;
  onLlmDialogueEntry?: (entry: LlmDialogueEntryInput) => void;
  onMocaUnitChange?: (unitId: string) => void;
};

export default function MocaFluencyStage({
  stage,
  title,
  description,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
  onLlmDialogueEntry,
  onMocaUnitChange,
}: Props) {
  useEffect(() => {
    onMocaUnitChange?.("8-fluency");
  }, [onMocaUnitChange]);

  const runtime = useRealtimeAsrTask({
    stage,
    disabled,
    autoPlayAudioUrl,
    onAutoPlayHandled,
    onAudioReady,
    onRecordingStateChange,
    onLlmDialogueEntry,
  });

  const phase = runtime.phase;

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      compact
      description={description}
      footer={
        runtime.promptPlaybackError && phase === "counting" ? (
          <MocaFamilyActionButton
            label="重播"
            onClick={() => runtime.replayPromptAudio()}
            disabled={disabled}
          />
        ) : phase === "ready" && runtime.introPlaybackFailed ? (
          <MocaFamilyActionButton
            label="重播"
            onClick={() => runtime.replayIntroPrompt()}
            disabled={disabled || runtime.isPromptBusy}
          />
        ) : phase !== "finished" ? (
          <MocaFamilyActionButton
            label="我说完了"
            onClick={phase === "counting" ? () => void runtime.submitEarly("manual_stop") : undefined}
            disabled={disabled || phase !== "counting"}
            active={phase === "counting"}
          />
        ) : null
      }
    >
      <div className="moca-late-stage-content">
        <MocaPromptGuideCard isPromptPlaying={runtime.isPromptBusy} />
        <MocaLateStageOperatorFeedback
          status={runtime.asr.status}
          inputLevel={runtime.asr.debug.inputRms}
        />
      </div>
    </MocaStageFrame>
  );
}
