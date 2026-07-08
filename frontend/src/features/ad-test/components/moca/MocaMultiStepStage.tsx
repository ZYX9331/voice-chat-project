import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
  subscribeTransientAudioStop,
  stopTransientAudioPlayback,
} from "@shared/audio/transientAudio";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import { useStreamAsr } from "@shared/asr/useStreamAsr";
import { AsrTranscriptPanel } from "@shared/asr/AsrTranscriptPanel";
import { useSerialRawRecorder } from "@features/ad-test/hooks/useSerialRawRecorder";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import {
  classifySerialSevensText,
  extractSerialSevensNumbers,
} from "@features/ad-test/utils/serialSevensClassifier";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import MocaFamilyPromptShell from "@features/ad-test/components/moca/MocaFamilyPromptShell";

const SERIAL_SEVENS_DEBUG_TAG = "serial7-ui-2026-05-27-01";
const SERIAL_SEVENS_TARGET_COUNT = 5;
const SERIAL_SEVENS_TIMEOUT_MS = 10_000;
const HIDE_DEBUG_STEP_SKIP_FOR_DEMO = true;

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
  disabled?: boolean;
  devPreviewMode?: boolean;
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
  description: _description,
  steps,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
  devPreviewMode = false,
  serialSevensDirective,
}: MocaMultiStepStageProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [isWaitingNext, setIsWaitingNext] = useState(false);
  const [tapFlash, setTapFlash] = useState(false);
  const [isClickStepActive, setIsClickStepActive] = useState(false);
  const [isSubmittingStep, setIsSubmittingStep] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [serialRestartCount, setSerialRestartCount] = useState(0);
  const [serialRealtimeTranscript, setSerialRealtimeTranscript] = useState("");
  const [isDualRecording, setIsDualRecording] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sharedCaptureRef = useRef<MediaStream | null>(null);
  const stepAudioTimerRef = useRef<number[]>([]);
  const clickStartTimeRef = useRef<number>(0);
  const clickTimestampsRef = useRef<number[]>([]);
  const serialTimeoutRef = useRef<number | null>(null);
  const serialTranscriptSegmentsRef = useRef<string[]>([]);
  const serialHeardNumbersRef = useRef<number[]>([]);
  const serialHintGivenRef = useRef(false);
  const serialActionLockRef = useRef(false);
  const transitionInProgressRef = useRef(false);
  const activityTokenRef = useRef(0);
  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();
  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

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
    onTranscript: (text) => {
      setSerialRealtimeTranscript(text);
      if (!isSerialSevensStep || !isDualRecording || serialActionLockRef.current) {
        return;
      }
      clearSerialTimeout();
      serialTimeoutRef.current = window.setTimeout(() => {
        if (serialActionLockRef.current) {
          return;
        }
        void handleSerialSevensStopAndSubmit("timeout", true);
      }, SERIAL_SEVENS_TIMEOUT_MS);

      const currentText = text.trim();
      appendSerialTranscriptSegment(currentText);
      const combinedTranscript = buildCombinedSerialTranscript(currentText);
      serialHeardNumbersRef.current = extractSerialSevensNumbers(
        combinedTranscript
      // Deduplicate repeated recognitions before counting accepted numbers.
      ).filter((v, i, arr) => arr.indexOf(v) === i)
        .slice(0, SERIAL_SEVENS_TARGET_COUNT);
      if (serialHeardNumbersRef.current.length >= SERIAL_SEVENS_TARGET_COUNT) {
        void handleSerialSevensStopAndSubmit("complete", true, currentText);
        return;
      }

      const { classification } = classifySerialSevensText(currentText);
      if (classification === "give_up") {
        void handleSerialSevensStopAndSubmit("give_up", true, currentText);
        return;
      }
      if (classification === "question" && !serialHintGivenRef.current) {
        serialHintGivenRef.current = true;
        void handleSerialSevensReplayGuidance(currentText);
      }
    },
  });
  const rawRecorder = useSerialRawRecorder();
  const prepareForNextStep = useCallback(async () => {
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    stopCurrentAudio();
    cancelFlow();
    clearSerialTimeout();
    await stopDualRecorders("stage_change");
    rawRecorder.clear();
  }, [cancelFlow, rawRecorder]);

  function resetDevPreviewRuntime() {
    transitionInProgressRef.current = false;
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    stopTransientAudioPlayback();
    stopCurrentAudio();
    cancelFlow();
    clearSerialTimeout();
    streamRecorder.stop();
    streamRecorder.abort();
    rawRecorder.clear();
    const sharedCapture = sharedCaptureRef.current;
    if (sharedCapture) {
      sharedCapture.getTracks().forEach((track) => track.stop());
      sharedCaptureRef.current = null;
    }
    resetSerialRuntime();
    setIsDualRecording(false);
    setIsSubmittingStep(false);
    setIsWaitingNext(false);
    setIsClickStepActive(false);
    setTapFlash(false);
    setSerialRealtimeTranscript("");
    setErrorMessage("");
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
  }

  const currentStep = steps[stepIndex]!;
  const isLastStep = stepIndex >= steps.length - 1;
  const isClickMode = currentStep.mode === "click";
  const isSerialSevensStep =
    stage === 6 &&
    !isClickMode &&
    currentStep.audioAssets.some((name) => name.includes("06-4-serial-sevens"));
  const voiceSequence = useMemo(
    () =>
      currentStep.audioAssets.map((name, index) => ({
        audioUrl: getAssessmentBankAssetUrl(battery, name),
        delayMs: index === 0 ? 800 : 200,
      })),
    [battery, currentStep.audioAssets]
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

  function playManagedAudio(url: string, onEnd?: () => void) {
    stopCurrentAudio();
    audioRef.current = null; // exclusiveAudio now owns the instance
    playExclusiveAudioUrl(url, {
      unlockAudio,
      stopOnDispose: false,
      onStarted: () => {
        dismissAudioAutoplayBlocked();
        setErrorMessage("");
      },
      onEnded: () => { onEnd?.(); },
      onError: () => {
        notifyAudioAutoplayBlocked();
        setErrorMessage("提示音播放失败，请点击页面后重试。");
        onEnd?.();
      },
    });
  }

  function playDevPreviewAudio(url: string, onEnd?: () => void) {
    stopCurrentAudio();
    const audio = new Audio(url);
    audio.preload = "auto";
    audioRef.current = audio;

    const release = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
      }
    };

    audio.onended = () => {
      release();
      onEnd?.();
    };
    audio.onerror = () => {
      release();
      setErrorMessage("提示音播放失败，请点击重播");
      onEnd?.();
    };

    void audio.play().catch((err) => {
      if (audioRef.current !== audio) return;
      setErrorMessage(`提示音播放被浏览器拦截: ${String(err).slice(0, 80)}`);
    });
  }

  function playDevPreviewSequence(
    urls: string[],
    activityToken: number,
    index = 0,
    onDone?: () => void
  ) {
    if (!isActivityCurrent(activityToken)) return;
    const url = urls[index];
    if (!url) {
      onDone?.();
      return;
    }
    playDevPreviewAudio(url, () => {
      if (!isActivityCurrent(activityToken)) return;
      const nextIndex = index + 1;
      if (nextIndex >= urls.length) {
        onDone?.();
        return;
      }
      const timer = window.setTimeout(() => {
        playDevPreviewSequence(urls, activityToken, nextIndex, onDone);
      }, 200);
      stepAudioTimerRef.current.push(timer);
    });
  }

  // ===== 鍙岃矾褰曢煶鎺у埗 =====

  async function stopDualRecorders(stopReason: string = "manual_stop") {
    clearSerialTimeout();
    streamRecorder.stop();
    streamRecorder.abort();
    await rawRecorder.stop(stopReason as Parameters<typeof rawRecorder.stop>[0]);
    const sharedCapture = sharedCaptureRef.current;
    if (sharedCapture) {
      sharedCapture?.getTracks().forEach((track) => track.stop());
      sharedCaptureRef.current = null;
    }
    setIsDualRecording(false);
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
  }

  async function debugPauseRecording() {
    clearSerialTimeout();
    serialActionLockRef.current = true;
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
      onRecordingStateChange?.({ isRecording: true, secondsLeft: null });
      clearSerialTimeout();
      // Release action lock so the new recording session can process transcripts
      serialActionLockRef.current = false;
      serialTimeoutRef.current = window.setTimeout(() => {
        if (serialActionLockRef.current) {
          return;
        }
        void handleSerialSevensStopAndSubmit("timeout", true);
      }, SERIAL_SEVENS_TIMEOUT_MS);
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
      void debugPauseRecording();
    });
  });

  useEffect(() => {
    let cancelled = false;
    const activityToken = beginActivity();
    transitionInProgressRef.current = false;
    clickTimestampsRef.current = [];
    setTapFlash(false);
    setIsClickStepActive(false);
    setIsWaitingNext(false);
    setIsSubmittingStep(false);
    setErrorMessage("");
    setSerialRestartCount(0);
    setSerialRealtimeTranscript("");
    resetSerialRuntime();
    setIsDualRecording(false);

    void (async () => {
      await prepareForNextStep();
      if (cancelled || !isActivityCurrent(activityToken)) return;

      if (isClickMode) {
        const [introUrl, sequenceUrl] = currentStep.audioAssets.map((name) => resolveUrl(name));
        const playTimer = window.setTimeout(() => {
          if (cancelled || !isActivityCurrent(activityToken)) return;
          playManagedAudio(introUrl, () => {
            const seqTimer = window.setTimeout(() => {
              if (cancelled || !isActivityCurrent(activityToken)) return;
              clickStartTimeRef.current = performance.now();
              setIsClickStepActive(true);
              playManagedAudio(sequenceUrl, () => {
                setIsClickStepActive(false);
                void handleClickComplete();
              });
            }, 200);
            stepAudioTimerRef.current.push(seqTimer);
          });
        }, 800);
        stepAudioTimerRef.current.push(playTimer);
        return;
      }

      startFlow(voiceSequence, { autoStartRecordingOnEnd: !devPreviewMode });
    })();

    return () => {
      cancelled = true;
      stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
      stepAudioTimerRef.current = [];
      stopCurrentAudio();
    };
  }, [
    currentStep.audioAssets,
    handleClickComplete,
    isClickMode,
    prepareForNextStep,
    resolveUrl,
    startFlow,
    stepIndex,
    voiceSequence,
  ]);

  useEffect(() => {
    return () => {
    beginActivity();
      transitionInProgressRef.current = true;
      clearSerialTimeout();
      stopCurrentAudio();
      stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
      cancelFlow();
      void stopDualRecorders("unmount").finally(() => {
        rawRecorder.clear();
      });
    };
  }, [cancelFlow]);

  // ===== 绯荤粺鎵撴柇锛氬厛鍋滃綍闊筹紝鍐嶆挱绯荤粺闊抽 =====
  useEffect(() => {
    if (!serialSevensDirective || !isSerialSevensStep) return;
    if (transitionInProgressRef.current) return;
    setSerialRealtimeTranscript((serialSevensDirective.transcript || "").trim());
    serialHeardNumbersRef.current = Array.isArray(serialSevensDirective.heardNumbers)
      ? [...serialSevensDirective.heardNumbers]
      : [];

    if (serialSevensDirective.action === "complete") {
      setIsSubmittingStep(false);
      setIsWaitingNext(false);
      void stopDualRecorders("complete");
      return;
    }
    if (serialSevensDirective.action === "give_up") {
      setIsSubmittingStep(false);
      setIsWaitingNext(false);
      return;
    }
    setIsSubmittingStep(false);
    setIsWaitingNext(false);

    if (serialSevensDirective.action === "replay_guidance") {
      serialActionLockRef.current = false;
      serialHintGivenRef.current = true;
      const activityToken = beginActivity();
      void (async () => {
        await stopDualRecorders("replay_guidance");
        if (!isActivityCurrent(activityToken)) return;
        stopTransientAudioPlayback();
        cancelFlow();
        startFlow(voiceSequence, { autoStartRecordingOnEnd: !devPreviewMode });
      })();
      return;
    }
    if (serialSevensDirective.action === "continue_listening") {
      serialActionLockRef.current = false;
      setSerialRestartCount((prev) => prev + 1);
    }
  }, [cancelFlow, isSerialSevensStep, serialSevensDirective, startFlow, voiceSequence]);

  useEffect(() => {
    if (!isSerialSevensStep) return;
    const trigger = autoStartCount + serialRestartCount;
    if (trigger <= 0) return;
    if (transitionInProgressRef.current) return;
    const activityToken = beginActivity();
    void startDualRecorders(activityToken);
  }, [autoStartCount, beginActivity, isSerialSevensStep, serialRestartCount, startDualRecorders]);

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
        await stopDualRecorders("stage_change");
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 0);
        });
      }
      rawRecorder.clear();
    });
  }, [cancelFlow, isDualRecording, stopDualRecorders, streamRecorder.status]);

  function handleClickButton() {
    if (isSubmittingStep) return;
    const elapsed = (performance.now() - clickStartTimeRef.current) / 1000;
    clickTimestampsRef.current = [...clickTimestampsRef.current, elapsed];
    setTapFlash(true);
    window.setTimeout(() => setTapFlash(false), 120);
  }

  async function handleClickComplete() {
    if (isSubmittingStep) return;

    stopTransientAudioPlayback();
    stopCurrentAudio();
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    setIsSubmittingStep(true);
    setErrorMessage("");

    if (devPreviewMode) {
      setIsSubmittingStep(false);
      setIsWaitingNext(false);
      if (!isLastStep) {
        setStepIndex((prev) => prev + 1);
      }
      return;
    }

    try {
      await reportClick({
        clicked: `moca_vigilance_ts:${clickTimestampsRef.current
          .map((value) => value.toFixed(3))
          .join(",")}`,
        stage,
      });
      setIsSubmittingStep(false);
      setIsWaitingNext(false);
      if (!isLastStep) {
        setStepIndex((prev) => prev + 1);
      }
    } catch (error) {
      setIsSubmittingStep(false);
      setErrorMessage(error instanceof Error ? error.message : "点击结果提交失败，请重试。");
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
    startFlow(voiceSequence, { autoStartRecordingOnEnd: !devPreviewMode });
  }

  async function handleSerialSevensStopAndSubmit(
    stopReason: "manual_stop" | "complete" | "give_up" | "timeout",
    shouldAdvanceStage: boolean,
    transcriptOverride: string = ""
  ) {
    if (serialActionLockRef.current) return;
    serialActionLockRef.current = true;
    const finalTranscript = getCurrentSerialTranscript(transcriptOverride);
    appendSerialTranscriptSegment(finalTranscript);
    await stopDualRecorders(stopReason);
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
      _segmentMeta: segmentMeta,
    });
  }

  async function handleRecordingComplete(audioBlob: Blob) {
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
      });
      return;
    }

    await onAudioReady(audioBlob, {
      shouldAdvanceStage: false,
      advanceImmediately: true,
    });
    setIsSubmittingStep(false);
    setIsWaitingNext(false);
    setStepIndex((prev) => prev + 1);
  }

  async function handleSkipStep() {
    await prepareForNextStep();
    streamRecorder.stop();
    stopTransientAudioPlayback();
    setErrorMessage("");
    setIsSubmittingStep(false);
    setIsWaitingNext(false);
    setIsClickStepActive(false);
    setIsDualRecording(false);
    setSerialRealtimeTranscript("");
    if (!isLastStep) {
      setStepIndex((prev) => prev + 1);
    }
  }

  async function handleReplayPrompt() {
    const activityToken = beginActivity();
    if (devPreviewMode) {
      resetDevPreviewRuntime();
      if (!isActivityCurrent(activityToken)) return;
      if (isClickMode) {
        const [introUrl, sequenceUrl] = currentStep.audioAssets.map((name) => resolveUrl(name));
        playDevPreviewSequence([introUrl], activityToken, 0, () => {
          if (!isActivityCurrent(activityToken)) return;
          clickStartTimeRef.current = performance.now();
          setIsClickStepActive(true);
          playDevPreviewSequence([sequenceUrl], activityToken, 0, () => {
            setIsClickStepActive(false);
          });
        });
        return;
      }
      playDevPreviewSequence(
        currentStep.audioAssets.map((name) => resolveUrl(name)),
        activityToken
      );
      return;
    } else {
      await prepareForNextStep();
    }
    if (!isActivityCurrent(activityToken)) return;

    if (isClickMode) {
      const [introUrl, sequenceUrl] = currentStep.audioAssets.map((name) => resolveUrl(name));
      playManagedAudio(introUrl, () => {
        if (!isActivityCurrent(activityToken)) return;
        clickStartTimeRef.current = performance.now();
        setIsClickStepActive(true);
        playManagedAudio(sequenceUrl, () => {
          setIsClickStepActive(false);
          if (!devPreviewMode) {
            void handleClickComplete();
          }
        });
      });
      return;
    }

    const immediateSequence = voiceSequence.map((item, index) => ({
      ...item,
      delayMs: index === 0 ? 0 : item.delayMs,
    }));
    startFlow(immediateSequence, {
      autoStartRecordingOnEnd: !devPreviewMode,
    });
  }

  const replayPromptButton = devPreviewMode ? (
    <button
      type="button"
      onClick={() => void handleReplayPrompt()}
      className="rounded-full border border-emerald-200 bg-emerald-50 px-5 py-2 text-sm font-semibold text-emerald-700 shadow-sm transition-colors hover:bg-emerald-100"
    >
      播放/重播当前提示语
    </button>
  ) : null;

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={`${stepIndex + 1} / ${steps.length}`}
      footer={
        isClickMode ? (
          <div className="flex flex-col items-center gap-4">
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
        ) : devPreviewMode ? (
          <div className="flex justify-center pb-2">{replayPromptButton}</div>
        ) : isSerialSevensStep ? (
          <MocaFamilyActionButton
            label={streamRecorder.status === "recording" || isDualRecording ? "我说完了" : "认真倾听指导语后作答"}
            onClick={streamRecorder.status === "recording" || isDualRecording ? () => void handleDualRecordingStop() : undefined}
            disabled={disabled || !(streamRecorder.status === "recording" || isDualRecording)}
            active={streamRecorder.status === "recording" || isDualRecording}
          />
        ) : (
          <VoiceRecordButton
            onRecordingComplete={handleRecordingComplete}
            onRecordingStateChange={onRecordingStateChange}
            disabled={disabled || isPromptBusy || isWaitingNext || isSubmittingStep}
            autoStopOnSilence={false}
            autoStart
            autoStartTrigger={autoStartCount + serialRestartCount}
            variant="wechatTap"
          />
        )
      }
    >
      <div className="flex min-h-[30vh] flex-col items-center justify-center gap-4">
        <div className="rounded-full border border-slate-200 bg-white px-5 py-2 text-sm font-medium text-slate-500 shadow-sm">
          认真倾听语音提示后作答
        </div>
        {!isSerialSevensStep ? (
          <>
            {!isClickMode ? (
              <div className="w-full max-w-3xl rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 text-center shadow-sm">
                <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">
                  当前小题
                </div>
                <div className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">
                  {currentStep.label}
                </div>
                {!isClickStepActive ? (
                  <div className="mt-3 text-sm text-slate-500">
                    {isSubmittingStep
                      ? "录音已提交，等待后台确认..."
                      : devPreviewMode
                        ? "开发预览：点击下方按钮播放提示语，不会自动录音或保存"
                        : "引导语播放结束后会自动开始录音"}
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="flex items-center gap-2 text-xs text-slate-400">
              {steps.map((_, index) => (
                <span
                  key={index}
                  className={`h-2 w-2 rounded-full ${
                    index === stepIndex
                      ? "bg-emerald-500"
                      : index < stepIndex
                        ? "bg-slate-300"
                        : "bg-slate-200"
                  }`}
                />
              ))}
            </div>
            {!isClickMode && !isClickStepActive ? (
              <p className="text-sm text-slate-400">
                {stepIndex + 1} / {steps.length} -
                {isSubmittingStep
                  ? " 录音已提交，等待后台确认..."
                  : devPreviewMode
                    ? " 开发预览：点击下方按钮播放提示语，不会自动录音或保存"
                    : " 引导语播放结束后会自动开始录音"}
              </p>
            ) : null}
            {isClickMode && !isClickStepActive && !isWaitingNext ? (
              <p className="text-sm text-slate-400">请仔细倾听语音提示后作答</p>
            ) : null}
          </>
        ) : null}
        {isSerialSevensStep ? (
          <MocaFamilyPromptShell
            transcriptPanel={
              <AsrTranscriptPanel
                status={
                  streamRecorder.status === "recording" || isDualRecording
                    ? "recording"
                    : streamRecorder.status === "connecting"
                      ? "connecting"
                      : "idle"
                }
                transcript={
                  streamRecorder.transcript.trim() || serialRealtimeTranscript.trim()
                }
                error={streamRecorder.error || null}
                debug={streamRecorder.debug}
                label="实时 ASR 转写"
                showDebug={false}
                debugTag={SERIAL_SEVENS_DEBUG_TAG}
              />
            }
            statusText={
              isSubmittingStep
                ? "录音已提交，等待后台确认"
                : streamRecorder.status === "connecting"
                  ? "正在连接实时识别"
                  : rawRecorder.getSegmentCount() > 0
                    ? `已收集 ${rawRecorder.getSegmentCount()} 段录音`
                    : null
            }
          />
        ) : null}
        {!isClickMode && !isSerialSevensStep && import.meta.env.DEV ? (
          <AsrTranscriptPanel
            status="idle"
            transcript=""
            error={null}
            debug={{
              hasToken: false,
              wsUrl: "",
              inputSampleRate: 0,
              inputRms: 0,
              sentChunks: 0,
              serverReceivedChunks: 0,
            }}
            label="录音题调试面板"
            showDebug={false}
            debugTag={`stage${stage}-step${stepIndex + 1}-voice-ui`}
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
        {!HIDE_DEBUG_STEP_SKIP_FOR_DEMO && import.meta.env.DEV && steps.length > 1 && !isLastStep ? (
          <button
            type="button"
            onClick={handleSkipStep}
            className="rounded-full border border-dashed border-amber-300 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-600 transition-colors hover:bg-amber-100"
            title="调试用：跳过当前小题"
          >
            跳过当前小题 ({stepIndex + 1}/{steps.length})
          </button>
        ) : null}
      </div>
    </MocaStageFrame>
  );
}
