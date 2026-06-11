import { useEffect, useMemo, useRef } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import type { TestStage } from "@features/ad-test/types/adTest";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import {
  MOCA_SIMPLE_RECORD_STAGE_CONFIG,
  MOCA_TOTAL_STAGES,
} from "@features/ad-test/components/moca/mocaStageConfig";
import { stopTransientAudioPlayback } from "@shared/audio/transientAudio";

type MocaSimpleVoiceStageProps = {
  stage: TestStage;
  title: string;
  description: string;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (
    blob: Blob,
    options?: { shouldAdvanceStage?: boolean; advanceImmediately?: boolean }
  ) => void;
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
  cards = [],
  maxSeconds,
  buttonLabel,
  autoAdvanceOnRecording = true,
  onStageComplete,
  completeButtonLabel,
}: MocaSimpleVoiceStageProps) {
  const stageOrder = useMemo(
    () =>
      Object.keys(MOCA_SIMPLE_RECORD_STAGE_CONFIG)
        .map((value) => Number(value))
        .sort((left, right) => left - right),
    []
  );
  const currentOrderIndex = Math.max(0, stageOrder.indexOf(stage));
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
      {buttonLabel ? (
        <div className="text-center text-sm font-medium text-slate-500">
          {buttonLabel}
        </div>
      ) : null}
      <VoiceRecordButton
        onRecordingComplete={(audioBlob) => {
          stopTransientAudioPlayback();
          cancelFlow();
          onAudioReady(audioBlob, {
            shouldAdvanceStage: autoAdvanceOnRecording,
            advanceImmediately: autoAdvanceOnRecording,
          });
        }}
        maxSeconds={maxSeconds}
        showCountdown={typeof maxSeconds === "number" && maxSeconds > 0}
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
          {completeButtonLabel || "完成本题"}
        </button>
      ) : null}
    </div>
  );

  if (stage === 11) {
    return (
      <section className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-4 py-3">
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <p className="text-2xl font-medium text-slate-700">仔细倾听语音提示后作答</p>
        </div>
        <div className="mt-auto">{footer}</div>
      </section>
    );
  }

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      headerAside={
        <div className="rounded-full border border-slate-200 bg-white px-5 py-3 text-lg font-semibold text-slate-700 shadow-sm">
          {currentOrderIndex + 1} / {stageOrder.length}
        </div>
      }
      footer={footer}
    >
      {cards.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-3">
          {cards.map((card) => (
            <div
              key={card}
              className="rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base font-medium text-slate-700 shadow-sm"
            >
              {card}
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col rounded-[1.75rem] border border-slate-200 bg-slate-50 p-6">
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-md rounded-[1.75rem] bg-white px-6 py-5 shadow-sm">
            <div className="text-2xl font-semibold text-slate-800">指导语音</div>
            <p className="mt-2 text-base text-slate-500">认真倾听指导语后作答。</p>
          </div>
        </div>
      </div>
    </MocaStageFrame>
  );
}
