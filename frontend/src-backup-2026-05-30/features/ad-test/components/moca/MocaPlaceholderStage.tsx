import { useEffect, useMemo, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import type { TestBattery, TestStage } from "@features/ad-test/types/adTest";
import {
  subscribeTransientAudioStop,
  stopTransientAudioPlayback,
} from "@shared/audio/transientAudio";

type MocaPlaceholderStageProps = {
  battery: TestBattery;
  stage: TestStage;
  title: string;
  description: string;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (
    blob: Blob,
    options?: { shouldAdvanceStage?: boolean; advanceImmediately?: boolean }
  ) => void;
  onStageComplete: () => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  twoTrials?: boolean;
  disabled?: boolean;
};

export default function MocaPlaceholderStage({
  battery,
  stage,
  title,
  description,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onStageComplete,
  onRecordingStateChange,
  twoTrials = false,
  disabled = false,
}: MocaPlaceholderStageProps) {
  const [trialIndex, setTrialIndex] = useState(0);
  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();

  const trialSequence = useMemo(() => {
    if (!twoTrials) return [];
    if (trialIndex === 0) {
      return [
        {
          audioUrl: getAssessmentBankAssetUrl(battery, "tts-audio/05-memory-round-1.mp3"),
          delayMs: 150,
        },
        {
          audioUrl: getAssessmentBankAssetUrl(
            battery,
            "tts-audio/05-memory-word-list-round-1.mp3"
          ),
          delayMs: 200,
        },
      ];
    }
    if (trialIndex === 1) {
      return [
        {
          audioUrl: getAssessmentBankAssetUrl(battery, "tts-audio/05-memory-round-2.mp3"),
          delayMs: 150,
        },
        {
          audioUrl: getAssessmentBankAssetUrl(
            battery,
            "tts-audio/05-memory-word-list-round-1.mp3"
          ),
          delayMs: 200,
        },
      ];
    }
    return [
      {
        audioUrl: getAssessmentBankAssetUrl(
          battery,
          "tts-audio/05-memory-delay-reminder.mp3"
        ),
        delayMs: 300,
      },
    ];
  }, [battery, trialIndex, twoTrials]);

  useEffect(() => {
    if (!autoPlayAudioUrl.trim()) return;
    onAutoPlayHandled();
  }, [autoPlayAudioUrl, onAutoPlayHandled]);

  useEffect(() => {
    if (!twoTrials) return;
    const urls = [
      getAssessmentBankAssetUrl(battery, "tts-audio/05-memory-round-1.mp3"),
      getAssessmentBankAssetUrl(battery, "tts-audio/05-memory-word-list-round-1.mp3"),
      getAssessmentBankAssetUrl(battery, "tts-audio/05-memory-round-2.mp3"),
      getAssessmentBankAssetUrl(battery, "tts-audio/05-memory-delay-reminder.mp3"),
    ];
    for (const url of urls) {
      fetch(url).catch(() => {});
    }
  }, [battery, twoTrials]);

  useEffect(() => {
    if (!twoTrials) return;
    if (trialSequence.length === 0) return;

    startFlow(trialSequence, {
      autoStartRecordingOnEnd: trialIndex < 2,
      onSequenceEnd: trialIndex === 2 ? onStageComplete : undefined,
    });

    return cancelFlow;
  }, [cancelFlow, onStageComplete, startFlow, trialIndex, trialSequence, twoTrials]);

  useEffect(() => subscribeTransientAudioStop(cancelFlow), [cancelFlow]);

  function handleRecordingComplete(audioBlob: Blob) {
    stopTransientAudioPlayback();
    cancelFlow();
    if (!twoTrials) {
      onAudioReady(audioBlob, { shouldAdvanceStage: true });
      return;
    }
    onAudioReady(audioBlob, {
      shouldAdvanceStage: false,
      advanceImmediately: true,
    });
    setTrialIndex((prev) => prev + 1);
  }

  const trialLabels = ["第 1 次测试", "第 2 次测试", "测试结束"];
  const trialDescriptions = [
    "请重复您听到的词语",
    "请再一次重复您听到的词语",
    "请记住这些词，测试最后会再问您",
  ];

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        trialIndex < 2 ? (
          <VoiceRecordButton
            onRecordingComplete={handleRecordingComplete}
            onRecordingStateChange={onRecordingStateChange}
            disabled={disabled || isPromptBusy}
            autoStopOnSilence={false}
            autoStart
            autoStartTrigger={autoStartCount}
            variant="wechatTap"
          />
        ) : null
      }
    >
      <div className="flex min-h-[30vh] flex-col items-center justify-center gap-3">
        {twoTrials ? (
          <>
            <p className="text-[28px] font-bold leading-snug text-slate-800">
              {trialLabels[trialIndex]}
            </p>
            <p className="text-2xl font-medium leading-relaxed text-slate-700">
              {isPromptBusy ? "正在播放指导语，请仔细听..." : trialDescriptions[trialIndex]}
            </p>
          </>
        ) : (
          <p className="text-2xl font-medium text-slate-700">请听指导语后开始回答</p>
        )}
      </div>
    </MocaStageFrame>
  );
}
