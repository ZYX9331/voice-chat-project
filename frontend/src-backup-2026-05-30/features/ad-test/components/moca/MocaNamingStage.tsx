import { useEffect, useMemo, useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import type { TestBattery, TestStage } from "@features/ad-test/types/adTest";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import {
  MOCA_NAMING_ITEMS,
  MOCA_TOTAL_STAGES,
} from "@features/ad-test/components/moca/mocaStageConfig";
import {
  subscribeTransientAudioStop,
  stopTransientAudioPlayback,
} from "@shared/audio/transientAudio";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";

const NAMING_ITEM_PROMPT_DELAY_MS = 400;

type MocaNamingStageProps = {
  battery: TestBattery;
  stage: TestStage;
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
};

export default function MocaNamingStage({
  battery,
  stage,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: MocaNamingStageProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPreparingPrompt, setIsPreparingPrompt] = useState(false);
  const imagePromiseRef = useRef<Map<string, Promise<void>>>(new Map());
  const playbackTokenRef = useRef(0);
  const currentItem = useMemo(() => MOCA_NAMING_ITEMS[currentIndex], [currentIndex]);
  const imageSrc = getAssessmentBankAssetUrl(battery, currentItem.assetPath);

  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();
  const startFlowRef = useRef(startFlow);
  startFlowRef.current = startFlow;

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
    for (const item of MOCA_NAMING_ITEMS) {
      void ensurePreloadedImage(
        getAssessmentBankAssetUrl(battery, item.assetPath)
      ).catch(() => {});
    }
    return () => {
      imagePromiseRef.current.clear();
    };
  }, [battery]);

  const onAutoPlayHandledRef = useRef(onAutoPlayHandled);
  onAutoPlayHandledRef.current = onAutoPlayHandled;

  // Consume autoPlayAudioUrl (stage intro handled by AdTestPage)
  // Using ref to avoid re-running on every AdTestPage render
  useEffect(() => {
    if (!autoPlayAudioUrl.trim()) return;
    onAutoPlayHandledRef.current();
  }, [autoPlayAudioUrl]);

  // Play naming item audio via exclusiveAudio when currentIndex or battery changes
  useEffect(() => {
    const audioUrl = getAssessmentBankAssetUrl(battery, currentItem.audioAssetName);
    const playbackToken = ++playbackTokenRef.current;
    let cancelled = false;

    setIsPreparingPrompt(true);

    void (async () => {
      try {
        await ensurePreloadedImage(imageSrc);
        if (cancelled || playbackTokenRef.current !== playbackToken) return;
        setIsPreparingPrompt(false);

        // Delay before playing audio prompt
        await new Promise<void>((resolve) => {
          setTimeout(resolve, NAMING_ITEM_PROMPT_DELAY_MS);
        });
        if (cancelled || playbackTokenRef.current !== playbackToken) return;

        startFlowRef.current(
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
    };
  }, [battery, currentItem.audioAssetName, imageSrc]);

  // Subscribe to transient audio stop (e.g., stage transition)
  useEffect(
    () =>
      subscribeTransientAudioStop(() => {
        playbackTokenRef.current += 1;
        cancelFlow();
        setIsPreparingPrompt(false);
      }),
    [cancelFlow]
  );

  function handleRecordingComplete(audioBlob: Blob) {
    const isLastItem = currentIndex >= MOCA_NAMING_ITEMS.length - 1;
    stopTransientAudioPlayback();
    playbackTokenRef.current += 1;
    cancelFlow();
    onAudioReady(audioBlob, {
      shouldAdvanceStage: isLastItem,
      advanceImmediately: true,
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
      footer={
        <VoiceRecordButton
          onRecordingComplete={handleRecordingComplete}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled || isPreparingPrompt || isPromptBusy}
          autoStopOnSilence={false}
          autoStart
          autoStartTrigger={autoStartCount}
          variant="wechatTap"
        />
      }
    >
      <div className="flex items-center justify-center">
        <div className="w-full max-w-2xl overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-sm">
          <div className="flex h-[min(50vh,calc(100vh-24rem))] min-h-[16rem] items-center justify-center p-5">
            <img
              key={imageSrc}
              src={imageSrc}
              alt={currentItem.label}
              className="max-h-full max-w-full object-contain"
            />
          </div>
        </div>
      </div>
    </MocaStageFrame>
  );
}
