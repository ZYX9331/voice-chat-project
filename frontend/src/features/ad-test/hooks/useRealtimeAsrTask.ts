import { useCallback, useEffect, useRef, useState } from "react";
import { getAssessmentBankAssetUrl, uploadAudio } from "@features/ad-test/api/adTestApi";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import { useSerialRawRecorder } from "@features/ad-test/hooks/useSerialRawRecorder";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import { useStreamAsr } from "@shared/asr/useStreamAsr";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import {
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
} from "@shared/audio/transientAudio";
import { useCompatibility } from "@shared/runtime/useCompatibility";

type RecordingState = { isRecording: boolean; secondsLeft: number | null };
type FluencyPhase = "ready" | "counting" | "submitting" | "finished";

type UseRealtimeAsrTaskOptions = {
  stage: TestStage;
  disabled?: boolean;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: AdTestAudioReadyOptions) => void;
  onRecordingStateChange?: (s: RecordingState) => void;
};

const DURATION_S = 60;
const FLUENCY_INTRO_AUDIO_URL = getAssessmentBankAssetUrl(
  "moca-8.3-mandarin",
  "tts-audio/08-verbal-fluency-intro.mp3"
);

function readToken() {
  return localStorage.getItem("auth_token") ?? "";
}

function fluencyPath(path: "segment" | "flush" | "stream") {
  return `/api/v1/ad-test/fluency/${path}?token=${encodeURIComponent(readToken())}`;
}

export function useRealtimeAsrTask({
  stage,
  disabled = false,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
}: UseRealtimeAsrTaskOptions) {
  const [phase, setPhase] = useState<FluencyPhase>("ready");
  const [secondsLeft, setSecondsLeft] = useState(DURATION_S);
  const [errorMessage, setErrorMessage] = useState("");

  const timerRef = useRef<number | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const sharedCaptureRef = useRef<MediaStream | null>(null);
  const finalizingRef = useRef(false);
  const persistedAudioRef = useRef(false);
  const mountedRef = useRef(false);
  const phaseRef = useRef<FluencyPhase>("ready");
  const introStartedRef = useRef(false);
  const acceptBackendSegmentsRef = useRef(true);

  const rawRecorder = useSerialRawRecorder();
  const { isPromptBusy, startFlow, cancelFlow } = useMocaPromptFlowController();
  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

  const sendSegmentToBackend = useCallback(async (text: string) => {
    if (!acceptBackendSegmentsRef.current) return;
    try {
      await fetch(fluencyPath("segment"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
    } catch {
      // best-effort streaming signal
    }
  }, []);

  const asr = useStreamAsr({
    stage: 8,
    onTranscript: (text) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      void sendSegmentToBackend(trimmed);
    },
  });

  const playPromptAudio = useCallback((url: string) => {
    return new Promise<void>((resolve) => {
      playExclusiveAudioUrl(url, {
        unlockAudio,
        onStarted: () => dismissAudioAutoplayBlocked(),
        onEnded: () => resolve(),
        onError: () => {
          notifyAudioAutoplayBlocked();
          resolve();
        },
      });
    });
  }, [unlockAudio, dismissAudioAutoplayBlocked, notifyAudioAutoplayBlocked]);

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

  const finishRecording = useCallback(async () => {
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
  }, [clearTimer, persistAudioAndAdvance, stopDualRecorders]);

  const playAudioAndResume = useCallback(
    async (file: string) => {
      if (!mountedRef.current || phaseRef.current !== "counting") return;
      await stopDualRecorders("replay_guidance");
      await playPromptAudio(`/api/v1/ad-test/banks/moca-8.3-mandarin/assets/tts-audio/${file}`);
      if (!mountedRef.current || phaseRef.current !== "counting") return;
      await startDualRecorders();
      onRecordingStateChange?.({ isRecording: true, secondsLeft });
    },
    [onRecordingStateChange, playPromptAudio, secondsLeft, startDualRecorders, stopDualRecorders]
  );

  const connectSse = useCallback(() => {
    const evt = new EventSource(fluencyPath("stream"));
    sseRef.current = evt;

    evt.addEventListener("play_audio", (e) => {
      if (!mountedRef.current) return;
      const data = JSON.parse(e.data) as { file?: string };
      if (data.file) {
        void playAudioAndResume(data.file);
      }
    });

    evt.addEventListener("stop_llm", () => {
      acceptBackendSegmentsRef.current = false;
    });

    evt.addEventListener("task_complete", () => {
      if (!mountedRef.current) return;
      void finishRecording();
    });

    evt.onerror = () => {
      evt.close();
      sseRef.current = null;
    };
  }, [finishRecording, playAudioAndResume]);

  const flushSegments = useCallback(async () => {
    await fetch(fluencyPath("flush"), { method: "POST" });
  }, []);

  const submitEarly = useCallback(
    async (stopReason: Parameters<typeof rawRecorder.stop>[0]) => {
      if (phaseRef.current !== "counting" || finalizingRef.current) return;
      setErrorMessage("");
      setPhase("submitting");
      clearTimer();

      try {
        await stopDualRecorders(stopReason);
        await flushSegments();
      } catch (error) {
        if (!mountedRef.current) return;
        setErrorMessage(error instanceof Error ? error.message : "词语流畅性录音保存失败。");
        setPhase("finished");
      }
    },
    [clearTimer, flushSegments, stopDualRecorders]
  );

  const startTest = useCallback(async () => {
    if (disabled) return;
    setErrorMessage("");
    persistedAudioRef.current = false;
    finalizingRef.current = false;
    acceptBackendSegmentsRef.current = true;
    setPhase("counting");
    setSecondsLeft(DURATION_S);
    connectSse();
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
  }, [connectSse, disabled, onRecordingStateChange, startDualRecorders, submitEarly]);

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
  }, [autoPlayAudioUrl, onAutoPlayHandled]);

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

  return {
    phase,
    secondsLeft,
    errorMessage,
    isPromptBusy,
    asr,
    startTest,
    submitEarly,
  };
}
