import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import {
  getAssessmentBankAssetUrl,
  reportClick,
} from "@features/ad-test/api/adTestApi";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import type { MocaMultiStep } from "@features/ad-test/components/moca/mocaStageConfig";
import type {
  AdTestAudioReadyHandler,
  TestBattery,
  TestStage,
} from "@features/ad-test/types/adTest";
import {
  registerMocaNavigationDiscardHandler,
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
  subscribeTransientAudioStop,
  stopTransientAudioPlayback,
} from "@shared/audio/transientAudio";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import { useStreamAsr } from "@shared/asr/useStreamAsr";
import { useSerialRawRecorder } from "@features/ad-test/hooks/useSerialRawRecorder";
import { useRealtimeAsrRecorderBridge } from "@features/ad-test/hooks/useRealtimeAsrRecorderBridge";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import {
  classifySerialSevensText,
  extractSerialSevensNumbers,
} from "@features/ad-test/utils/serialSevensClassifier";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import MocaLateStageOperatorFeedback from "@features/ad-test/components/moca/MocaLateStageOperatorFeedback";
import MocaPromptGuideCard from "@features/ad-test/components/moca/MocaPromptGuideCard";
import { getSerialSevensRecordingGate } from "@features/ad-test/components/moca/serialSevensRecordingGate";

const SERIAL_SEVENS_TARGET_COUNT = 5;
const SERIAL_SEVENS_SILENCE_NOTICE_MS = 10_000;
type SerialStopReason = "manual_stop" | "complete" | "give_up";

type MocaMultiStepStageProps = {
  battery: TestBattery;
  stage: TestStage;
  title: string;
  description: string;
  steps: MocaMultiStep[];
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: AdTestAudioReadyHandler;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  onMocaUnitChange?: (unitId: string) => void;
  disabled?: boolean;
  serialSevensDirective?: {
    token: number;
    action: "replay_guidance" | "continue_listening" | "complete" | "give_up";
    heardNumbers: number[];
    transcript: string;
  } | null;
};

