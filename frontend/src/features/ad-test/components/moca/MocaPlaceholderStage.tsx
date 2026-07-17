import { useEffect, useMemo, useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import { useRealtimeAsrRecorderBridge } from "@features/ad-test/hooks/useRealtimeAsrRecorderBridge";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaPromptGuideCard from "@features/ad-test/components/moca/MocaPromptGuideCard";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import type {
  AdTestAudioReadyHandler,
  TestBattery,
  TestStage,
} from "@features/ad-test/types/adTest";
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
  onAudioReady: AdTestAudioReadyHandler;
  onStageComplete: () => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  onMocaUnitChange?: (unitId: string) => void;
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
  onMocaUnitChange,
  twoTrials = false,
  disabled = false,
}: MocaPlaceholderStageProps) {
  const [trialIndex, setTrialIndex] = useState(0);
  const onStageCompleteRef = useRef(onStageComplete);
  onStageCompleteRef.current = onStageComplete;
  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();
  const realtimeAsr = useRealtimeAsrRecorderBridge(stage);

  useEffect(() => {
    if (!twoTrials) return;
    const activeTrialIndex = Math.min(trialIndex, 1);
    onMocaUnitChange?.(`5-memory-${activeTrialIndex + 1}`);
  }, [onMocaUnitChange, trialIndex, twoTrials]);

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
      onSequenceEnd:
        trialIndex === 2 ? () => onStageCompleteRef.current() : undefined,
    });

    return cancelFlow;
  }, [cancelFlow, startFlow, trialIndex, trialSequence, twoTrials]);

  useEffect(() => subscribeTransientAudioStop(cancelFlow), [cancelFlow]);

  async function handleRecordingComplete(audioBlob: Blob) {
    stopTransientAudioPlayback();
    cancelFlow();
    if (!twoTrials) {
      await onAudioReady(audioBlob, {
        shouldAdvanceStage: true,
        transcriptText: realtimeAsr.getRealtimeTranscript(),
        transcriptSource: "sauc_realtime",
      });
      return;
    }
    await onAudioReady(audioBlob, {
      shouldAdvanceStage: false,
      advanceImmediately: true,
      transcriptText: realtimeAsr.getRealtimeTranscript(),
      transcriptSource: "sauc_realtime",
    });
    setTrialIndex((prev) => prev + 1);
  }

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      compact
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
            onRecorderStreamStart={realtimeAsr.onRecorderStreamStart}
            onRecorderStreamStop={realtimeAsr.onRecorderStreamStop}
          />
        ) : null
      }
    >
      <MocaPromptGuideCard isPromptPlaying={isPromptBusy} />
    </MocaStageFrame>
  );
}
