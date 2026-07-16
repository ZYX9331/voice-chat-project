import { useEffect, useRef } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import type {
  AdTestAudioReadyHandler,
  TestStage,
} from "@features/ad-test/types/adTest";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { stopTransientAudioPlayback } from "@shared/audio/transientAudio";

type MocaSimpleVoiceStageProps = {
  stage: TestStage;
  title: string;
  description: string;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: AdTestAudioReadyHandler;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  disabled?: boolean;
  cards?: string[];
  maxSeconds?: number;
  buttonLabel?: string;
  autoAdvanceOnRecording?: boolean;
  onStageComplete?: () => void;
  completeButtonLabel?: string;
};

export default function MocaSimpleVoiceStage({
  stage,
  title,
  description,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
  maxSeconds,
  autoAdvanceOnRecording = true,
  onStageComplete,
}: MocaSimpleVoiceStageProps) {
  const lastAutoPlayRef = useRef("");
  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();

  useEffect(() => {
    const target = (autoPlayAudioUrl || "").trim();
    if (!target || target === lastAutoPlayRef.current) return;
    lastAutoPlayRef.current = target;

    startFlow([{ audioUrl: target }], {
      autoStartRecordingOnEnd: true,
      onSequenceStart: onAutoPlayHandled,
      onSequenceError: onAutoPlayHandled,
    });
  }, [autoPlayAudioUrl, onAutoPlayHandled, startFlow]);

  useEffect(() => cancelFlow, [cancelFlow]);

  const footer = (
    <div className="space-y-4">
      <VoiceRecordButton
        onRecordingComplete={async (audioBlob) => {
          stopTransientAudioPlayback();
          cancelFlow();
          await onAudioReady(audioBlob, {
            shouldAdvanceStage: autoAdvanceOnRecording,
            advanceImmediately: autoAdvanceOnRecording,
          });
        }}
        maxSeconds={maxSeconds}
        showCountdown={false}
        onRecordingStateChange={onRecordingStateChange}
        disabled={disabled || isPromptBusy}
        autoStopOnSilence={false}
        autoStart
        autoStartTrigger={autoStartCount}
        variant="wechatTap"
      />
      {!autoAdvanceOnRecording && onStageComplete ? (
        <button
          type="button"
          onClick={() => {
            stopTransientAudioPlayback();
            cancelFlow();
            onStageComplete();
          }}
          className="mx-auto flex h-14 w-full max-w-2xl items-center justify-center rounded-full border border-slate-300 bg-white px-6 text-base font-semibold text-slate-700 shadow-sm hover:border-slate-400 hover:bg-slate-50"
          disabled={disabled || isPromptBusy}
        >
          完成
        </button>
      ) : null}
    </div>
  );

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={footer}
    >
      <div className="min-h-0 flex-1" aria-live="polite" />
    </MocaStageFrame>
  );
}