export default function MocaMultiStepStage({
  battery,
  stage,
  title,
  steps,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  onMocaUnitChange,
  disabled = false,
  serialSevensDirective,
}: MocaMultiStepStageProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [isWaitingNext, setIsWaitingNext] = useState(false);
  const [tapFlash, setTapFlash] = useState(false);
  const [isClickStepActive, setIsClickStepActive] = useState(false);
  const [isSubmittingStep, setIsSubmittingStep] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [promptPlaybackFailed, setPromptPlaybackFailed] = useState(false);
  const [serialRestartCount, setSerialRestartCount] = useState(0);
  const [serialRealtimeTranscript, setSerialRealtimeTranscript] = useState("");
  const [isDualRecording, setIsDualRecording] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sharedCaptureRef = useRef<MediaStream | null>(null);
  const stepAudioTimerRef = useRef<number[]>([]);
  const clickStartTimeRef = useRef<number>(0);
  const clickTimestampsRef = useRef<number[]>([]);
  const serialTimeoutRef = useRef<number | null>(null);
  const tapFlashTimerRef = useRef<number | null>(null);
  const clickRequestControllerRef = useRef<AbortController | null>(null);
  const serialTranscriptSegmentsRef = useRef<string[]>([]);
  const serialHeardNumbersRef = useRef<number[]>([]);
  const serialHintGivenRef = useRef(false);
  const serialActionLockRef = useRef(false);
  const serialPromptCompletionCountRef = useRef(0);
  const serialRestartCountRef = useRef(0);
  const isSerialSevensStepRef = useRef(false);
  const isDualRecordingRef = useRef(false);
  const transitionInProgressRef = useRef(false);
  const activityTokenRef = useRef(0);
  const stopCurrentAudioRef = useRef<() => void>(() => {});
  const stopDualRecordersRef = useRef<
    (stopReason?: string, awaitFinalTranscript?: boolean) => Promise<string>
  >(async () => "");
  const startDualRecordersRef = useRef<(activityToken: number) => Promise<void>>(async () => {});
  const playManagedAudioRef = useRef<
    (url: string, onEnd?: () => void, onPlaybackStarted?: () => void) => void
  >(() => {});
  const resetSerialRuntimeRef = useRef<() => void>(() => {});
  const handleClickCompleteRef = useRef<() => Promise<void>>(async () => {});
  const handleSerialSevensStopAndSubmitRef = useRef<
    (stopReason: SerialStopReason, shouldAdvanceStage: boolean, transcriptOverride?: string) => Promise<void>
  >(async () => {});
  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();
  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

  useEffect(() => {
    const unitId =
      stage === 6
        ? `6-attention-${stepIndex + 1}`
        : stage === 7
          ? `7-repetition-${stepIndex + 1}`
          : "";
    if (unitId) onMocaUnitChange?.(unitId);
  }, [onMocaUnitChange, stage, stepIndex]);

  const beginActivity = useCallback(() => {
    activityTokenRef.current += 1;
    return activityTokenRef.current;
  }, []);

  const isActivityCurrent = useCallback(
    (token: number) =>
      token === activityTokenRef.current && !transitionInProgressRef.current,
    []
  );

  function clearSerialTimeout() {
    if (serialTimeoutRef.current !== null) {
      window.clearTimeout(serialTimeoutRef.current);
      serialTimeoutRef.current = null;
    }
  }

  function showSerialSevensSilenceNotice() {
    if (serialActionLockRef.current) return;
    setErrorMessage("暂未识别到完整作答，请继续作答；完成后请点击“我说完了”。");
  }

  function resetSerialRuntime() {
    clearSerialTimeout();
    serialTranscriptSegmentsRef.current = [];
    serialHeardNumbersRef.current = [];
    serialHintGivenRef.current = false;
    serialActionLockRef.current = false;
  }

  function appendSerialTranscriptSegment(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const segments = serialTranscriptSegmentsRef.current;
    if (segments.length === 0) {
      segments.push(trimmed);
      return;
    }
    segments[segments.length - 1] = trimmed;
  }

  function buildCombinedSerialTranscript(currentText: string) {
    const segments = [...serialTranscriptSegmentsRef.current];
    const trimmed = currentText.trim();
    if (trimmed && segments[segments.length - 1] !== trimmed) {
      segments.push(trimmed);
    }
    return segments.join(" ").trim();
  }

  function getCurrentSerialTranscript(fallbackText: string = "") {
    return (
      fallbackText.trim() ||
      streamRecorder.transcript.trim() ||
      streamRecorder.finalText.trim() ||
      serialRealtimeTranscript.trim()
    );
  }

  const streamRecorder = useStreamAsr({
    stage: 6,
    onTranscript: (text, isFinal) => {
      setSerialRealtimeTranscript(text);
      if (
        !isSerialSevensStepRef.current ||
        !isDualRecordingRef.current ||
        serialActionLockRef.current
      ) {
        return;
      }
      clearSerialTimeout();
      serialTimeoutRef.current = window.setTimeout(() => {
        showSerialSevensSilenceNotice();
      }, SERIAL_SEVENS_SILENCE_NOTICE_MS);

      if (!isFinal) {
        return;
      }

      const currentText = text.trim();
      appendSerialTranscriptSegment(currentText);
      const combinedTranscript = buildCombinedSerialTranscript(currentText);
      serialHeardNumbersRef.current = extractSerialSevensNumbers(
        combinedTranscript
      // Deduplicate repeated recognitions before counting accepted numbers.
      ).filter((v, i, arr) => arr.indexOf(v) === i)
        .slice(0, SERIAL_SEVENS_TARGET_COUNT);
      if (serialHeardNumbersRef.current.length >= SERIAL_SEVENS_TARGET_COUNT) {
        setErrorMessage("已识别到 5 个数字。确认作答结束后，请点击“我说完了”。");
        return;
      }

      const { classification } = classifySerialSevensText(currentText);
      if (classification === "give_up") {
        setErrorMessage("已识别到放弃作答。确认结束后，请点击“我说完了”。");
        return;
      }
      if (classification === "question" && !serialHintGivenRef.current) {
        serialHintGivenRef.current = true;
        void handleSerialSevensReplayGuidance(currentText);
      }
    },
  });
  const rawRecorder = useSerialRawRecorder();
  const voiceRealtimeAsr = useRealtimeAsrRecorderBridge(stage);
  const rawRecorderRef = useRef(rawRecorder);
  const prepareForNextStep = useCallback(async () => {
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    stopCurrentAudioRef.current();
    cancelFlow();
    clearSerialTimeout();
    await stopDualRecordersRef.current("stage_change");
    rawRecorder.clear();
  }, [cancelFlow, rawRecorder.clear]);

  const currentStep = steps[stepIndex]!;
  const isLastStep = stepIndex >= steps.length - 1;
  const isClickMode = currentStep.mode === "click";
  const isSerialSevensStep =
    stage === 6 &&
    !isClickMode &&
    currentStep.audioAssets.some((name) => name.includes("06-4-serial-sevens"));
  const isRealtimeAsrVoiceStep =
    stage === 6 && !isClickMode && !isSerialSevensStep;
  isSerialSevensStepRef.current = isSerialSevensStep;
  isDualRecordingRef.current = isDualRecording;
  const voiceSequence = useMemo(
    () =>
      currentStep.audioAssets.map((name, index) => ({
        audioUrl: getAssessmentBankAssetUrl(battery, name),
        delayMs: index === 0 ? 800 : 200,
      })),
    [battery, currentStep.audioAssets]
  );

  const startVoicePromptFlow = useCallback(
    (items = voiceSequence) => {
      setPromptPlaybackFailed(false);
      startFlow(items, {
        autoStartRecordingOnEnd: true,
        onSequenceStart: () => {
          setPromptPlaybackFailed(false);
          setErrorMessage("");
        },
        onSequenceError: () => {
          setPromptPlaybackFailed(true);
          setErrorMessage("引导音频未播放，请检查网络或音量后重播当前提示语。");
        },
        onSequenceEnd: () => {
          if (!isRealtimeAsrVoiceStep) return;
          void startDualRecordersRef.current(activityTokenRef.current);
        },
      });
    },
    [isRealtimeAsrVoiceStep, startFlow, voiceSequence]
  );

  const resolveUrl = useCallback(
    (assetName: string) => getAssessmentBankAssetUrl(battery, assetName),
    [battery]
  );

  function stopCurrentAudio() {
    if (!audioRef.current) return;
    audioRef.current.pause();
    audioRef.current.removeAttribute("src");
    audioRef.current.load();
    audioRef.current = null;
  }

  function playManagedAudio(
    url: string,
    onEnd?: () => void,
    onPlaybackStarted?: () => void
  ) {
    stopCurrentAudio();
    audioRef.current = null; // exclusiveAudio now owns the instance
    playExclusiveAudioUrl(url, {
      unlockAudio,
      stopOnDispose: false,
      onStarted: () => {
        dismissAudioAutoplayBlocked();
        setPromptPlaybackFailed(false);
        setErrorMessage("");
        onPlaybackStarted?.();
      },
      onEnded: () => { onEnd?.(); },
      onError: () => {
        notifyAudioAutoplayBlocked();
        setPromptPlaybackFailed(true);
        setErrorMessage("引导音频未播放，请检查网络或音量后重播当前提示语。");
      },
    });
  }

  // ===== 鍙岃矾褰曢煶鎺у埗 =====

  async function stopDualRecorders(
    stopReason: string = "manual_stop",
    awaitFinalTranscript = false
  ) {
    clearSerialTimeout();
    const finalTranscriptPromise = awaitFinalTranscript
      ? streamRecorder.stop()
      : (streamRecorder.abort(), Promise.resolve(""));
    await rawRecorder.stop(stopReason as Parameters<typeof rawRecorder.stop>[0]);
    const sharedCapture = sharedCaptureRef.current;
    if (sharedCapture) {
      sharedCapture?.getTracks().forEach((track) => track.stop());
      sharedCaptureRef.current = null;
    }
    setIsDualRecording(false);
    isDualRecordingRef.current = false;
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    return finalTranscriptPromise;
  }

  async function debugPauseRecording() {
    beginActivity();
    transitionInProgressRef.current = true;
    clearSerialTimeout();
    serialActionLockRef.current = true;
    clickRequestControllerRef.current?.abort();
    clickRequestControllerRef.current = null;
    if (tapFlashTimerRef.current !== null) {
      window.clearTimeout(tapFlashTimerRef.current);
      tapFlashTimerRef.current = null;
    }
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    stopTransientAudioPlayback();
    stopCurrentAudio();
    cancelFlow();
    streamRecorder.stop();
    streamRecorder.abort();
    await rawRecorder.stop("debug_pause");
    rawRecorder.clear();
    const sharedCapture = sharedCaptureRef.current;
    if (sharedCapture) {
      sharedCapture.getTracks().forEach((track) => track.stop());
      sharedCaptureRef.current = null;
    }
    setIsDualRecording(false);
    isDualRecordingRef.current = false;
    setIsSubmittingStep(false);
    setIsWaitingNext(false);
    setIsClickStepActive(false);
    setTapFlash(false);
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
  }

  async function startDualRecorders(activityToken: number) {
    await stopDualRecorders("restart");
    if (!isActivityCurrent(activityToken)) return;
    serialActionLockRef.current = false;
    serialTranscriptSegmentsRef.current.push("");
    setErrorMessage("");
    setSerialRealtimeTranscript("");
    try {
      const baseStream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: { ideal: 1 }, echoCancellation: { ideal: false }, noiseSuppression: { ideal: false }, autoGainControl: { ideal: true } },
      });
      if (!isActivityCurrent(activityToken)) {
        baseStream.getTracks().forEach((track) => track.stop());
        return;
      }
      sharedCaptureRef.current = baseStream;

      const asrStream = new MediaStream(baseStream.getTracks().map((track) => track.clone()));
      const rawStream = new MediaStream(baseStream.getTracks().map((track) => track.clone()));
      await streamRecorder.start(asrStream);
      await rawRecorder.start(rawStream);
      if (!isActivityCurrent(activityToken)) {
        asrStream.getTracks().forEach((track) => track.stop());
        rawStream.getTracks().forEach((track) => track.stop());
        await stopDualRecorders("stage_change");
        return;
      }
      setIsDualRecording(true);
      isDualRecordingRef.current = true;
      onRecordingStateChange?.({ isRecording: true, secondsLeft: null });
      if (isSerialSevensStep) {
        clearSerialTimeout();
        // Release action lock so the new recording session can process transcripts
        serialActionLockRef.current = false;
        serialTimeoutRef.current = window.setTimeout(() => {
          showSerialSevensSilenceNotice();
        }, SERIAL_SEVENS_SILENCE_NOTICE_MS);
      }
      return;
    } catch (err) {
      if (sharedCaptureRef.current) {
        sharedCaptureRef.current.getTracks().forEach((track) => track.stop());
        sharedCaptureRef.current = null;
      }
      setErrorMessage(`录音启动失败: ${err}`);
      return;
    }

  }

  useEffect(() => {
    if (!autoPlayAudioUrl.trim()) return;
    onAutoPlayHandled();
  }, [autoPlayAudioUrl, onAutoPlayHandled]);

  useEffect(() => {
    return subscribeDebugPauseRecording(() => {
      return debugPauseRecording();
    });
  });

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerMocaNavigationDiscardHandler(() => {
      return debugPauseRecording();
    });
  });

  useEffect(() => {
    let cancelled = false;
    const activityToken = beginActivity();
    transitionInProgressRef.current = false;
    clickTimestampsRef.current = [];
    queueMicrotask(() => {
      if (cancelled) return;
      setTapFlash(false);
      setIsClickStepActive(false);
      setIsWaitingNext(false);
      setIsSubmittingStep(false);
      setErrorMessage("");
      setPromptPlaybackFailed(false);
      setSerialRestartCount(0);
      setSerialRealtimeTranscript("");
      setIsDualRecording(false);
      isDualRecordingRef.current = false;
    });
    resetSerialRuntimeRef.current();

    void (async () => {
      await prepareForNextStep();
      if (cancelled || !isActivityCurrent(activityToken)) return;

      if (isClickMode) {
        const [introUrl, sequenceUrl] = currentStep.audioAssets.map((name) => resolveUrl(name));
        const playTimer = window.setTimeout(() => {
          if (cancelled || !isActivityCurrent(activityToken)) return;
          playManagedAudioRef.current(introUrl, () => {
            const seqTimer = window.setTimeout(() => {
              if (cancelled || !isActivityCurrent(activityToken)) return;
              playManagedAudioRef.current(sequenceUrl, () => {
                setIsClickStepActive(false);
                void handleClickCompleteRef.current();
              }, () => {
                if (cancelled || !isActivityCurrent(activityToken)) return;
                clickStartTimeRef.current = performance.now();
                setIsClickStepActive(true);
              });
            }, 200);
            stepAudioTimerRef.current.push(seqTimer);
          });
        }, 800);
        stepAudioTimerRef.current.push(playTimer);
        return;
      }

      startVoicePromptFlow();
    })();

    return () => {
      cancelled = true;
      stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
      stepAudioTimerRef.current = [];
      stopCurrentAudio();
    };
  }, [
    currentStep.audioAssets,
    beginActivity,
    isActivityCurrent,
    isClickMode,
    prepareForNextStep,
    resolveUrl,
    startVoicePromptFlow,
    stepIndex,
    voiceSequence,
  ]);

  useEffect(() => {
    return () => {
      beginActivity();
      transitionInProgressRef.current = true;
      clearSerialTimeout();
      clickRequestControllerRef.current?.abort();
      clickRequestControllerRef.current = null;
      if (tapFlashTimerRef.current !== null) {
        window.clearTimeout(tapFlashTimerRef.current);
        tapFlashTimerRef.current = null;
      }
      stopCurrentAudio();
      stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
      cancelFlow();
      void stopDualRecordersRef.current("unmount").finally(() => {
        rawRecorderRef.current.clear();
      });
    };
  }, [beginActivity, cancelFlow]);

  // ===== 绯荤粺鎵撴柇锛氬厛鍋滃綍闊筹紝鍐嶆挱绯荤粺闊抽 =====
  useEffect(() => {
    if (!serialSevensDirective || !isSerialSevensStep) return;
    if (transitionInProgressRef.current) return;
    const resetSubmittingUi = () => {
      queueMicrotask(() => {
        setIsSubmittingStep(false);
        setIsWaitingNext(false);
      });
    };
    queueMicrotask(() => {
      setSerialRealtimeTranscript((serialSevensDirective.transcript || "").trim());
    });
    serialHeardNumbersRef.current = Array.isArray(serialSevensDirective.heardNumbers)
      ? [...serialSevensDirective.heardNumbers]
      : [];

    if (serialSevensDirective.action === "complete") {
      resetSubmittingUi();
      queueMicrotask(() => {
        void stopDualRecordersRef.current("complete");
      });
      return;
    }
    if (serialSevensDirective.action === "give_up") {
      resetSubmittingUi();
      return;
    }
    resetSubmittingUi();

    if (serialSevensDirective.action === "replay_guidance") {
      serialActionLockRef.current = false;
      serialHintGivenRef.current = true;
      const activityToken = beginActivity();
      void (async () => {
        await stopDualRecordersRef.current("replay_guidance");
        if (!isActivityCurrent(activityToken)) return;
        stopTransientAudioPlayback();
        cancelFlow();
        startVoicePromptFlow();
      })();
      return;
    }
    if (serialSevensDirective.action === "continue_listening") {
      serialActionLockRef.current = false;
      queueMicrotask(() => {
        setSerialRestartCount((prev) => prev + 1);
      });
    }
  }, [
    beginActivity,
    cancelFlow,
    isActivityCurrent,
    isSerialSevensStep,
    serialSevensDirective,
    startVoicePromptFlow,
  ]);

  useEffect(() => {
    const gate = getSerialSevensRecordingGate({
      isSerialSevensStep,
      autoStartCount,
      serialRestartCount,
      previous: {
        promptCompletionCount: serialPromptCompletionCountRef.current,
        restartCount: serialRestartCountRef.current,
      },
    });
    serialPromptCompletionCountRef.current = gate.next.promptCompletionCount;
    serialRestartCountRef.current = gate.next.restartCount;
    if (!gate.shouldStart) return;
    if (transitionInProgressRef.current) return;
    const activityToken = beginActivity();
    void startDualRecordersRef.current(activityToken);
  }, [autoStartCount, beginActivity, isSerialSevensStep, serialRestartCount]);

  useEffect(
    () =>
      subscribeTransientAudioStop(() => {
        stopCurrentAudio();
        stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
        stepAudioTimerRef.current = [];
        cancelFlow();
      }),
    [cancelFlow]
  );

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      beginActivity();
      transitionInProgressRef.current = true;
      stopCurrentAudio();
      stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
      stepAudioTimerRef.current = [];
      cancelFlow();
      if (isDualRecording || streamRecorder.status === "recording") {
        await stopDualRecordersRef.current("stage_change");
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 0);
        });
      }
      rawRecorderRef.current.clear();
    });
  }, [beginActivity, cancelFlow, isDualRecording, streamRecorder.status]);

  function handleClickButton() {
    if (isSubmittingStep) return;
    const elapsed = (performance.now() - clickStartTimeRef.current) / 1000;
    clickTimestampsRef.current = [...clickTimestampsRef.current, elapsed];
    setTapFlash(true);
    if (tapFlashTimerRef.current !== null) {
      window.clearTimeout(tapFlashTimerRef.current);
    }
    tapFlashTimerRef.current = window.setTimeout(() => {
      tapFlashTimerRef.current = null;
      setTapFlash(false);
    }, 120);
  }

  async function handleClickComplete() {
    if (isSubmittingStep) return;
    const activityToken = activityTokenRef.current;

    stopTransientAudioPlayback();
    stopCurrentAudio();
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    setIsSubmittingStep(true);
    setErrorMessage("");

    const requestController = new AbortController();
    clickRequestControllerRef.current?.abort();
    clickRequestControllerRef.current = requestController;
    try {
      await reportClick({
        clicked: `moca_vigilance_ts:${clickTimestampsRef.current
          .map((value) => value.toFixed(3))
          .join(",")}`,
        stage,
      }, requestController.signal);
      if (!isActivityCurrent(activityToken)) return;
      setIsSubmittingStep(false);
      setIsWaitingNext(false);
      if (!isLastStep) {
        setStepIndex((prev) => prev + 1);
      }
    } catch (error) {
      if (!isActivityCurrent(activityToken) || requestController.signal.aborted) return;
      setIsSubmittingStep(false);
      setErrorMessage(error instanceof Error ? error.message : "点击结果提交失败，请重试。");
    } finally {
      if (clickRequestControllerRef.current === requestController) {
        clickRequestControllerRef.current = null;
      }
    }
  }

  /** 鍋滄鍙屽綍 + 鎻愪氦鐪熷疄闊抽锛氬厛 await stop锛堢瓑 onstop 灏惧寘钀藉湴锛夛紝鍐嶅彇 blob */
  async function handleSerialSevensReplayGuidance(currentText: string = "") {
    if (serialActionLockRef.current) return;
    const activityToken = beginActivity();
    serialActionLockRef.current = true;
    appendSerialTranscriptSegment(currentText);
    await stopDualRecorders("replay_guidance");
    if (!isActivityCurrent(activityToken)) return;
    stopTransientAudioPlayback();
    cancelFlow();
    startVoicePromptFlow();
  }

  async function handleSerialSevensStopAndSubmit(
    stopReason: SerialStopReason,
    shouldAdvanceStage: boolean,
    transcriptOverride: string = ""
  ) {
    if (serialActionLockRef.current) return;
    const activityToken = activityTokenRef.current;
    serialActionLockRef.current = true;
    const saucFinalTranscript = await stopDualRecorders(stopReason, true);
    if (!isActivityCurrent(activityToken)) {
      rawRecorder.clear();
      return;
    }
    const finalTranscript = getCurrentSerialTranscript(
      transcriptOverride || saucFinalTranscript
    );
    appendSerialTranscriptSegment(finalTranscript);
    const audioBlob = rawRecorder.getMergedBlob();
    const segmentMeta = rawRecorder.getSegmentsMeta();
    const combinedTranscript = buildCombinedSerialTranscript("");
    setSerialRealtimeTranscript(combinedTranscript || finalTranscript);
    rawRecorder.clear();
    await submitSerialSevensAudio(
      audioBlob,
      combinedTranscript,
      segmentMeta,
      shouldAdvanceStage
    );
  }

  async function handleDualRecordingStop() {
    await handleSerialSevensStopAndSubmit("manual_stop", true);
  }

  async function handleRealtimeVoiceStop() {
    if (!isDualRecording || isSubmittingStep) return;
    const activityToken = activityTokenRef.current;
    setIsSubmittingStep(true);
    const transcript = await stopDualRecorders("manual_stop", true);
    if (!isActivityCurrent(activityToken)) {
      rawRecorder.clear();
      return;
    }
    const audioBlob = rawRecorder.getMergedBlob();
    rawRecorder.clear();
    await handleRecordingComplete(audioBlob, transcript, "sauc_realtime");
  }

  async function submitSerialSevensAudio(
    audioBlob: Blob,
    streamText: string,
    segmentMeta: ReturnType<typeof rawRecorder.getSegmentsMeta>,
    shouldAdvanceStage: boolean
  ) {
    stopTransientAudioPlayback();
    stopCurrentAudio();
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    cancelFlow();
    setErrorMessage("");
    setIsSubmittingStep(true);
    setIsWaitingNext(true);

    await onAudioReady(audioBlob, {
      shouldAdvanceStage,
      advanceImmediately: shouldAdvanceStage,
      interactionMode: "serial_sevens",
      transcriptText: streamText || undefined,
      transcriptSource: "sauc_realtime",
      _segmentMeta: segmentMeta,
    });
  }

  async function handleRecordingComplete(
    audioBlob: Blob,
    transcriptText?: string,
    transcriptSource?: "sauc_realtime"
  ) {
    stopTransientAudioPlayback();
    stopCurrentAudio();
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    cancelFlow();
    setErrorMessage("");

    if (isLastStep) {
      await onAudioReady(audioBlob, {
        shouldAdvanceStage: true,
        advanceImmediately: true,
        transcriptText,
        transcriptSource,
      });
      return;
    }

    await onAudioReady(audioBlob, {
      shouldAdvanceStage: false,
      advanceImmediately: true,
      transcriptText,
      transcriptSource,
    });
    setIsSubmittingStep(false);
    setIsWaitingNext(false);
    setStepIndex((prev) => prev + 1);
  }

  useLayoutEffect(() => {
    stopCurrentAudioRef.current = stopCurrentAudio;
    stopDualRecordersRef.current = stopDualRecorders;
    startDualRecordersRef.current = startDualRecorders;
    playManagedAudioRef.current = playManagedAudio;
    resetSerialRuntimeRef.current = resetSerialRuntime;
    rawRecorderRef.current = rawRecorder;
    handleClickCompleteRef.current = handleClickComplete;
    handleSerialSevensStopAndSubmitRef.current = handleSerialSevensStopAndSubmit;
  });

  async function handleReplayPrompt() {
    const activityToken = beginActivity();
    await prepareForNextStep();
    if (!isActivityCurrent(activityToken)) return;

    if (isClickMode) {
      const [introUrl, sequenceUrl] = currentStep.audioAssets.map((name) => resolveUrl(name));
      playManagedAudio(introUrl, () => {
        if (!isActivityCurrent(activityToken)) return;
        playManagedAudio(sequenceUrl, () => {
          setIsClickStepActive(false);
          void handleClickComplete();
        }, () => {
          if (!isActivityCurrent(activityToken)) return;
          clickStartTimeRef.current = performance.now();
          setIsClickStepActive(true);
        });
      });
      return;
    }

    const immediateSequence = voiceSequence.map((item, index) => ({
      ...item,
      delayMs: index === 0 ? 0 : item.delayMs,
    }));
    startVoicePromptFlow(immediateSequence);
  }

  const replayPromptButton = promptPlaybackFailed ? (
    <button
      type="button"
      aria-label="重播"
      onClick={() => void handleReplayPrompt()}
      className="rounded-full border border-emerald-200 bg-emerald-50 px-5 py-2 text-[0px] font-semibold text-emerald-700 shadow-sm transition-colors hover:bg-emerald-100 after:text-sm after:content-['重播']"
    >
      播放/重播当前提示语
    </button>
  ) : null;

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      compact
      description={`${stepIndex + 1} / ${steps.length}`}
      participantTitle={`第 ${stage}-${stepIndex + 1} 题`}
      footer={
        isClickMode ? (
          <div className="moca-participant-stage-footer flex flex-col items-center gap-4">
            <button
              type="button"
              onClick={isClickStepActive ? handleClickButton : undefined}
              className={`mx-auto flex h-52 w-full max-w-5xl items-center justify-center rounded-[2rem] border border-slate-300 shadow-[0_24px_60px_rgba(15,23,42,0.22)] transition-all duration-150 active:scale-[0.995] ${
                disabled || isSubmittingStep || !isClickStepActive
                  ? "cursor-not-allowed bg-slate-200 text-slate-400"
                  : "bg-slate-900 text-white"
              } ${tapFlash ? "ring-4 ring-emerald-300/70" : ""}`}
              aria-label="点击这里"
              disabled={disabled || isSubmittingStep || !isClickStepActive}
            >
              <span className="text-xl font-semibold tracking-wide">
                点击这里
              </span>
            </button>
            <p className="text-sm text-slate-400">
              {isClickStepActive ? "请仔细听语音，并按提示点击" : "请先听完提示音，按钮会在可点击时激活"}
            </p>
            {replayPromptButton}
          </div>
        ) : promptPlaybackFailed ? (
          <div className="flex justify-center pb-2">{replayPromptButton}</div>
        ) : isSerialSevensStep || isRealtimeAsrVoiceStep ? (
          <MocaFamilyActionButton
            label={streamRecorder.status === "recording" || isDualRecording ? "我说完了" : "认真倾听指导语后作答"}
            onClick={
              streamRecorder.status === "recording" || isDualRecording
                ? isSerialSevensStep
                  ? () => void handleDualRecordingStop()
                  : () => void handleRealtimeVoiceStop()
                : undefined
            }
            disabled={disabled || !(streamRecorder.status === "recording" || isDualRecording)}
            active={streamRecorder.status === "recording" || isDualRecording}
          />
        ) : (
          <VoiceRecordButton
            onRecordingComplete={(audioBlob) =>
              handleRecordingComplete(
                audioBlob,
                stage === 7 ? voiceRealtimeAsr.getRealtimeTranscript() : undefined,
                stage === 7 ? "sauc_realtime" : undefined
              )
            }
            onRecordingStateChange={onRecordingStateChange}
            disabled={
              disabled ||
              isPromptBusy ||
              promptPlaybackFailed ||
              isWaitingNext ||
              isSubmittingStep
            }
            autoStopOnSilence={false}
            autoStart
            autoStartTrigger={autoStartCount + serialRestartCount}
            variant="wechatTap"
            onRecorderStreamStart={
              stage === 7 ? voiceRealtimeAsr.onRecorderStreamStart : undefined
            }
            onRecorderStreamStop={
              stage === 7 ? voiceRealtimeAsr.onRecorderStreamStop : undefined
            }
          />
        )
      }
    >
      <div className="moca-participant-stage-body flex min-h-[30vh] flex-1 flex-col items-center justify-center gap-4">
        <MocaPromptGuideCard
          isPromptPlaying={isPromptBusy}
          readyText={isClickMode ? "请按要求点击下方按钮" : "请开始作答"}
        />
        {isSerialSevensStep || isRealtimeAsrVoiceStep ? (
          <MocaLateStageOperatorFeedback
            status={
              streamRecorder.status === "recording" || isDualRecording
                ? "recording"
                : streamRecorder.status === "connecting"
                  ? "connecting"
                  : "idle"
            }
            inputLevel={streamRecorder.debug.inputRms}
          />
        ) : null}
        {errorMessage || streamRecorder.error ? (
          <div className="w-full max-w-2xl rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {streamRecorder.error ? (
              <p>[streamRecorder.error] {streamRecorder.error}</p>
            ) : null}
            {errorMessage ? <p>[errorMessage] {errorMessage}</p> : null}
          </div>
        ) : null}
      </div>
    </MocaStageFrame>
  );
}
