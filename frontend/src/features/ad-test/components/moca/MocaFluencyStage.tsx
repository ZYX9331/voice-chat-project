import { useCallback, useEffect, useRef, useState } from "react";
import { getAssessmentBankAssetUrl, uploadAudio } from "@features/ad-test/api/adTestApi";
import { useStreamAsr } from "@shared/asr/useStreamAsr";
import { AsrTranscriptPanel } from "@shared/asr/AsrTranscriptPanel";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import { useSerialRawRecorder } from "@features/ad-test/hooks/useSerialRawRecorder";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import {
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
} from "@shared/audio/transientAudio";

type Props = {
  stage: TestStage;
  title: string;
  description: string;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: AdTestAudioReadyOptions) => void;
  onRecordingStateChange?: (s: { isRecording: boolean; secondsLeft: number | null }) => void;
  disabled?: boolean;
};

const DURATION_S = 60;
const FLUENCY_INTRO_AUDIO_URL = getAssessmentBankAssetUrl(
  "moca-8.3-mandarin",
  "tts-audio/08-verbal-fluency-intro.mp3"
);

export default function MocaFluencyStage({
  stage,
  title,
  description,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: Props) {
  const [phase, setPhase] = useState<"ready" | "counting" | "submitting" | "finished">("ready");
  const [secondsLeft, setSecondsLeft] = useState(DURATION_S);
  const [errorMessage, setErrorMessage] = useState("");
  const timerRef = useRef<number | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const sharedCaptureRef = useRef<MediaStream | null>(null);
  const finalizingRef = useRef(false);
  const persistedAudioRef = useRef(false);
  const mountedRef = useRef(false);
  const phaseRef = useRef<"ready" | "counting" | "submitting" | "finished">("ready");
  const introStartedRef = useRef(false);
  const rawRecorder = useSerialRawRecorder();
  const { isPromptBusy, startFlow, cancelFlow } = useMocaPromptFlowController();

  const playPromptAudio = useCallback((url: string) => {
    return new Promise<void>((resolve) => {
      playExclusiveAudioUrl(url, {
        onEnded: () => resolve(),
        onError: () => resolve(),
      });
    });
  }, []);

  const asr = useStreamAsr({
    stage: 8,
    onTranscript: (text) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      void sendSegmentToBackend(trimmed);
    },
  });

  const releaseSharedCapture = useCallback(() => {
    const stream = sharedCaptureRef.current;
    if (!stream) return;
    stream.getTracks().forEach((track) => track.stop());
    sharedCaptureRef.current = null;
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  async function sendSegmentToBackend(text: string) {
    try {
      const token = localStorage.getItem("auth_token") ?? "";
      await fetch(`/api/v1/ad-test/fluency/segment?token=${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
    } catch {
      // best-effort
    }
  }

  function connectSSE() {
    const token = localStorage.getItem("auth_token") ?? "";
    const url = `/api/v1/ad-test/fluency/stream?token=${encodeURIComponent(token)}`;
    const evt = new EventSource(url);
    sseRef.current = evt;

    evt.addEventListener("play_audio", (e) => {
      if (!mountedRef.current) return;
      const data = JSON.parse(e.data) as { file?: string };
      if (data.file) {
        void playAudioAndResume(data.file);
      }
    });

    evt.addEventListener("task_complete", () => {
      if (!mountedRef.current) return;
      void finishRecording();
    });

    evt.onerror = () => {
      evt.close();
      sseRef.current = null;
    };
  }

  const stopDualRecorders = useCallback(
    async (stopReason: Parameters<typeof rawRecorder.stop>[0]) => {
      clearTimer();
      asr.stop();
      asr.abort();
      await rawRecorder.stop(stopReason);
      releaseSharedCapture();
      onRecordingStateChange?.({ isRecording: false, secondsLeft: 0 });
    },
    [asr, clearTimer, onRecordingStateChange, rawRecorder, releaseSharedCapture]
  );

  const startDualRecorders = useCallback(async () => {
    await stopDualRecorders("restart");
    const baseStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: { ideal: 1 },
        echoCancellation: { ideal: false },
        noiseSuppression: { ideal: false },
        autoGainControl: { ideal: true },
      },
    });
    sharedCaptureRef.current = baseStream;

    const asrStream = new MediaStream(baseStream.getTracks().map((track) => track.clone()));
    const rawStream = new MediaStream(baseStream.getTracks().map((track) => track.clone()));
    await asr.start(asrStream);
    await rawRecorder.start(rawStream);
  }, [asr, rawRecorder, stopDualRecorders]);

  const persistAudioAndAdvance = useCallback(async () => {
    if (persistedAudioRef.current) {
      onAudioReady(new Blob([], { type: "audio/webm" }), {
        shouldAdvanceStage: true,
        advanceImmediately: true,
        skipAudioUpload: true,
      });
      return;
    }

    const audioBlob = rawRecorder.getMergedBlob();
    if (audioBlob.size > 0) {
      await uploadAudio(audioBlob, stage);
    }
    persistedAudioRef.current = true;
    rawRecorder.clear();
    onAudioReady(new Blob([], { type: "audio/webm" }), {
      shouldAdvanceStage: true,
      advanceImmediately: true,
      skipAudioUpload: true,
    });
  }, [onAudioReady, rawRecorder, stage]);

  async function finishRecording() {
    if (finalizingRef.current || !mountedRef.current) return;
    finalizingRef.current = true;
    setPhase("submitting");
    clearTimer();
    sseRef.current?.close();
    sseRef.current = null;

    try {
      await stopDualRecorders("complete");
      if (!mountedRef.current) return;
      setPhase("finished");
      await persistAudioAndAdvance();
    } catch (error) {
      if (!mountedRef.current) return;
      setErrorMessage(error instanceof Error ? error.message : "词语流畅性录音保存失败。");
      setPhase("finished");
    } finally {
      finalizingRef.current = false;
    }
  }

  async function playAudioAndResume(file: string) {
    if (!mountedRef.current || phaseRef.current !== "counting") return;
    await stopDualRecorders("replay_guidance");
    await playPromptAudio(`/api/v1/ad-test/banks/moca-8.3-mandarin/assets/tts-audio/${file}`);
    if (!mountedRef.current || phaseRef.current !== "counting") return;
    await startDualRecorders();
    onRecordingStateChange?.({ isRecording: true, secondsLeft });
  }

  const submitEarly = useCallback(
    async (stopReason: Parameters<typeof rawRecorder.stop>[0]) => {
      if (phaseRef.current !== "counting" || finalizingRef.current) return;
      finalizingRef.current = true;
      setErrorMessage("");
      setPhase("submitting");
      clearTimer();
      sseRef.current?.close();
      sseRef.current = null;

      try {
        await stopDualRecorders(stopReason);
        await flushSegments();
        if (!mountedRef.current) return;
        setPhase("finished");
        await persistAudioAndAdvance();
      } catch (error) {
        if (!mountedRef.current) return;
        setErrorMessage(error instanceof Error ? error.message : "词语流畅性录音保存失败。");
        setPhase("finished");
      } finally {
        finalizingRef.current = false;
      }
    },
    [clearTimer, persistAudioAndAdvance, stopDualRecorders]
  );

  const startTest = useCallback(async () => {
    setErrorMessage("");
    persistedAudioRef.current = false;
    finalizingRef.current = false;
    setPhase("counting");
    setSecondsLeft(DURATION_S);
    connectSSE();
    await startDualRecorders();
    onRecordingStateChange?.({ isRecording: true, secondsLeft: DURATION_S });

    const endTime = Date.now() + DURATION_S * 1000;
    timerRef.current = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
      setSecondsLeft(remaining);
      onRecordingStateChange?.({ isRecording: true, secondsLeft: remaining });
      if (remaining <= 0) {
        void submitEarly("timeout");
      }
    }, 200);
  }, [onRecordingStateChange, startDualRecorders, submitEarly]);

  async function flushSegments() {
    const token = localStorage.getItem("auth_token") ?? "";
    await fetch(`/api/v1/ad-test/fluency/flush?token=${encodeURIComponent(token)}`, {
      method: "POST",
    });
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (autoPlayAudioUrl.trim()) {
      onAutoPlayHandled();
    }
  }, [autoPlayAudioUrl, onAutoPlayHandled, startFlow]);

  useEffect(() => {
    if (!mountedRef.current) return;
    if (phase !== "ready") return;
    if (introStartedRef.current) return;
    introStartedRef.current = true;
    startFlow([{ audioUrl: FLUENCY_INTRO_AUDIO_URL }]);
  }, [phase, startFlow]);

  useEffect(() => {
    return () => {
      clearTimer();
      sseRef.current?.close();
      sseRef.current = null;
      asr.stop();
      asr.abort();
      void rawRecorder.stop("unmount");
      rawRecorder.clear();
      releaseSharedCapture();
      cancelFlow();
    };
  }, [asr, cancelFlow, clearTimer, rawRecorder, releaseSharedCapture]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      clearTimer();
      sseRef.current?.close();
      sseRef.current = null;
      cancelFlow();
      if (phaseRef.current !== "counting" && phaseRef.current !== "submitting") {
        return;
      }
      await stopDualRecorders("stage_change");
      const audioBlob = rawRecorder.getMergedBlob();
      if (!persistedAudioRef.current && audioBlob.size > 0) {
        try {
          await uploadAudio(audioBlob, stage);
          persistedAudioRef.current = true;
        } catch {
          // best-effort archival save on transition
        }
      }
      rawRecorder.clear();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  }, [cancelFlow, clearTimer, rawRecorder, stage, stopDualRecorders]);

  useEffect(() => {
    return subscribeDebugPauseRecording(async () => {
      clearTimer();
      sseRef.current?.close();
      sseRef.current = null;
      cancelFlow();
      asr.stop();
      asr.abort();
      await stopDualRecorders("debug_pause");
      rawRecorder.clear();
      releaseSharedCapture();
      setPhase("ready");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    });
  }, [asr, cancelFlow, clearTimer, onRecordingStateChange, rawRecorder, releaseSharedCapture, stopDualRecorders]);

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        phase === "finished" ? (
          <p className="text-center text-sm text-slate-400">
            {errorMessage ? "录音保存失败，请重试本题。" : "等待跳转..."}
          </p>
        ) : (
          <MocaFamilyActionButton
            label={
              phase === "counting"
                ? "我说完了"
                : phase === "submitting"
                  ? "处理中..."
                  : "开始 1 分钟作答"
            }
            onClick={
              phase === "ready" && !isPromptBusy && !disabled
                ? () => void startTest()
                : phase === "counting"
                  ? () => void submitEarly("manual_stop")
                  : undefined
            }
            disabled={disabled || isPromptBusy || phase === "submitting"}
            active={phase === "counting"}
          />
        )
      }
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <div className="rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base leading-7 text-slate-800 shadow-sm">
          请您从现在开始，在一分钟内尽量多说蔬菜的名字。想到一个说一个，重复的不算，不着急，直接开始就可以。
        </div>

        <div className="rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 text-center shadow-sm">
          <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">
            {phase === "ready" ? "准备开始" : phase === "counting" ? "最长剩余时间" : "完成"}
          </div>
          <div className="mt-3 text-6xl font-semibold tracking-tight text-slate-900">
            {secondsLeft}
          </div>
          <div className="text-base font-medium text-slate-500">秒</div>
        </div>

        <AsrTranscriptPanel
          status={asr.status}
          transcript={asr.transcript}
          error={asr.error}
          debug={asr.debug}
          label="实时转写"
          showDebug
          debugTag="fluency-ui-2026-06-04-01"
        />

        {phase === "submitting" ? (
          <p className="text-center text-sm text-slate-500">
            正在结束作答并保存录音...
          </p>
        ) : null}

        {phase === "ready" && isPromptBusy ? (
          <p className="text-center text-sm text-slate-500">请先听完指导语</p>
        ) : null}

        {errorMessage ? (
          <p className="text-center text-sm text-rose-600">{errorMessage}</p>
        ) : null}
      </div>
    </MocaStageFrame>
  );
}
