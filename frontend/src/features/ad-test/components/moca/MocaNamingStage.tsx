import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import type {
  AdTestAudioReadyHandler,
  TestBattery,
  TestStage,
} from "@features/ad-test/types/adTest";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import {
  MOCA_NAMING_ITEMS,
  MOCA_TOTAL_STAGES,
} from "@features/ad-test/components/moca/mocaStageConfig";
import {
  registerMocaNavigationDiscardHandler,
  subscribeTransientAudioStop,
  stopTransientAudioPlayback,
} from "@shared/audio/transientAudio";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import { preheatAudioUrl } from "@shared/audio/preheatedAudio";
import { useRealtimeAsrRecorderBridge } from "@features/ad-test/hooks/useRealtimeAsrRecorderBridge";

const NAMING_ITEM_INITIAL_PROMPT_DELAY_MS = 400;
const NAMING_ITEM_FOLLOWUP_PROMPT_DELAY_MS = 700;

type MocaNamingStageProps = {
  battery: TestBattery;
  stage: TestStage;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: AdTestAudioReadyHandler;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  onMocaUnitChange?: (unitId: string) => void;
  disabled?: boolean;
};

export default function MocaNamingStage({
  battery,
  stage,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  onMocaUnitChange,
  disabled = false,
}: MocaNamingStageProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPreparingPrompt, setIsPreparingPrompt] = useState(false);
  const imagePromiseRef = useRef<Map<string, Promise<void>>>(new Map());
  const playbackTokenRef = useRef(0);
  const promptDelayTimerRef = useRef<number | null>(null);
  const promptDelayResolveRef = useRef<(() => void) | null>(null);
  const currentItem = useMemo(() => MOCA_NAMING_ITEMS[currentIndex], [currentIndex]);
  const imageSrc = getAssessmentBankAssetUrl(battery, currentItem.assetPath);

  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();
  const realtimeAsr = useRealtimeAsrRecorderBridge(stage);

  const clearPromptDelayTimer = useCallback(() => {
    if (promptDelayTimerRef.current !== null) {
      window.clearTimeout(promptDelayTimerRef.current);
      promptDelayTimerRef.current = null;
    }
    const resolve = promptDelayResolveRef.current;
    promptDelayResolveRef.current = null;
    resolve?.();
  }, []);

  useEffect(() => {
    onMocaUnitChange?.(`4-naming-${currentIndex + 1}`);
  }, [currentIndex, onMocaUnitChange]);

  function ensurePreloadedImage(url: string) {
    const existing = imagePromiseRef.current.get(url);
    if (existing) return existing;

    const pending = new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(`Failed to preload naming image: ${url}`));
      image.src = url;
    });

    imagePromiseRef.current.set(url, pending);
    return pending;
  }

  // Preload all naming images on mount
  useEffect(() => {
    const imagePromises = imagePromiseRef.current;
    for (const item of MOCA_NAMING_ITEMS) {
      void ensurePreloadedImage(
        getAssessmentBankAssetUrl(battery, item.assetPath)
      ).catch(() => {});
    }
    return () => {
      imagePromises.clear();
    };
  }, [battery]);

  useEffect(() => {
    if (!autoPlayAudioUrl.trim()) return;
    onAutoPlayHandled();
  }, [autoPlayAudioUrl, onAutoPlayHandled]);

  // Play naming item audio via exclusiveAudio when currentIndex or battery changes
  useEffect(() => {
    const audioUrl = getAssessmentBankAssetUrl(battery, currentItem.audioAssetName);
    const playbackToken = ++playbackTokenRef.current;
    let cancelled = false;
    const promptDelayMs =
      currentIndex === 0
        ? NAMING_ITEM_INITIAL_PROMPT_DELAY_MS
        : NAMING_ITEM_FOLLOWUP_PROMPT_DELAY_MS;

    queueMicrotask(() => {
      if (!cancelled) setIsPreparingPrompt(true);
    });

    void (async () => {
      try {
        await ensurePreloadedImage(imageSrc);
        if (cancelled || playbackTokenRef.current !== playbackToken) return;
        await preheatAudioUrl(audioUrl).catch(() => {});
        if (cancelled || playbackTokenRef.current !== playbackToken) return;
        setIsPreparingPrompt(false);

        // Give the previous recording/playback pipeline more time to settle
        // before short follow-up prompts like naming-2 start speaking.
        await new Promise<void>((resolve) => {
          clearPromptDelayTimer();
          promptDelayResolveRef.current = resolve;
          promptDelayTimerRef.current = window.setTimeout(() => {
            promptDelayTimerRef.current = null;
            promptDelayResolveRef.current = null;
            resolve();
          }, promptDelayMs);
        });
        if (cancelled || playbackTokenRef.current !== playbackToken) return;

        startFlow(
          [{ audioUrl }],
          { autoStartRecordingOnEnd: true }
        );
      } catch (error) {
        if (!cancelled) {
          setIsPreparingPrompt(false);
          console.warn("[NamingStage] preload failed:", error);
        }
      }
    })();

    return () => {
      cancelled = true;
      clearPromptDelayTimer();
    };
  }, [
    battery,
    clearPromptDelayTimer,
    currentIndex,
    currentItem.audioAssetName,
    imageSrc,
    startFlow,
  ]);

  // Subscribe to transient audio stop (e.g., stage transition)
  useEffect(
    () =>
      subscribeTransientAudioStop(() => {
        playbackTokenRef.current += 1;
        clearPromptDelayTimer();
        cancelFlow();
        setIsPreparingPrompt(false);
      }),
    [cancelFlow, clearPromptDelayTimer]
  );

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerMocaNavigationDiscardHandler(() => {
      playbackTokenRef.current += 1;
      clearPromptDelayTimer();
      cancelFlow();
      setIsPreparingPrompt(false);
    });
  }, [cancelFlow, clearPromptDelayTimer]);

  async function handleRecordingComplete(audioBlob: Blob) {
    const isLastItem = currentIndex >= MOCA_NAMING_ITEMS.length - 1;
    stopTransientAudioPlayback();
    playbackTokenRef.current += 1;
    cancelFlow();
    await onAudioReady(audioBlob, {
      shouldAdvanceStage: isLastItem,
      advanceImmediately: true,
      _submissionMeta: {
        order: currentIndex + 1,
        itemLabel: currentItem.label,
        stageKind: "moca_naming",
      },
      transcriptText: realtimeAsr.getRealtimeTranscript(),
      transcriptSource: "sauc_realtime",
    });
    if (!isLastItem) {
      setCurrentIndex((index) => index + 1);
    }
  }

  return (
    <MocaStageFrame
      stage={stage}
      title="命名"
      totalStages={MOCA_TOTAL_STAGES}
      description="依次看 3 张动物图，说出对应名称。"
      compact
      footer={
        <VoiceRecordButton
          onRecordingComplete={handleRecordingComplete}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled || isPreparingPrompt || isPromptBusy}
          autoStopOnSilence={false}
            autoStart
            autoStartTrigger={autoStartCount}
            variant="wechatTap"
            onRecorderStreamStart={realtimeAsr.onRecorderStreamStart}
            onRecorderStreamStop={realtimeAsr.onRecorderStreamStop}
          />
      }
    >
      <div className="flex items-center justify-center">
        <div className="w-full max-w-5xl overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-sm">
          <div className="flex h-[min(48vh,40rem)] min-h-[16rem] items-center justify-center p-5">
            <img
              key={imageSrc}
              src={imageSrc}
              alt=""
              className="max-h-full max-w-full object-contain"
            />
          </div>
        </div>
      </div>
    </MocaStageFrame>
  );
}
