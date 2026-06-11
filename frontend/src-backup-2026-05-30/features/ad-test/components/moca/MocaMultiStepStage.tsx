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
  AdTestAudioReadyOptions,
  TestBattery,
  TestStage,
} from "@features/ad-test/types/adTest";
import {
  subscribeTransientAudioStop,
  stopTransientAudioPlayback,
} from "@shared/audio/transientAudio";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import { useStreamRecorder } from "@features/ad-test/hooks/useStreamRecorder";
import { useSerialRawRecorder } from "@features/ad-test/hooks/useSerialRawRecorder";

const SERIAL_SEVENS_DEBUG_TAG = "serial7-ui-2026-05-27-01";

type MocaMultiStepStageProps = {
  battery: TestBattery;
  stage: TestStage;
  title: string;
  description: string;
  steps: MocaMultiStep[];
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (
    blob: Blob,
    options?: AdTestAudioReadyOptions
  ) => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  disabled?: boolean;
  serialSevensDirective?: {
    token: number;
    action: "replay_guidance" | "continue_listening" | "complete";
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
  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();

  const streamRecorder = useStreamRecorder();
  const rawRecorder = useSerialRawRecorder();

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
      onEnded: () => { onEnd?.(); },
      onError: () => { onEnd?.(); },
    });
  }

  // ===== 双路录音控制 =====

  async function stopDualRecorders(stopReason: string = "manual_stop") {
    streamRecorder.stop();
    await rawRecorder.stop(stopReason as Parameters<typeof rawRecorder.stop>[0]);
    if (sharedCaptureRef.current) {
      sharedCaptureRef.current.getTracks().forEach((track) => track.stop());
      sharedCaptureRef.current = null;
    }
    setIsDualRecording(false);
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
  }

  async function startDualRecorders() {
    await stopDualRecorders("restart");
    setErrorMessage("");
    try {
      const baseStream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false },
      });
      sharedCaptureRef.current = baseStream;

      const asrStream = new MediaStream(baseStream.getTracks().map((track) => track.clone()));
      const rawStream = new MediaStream(baseStream.getTracks().map((track) => track.clone()));
      const wsUrl = `${window.location.origin.replace("http", "ws")}/api/v1/ad-test/audio/stream-ws?stage=6`;

      await streamRecorder.start(wsUrl, undefined, asrStream);
      await rawRecorder.start(rawStream);
      setIsDualRecording(true);
      onRecordingStateChange?.({ isRecording: true, secondsLeft: null });
      return;
    } catch (err) {
      if (sharedCaptureRef.current) {
        sharedCaptureRef.current.getTracks().forEach((track) => track.stop());
        sharedCaptureRef.current = null;
      }
      setErrorMessage(`褰曢煶鍚姩澶辫触: ${err}`);
      return;
    }

  }

  useEffect(() => {
    if (!autoPlayAudioUrl.trim()) return;
    onAutoPlayHandled();
  }, [autoPlayAudioUrl, onAutoPlayHandled]);

  useEffect(() => {
    if (!isSerialSevensStep) return;
    console.info("[MocaMultiStepStage:serial-sevens]", {
      debugTag: SERIAL_SEVENS_DEBUG_TAG,
      stage,
      stepIndex,
      origin: window.location.origin,
    });
  }, [isSerialSevensStep, stage, stepIndex]);

  useEffect(() => {
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    stopCurrentAudio();
    cancelFlow();
    clickTimestampsRef.current = [];
    setTapFlash(false);
    setIsClickStepActive(false);
    setIsWaitingNext(false);
    setIsSubmittingStep(false);
    setErrorMessage("");
    setSerialRestartCount(0);
    setSerialRealtimeTranscript("");
    setIsDualRecording(false);

    void stopDualRecorders("stage_change");
    rawRecorder.clear();

    if (isClickMode) {
      const [introUrl, sequenceUrl] = currentStep.audioAssets.map((name) => resolveUrl(name));
      const playTimer = window.setTimeout(() => {
        playManagedAudio(introUrl, () => {
          const seqTimer = window.setTimeout(() => {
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
      return () => {
        stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
        stepAudioTimerRef.current = [];
        stopCurrentAudio();
      };
    }

    startFlow(voiceSequence, { autoStartRecordingOnEnd: true });
    return cancelFlow;
  }, [
    cancelFlow,
    currentStep.audioAssets,
    isClickMode,
    resolveUrl,
    startFlow,
    stepIndex,
    voiceSequence,
  ]);

  useEffect(() => {
    return () => {
      stopCurrentAudio();
      stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
      cancelFlow();
      void stopDualRecorders("unmount");
      rawRecorder.clear();
    };
  }, [cancelFlow]);

  // ===== 系统打断：先停录音，再播系统音频 =====
  useEffect(() => {
    if (!serialSevensDirective || !isSerialSevensStep) return;
    setSerialRealtimeTranscript((serialSevensDirective.transcript || "").trim());

    if (serialSevensDirective.action === "complete") {
      setIsSubmittingStep(false);
      setIsWaitingNext(false);
      void stopDualRecorders("complete");
      return;
    }
    setIsSubmittingStep(false);
    setIsWaitingNext(false);

    if (serialSevensDirective.action === "replay_guidance") {
      void stopDualRecorders("replay_guidance");
      stopTransientAudioPlayback();
      cancelFlow();
      startFlow(voiceSequence, { autoStartRecordingOnEnd: true });
      return;
    }
    if (serialSevensDirective.action === "continue_listening") {
      setSerialRestartCount((prev) => prev + 1);
    }
  }, [cancelFlow, isSerialSevensStep, serialSevensDirective, startFlow, voiceSequence]);

  // 串行减7：提示播放结束或重新监听时启动双录
  useEffect(() => {
    if (!isSerialSevensStep) return;
    const trigger = autoStartCount + serialRestartCount;
    if (trigger <= 0) return;
    void startDualRecorders();
  }, [autoStartCount + serialRestartCount, isSerialSevensStep]);

  useEffect(
    () =>
      subscribeTransientAudioStop(() => {
        void stopDualRecorders("stage_change");
        stopCurrentAudio();
        stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
        stepAudioTimerRef.current = [];
        cancelFlow();
      }),
    [cancelFlow]
  );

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

  /** 停止双录 + 提交真实音频：先 await stop（等 onstop 尾包落地），再取 blob */
  async function handleDualRecordingStop() {
    const streamText = streamRecorder.transcript || streamRecorder.finalText || "";
    // 先停 WS
    streamRecorder.stop();
    // 等 rawRecorder.stop() 的 onstop 回调完成
    await rawRecorder.stop("manual_stop");
    setIsDualRecording(false);

    // P0修复：必须在 clear() 前提取 blob 和 meta，否则 clear 会清空 segmentsRef/metaRef
    const audioBlob = rawRecorder.getMergedBlob();
    const segmentMeta = rawRecorder.getSegmentsMeta();
    rawRecorder.clear();
    submitSerialSevensAudio(audioBlob, streamText, segmentMeta);
  }

  function submitSerialSevensAudio(audioBlob: Blob, streamText: string, segmentMeta: ReturnType<typeof rawRecorder.getSegmentsMeta>) {
    stopTransientAudioPlayback();
    stopCurrentAudio();
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    cancelFlow();
    setErrorMessage("");
    setIsSubmittingStep(true);
    setIsWaitingNext(true);

    onAudioReady(audioBlob, {
      shouldAdvanceStage: false,
      interactionMode: "serial_sevens",
      transcriptText: streamText || undefined,
      _segmentMeta: segmentMeta,
    });
  }

  function handleRecordingComplete(audioBlob: Blob) {
    stopTransientAudioPlayback();
    stopCurrentAudio();
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    cancelFlow();
    setErrorMessage("");

    if (isLastStep) {
      onAudioReady(audioBlob, {
        shouldAdvanceStage: true,
        advanceImmediately: true,
      });
      return;
    }

    onAudioReady(audioBlob, {
      shouldAdvanceStage: false,
      advanceImmediately: true,
    });
    setIsSubmittingStep(false);
    setIsWaitingNext(false);
    setStepIndex((prev) => prev + 1);
  }

  /** 调试用：跳过当前小题，停止所有录音/播放并清状态 */
  function handleSkipStep() {
    void stopDualRecorders("stage_change");
    streamRecorder.stop();
    rawRecorder.clear();
    stopTransientAudioPlayback();
    stopCurrentAudio();
    stepAudioTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepAudioTimerRef.current = [];
    cancelFlow();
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

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={`${stepIndex + 1} / ${steps.length}`}
      footer={
        isClickMode ? (
          <div className="flex flex-col items-center gap-4">
            {isClickStepActive ? (
              <>
                <button
                  type="button"
                  onClick={handleClickButton}
                  className={`mx-auto flex h-52 w-full max-w-5xl items-center justify-center rounded-[2rem] border border-slate-300 bg-slate-900 text-white shadow-[0_24px_60px_rgba(15,23,42,0.22)] transition-all duration-150 active:scale-[0.995] ${
                    tapFlash ? "ring-4 ring-emerald-300/70" : ""
                  }`}
                  aria-label="点击作答区域"
                  disabled={disabled || isSubmittingStep}
                >
                  <span className="text-xl font-semibold tracking-wide">
                    听到数字"1"时点击此区域
                  </span>
                </button>
                <p className="text-sm text-slate-400">请仔细听语音并按提示敲击</p>
              </>
            ) : null}
          </div>
        ) : isSerialSevensStep ? (
          <div className="flex flex-col items-center gap-4">
            {streamRecorder.status === "recording" || isDualRecording ? (
              <button
                type="button"
                onClick={handleDualRecordingStop}
                className="mx-auto flex h-16 w-full max-w-md items-center justify-center rounded-2xl border border-rose-300 bg-rose-500 text-white shadow-lg transition-all active:scale-[0.98]"
              >
                <span className="text-lg font-semibold">停止并提交</span>
              </button>
            ) : streamRecorder.status === "connecting" ? (
              <div className="text-sm text-slate-400 animate-pulse">正在连接实时识别...</div>
            ) : (
              <div className="text-sm text-slate-400">等待引导语播放结束...</div>
            )}
          </div>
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
          仔细倾听语音提示后作答
        </div>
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
              ? " 录音已提交，等待后端确认..."
              : " 引导语播放结束后会自动开始录音"}
          </p>
        ) : null}
        {isClickMode && !isClickStepActive && !isWaitingNext ? (
          <p className="text-sm text-slate-400">请仔细倾听语音提示后作答</p>
        ) : null}
        {isSerialSevensStep ? (
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <p className="mb-2 text-xs font-semibold text-slate-500">
              实时 ASR 转写
              {streamRecorder.status === "recording" || isDualRecording ? (
                <span className="ml-2 text-emerald-500">● 识别中</span>
              ) : null}
            </p>
            <textarea
              value={streamRecorder.transcript || serialRealtimeTranscript}
              readOnly
              rows={3}
              className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 outline-none"
              placeholder="等待识别结果..."
            />
            {rawRecorder.getSegmentCount() > 0 ? (
              <p className="mt-1 text-xs text-slate-400">
                已收集 {rawRecorder.getSegmentCount()} 段录音
              </p>
            ) : null}
            <p className="mt-1 text-[11px] text-slate-300">
              debug bundle: {SERIAL_SEVENS_DEBUG_TAG}
            </p>
            <p className="mt-1 break-all text-[11px] text-slate-300">
              ws hasToken: {String(streamRecorder.debugHasToken)}
            </p>
            <p className="mt-1 break-all text-[11px] text-slate-300">
              ws url: {streamRecorder.debugUrl || "(empty)"}
            </p>
            <p className="mt-1 break-all text-[11px] text-slate-300">
              input sample rate: {streamRecorder.debugInputSampleRate || 0}
            </p>
            <p className="mt-1 break-all text-[11px] text-slate-300">
              input rms: {streamRecorder.debugInputRms}
            </p>
            <p className="mt-1 break-all text-[11px] text-slate-300">
              sent pcm chunks: {streamRecorder.debugSentChunks}
            </p>
            <p className="mt-1 break-all text-[11px] text-slate-300">
              server received chunks: {streamRecorder.debugServerReceivedChunks}
            </p>
          </div>
        ) : null}
        {errorMessage || streamRecorder.error ? (
          <div className="w-full max-w-2xl rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {streamRecorder.error ? (
              <p>[streamRecorder.error] {streamRecorder.error}</p>
            ) : null}
            {errorMessage ? <p>[errorMessage] {errorMessage}</p> : null}
          </div>
        ) : null}
        {/* 调试按钮：跳过当前小题 */}
        {steps.length > 1 && !isLastStep ? (
          <button
            type="button"
            onClick={handleSkipStep}
            className="rounded-full border border-dashed border-amber-300 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-600 transition-colors hover:bg-amber-100"
            title="调试用：跳过当前小题"
          >
            ⏭ 跳过 ({stepIndex + 1}/{steps.length})
          </button>
        ) : null}
      </div>
    </MocaStageFrame>
  );
}
