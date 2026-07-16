import { useCallback, useEffect, useRef, useState } from "react";
import { getAssessmentBankAssetUrl, uploadAudio } from "@features/ad-test/api/adTestApi";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import { useSerialRawRecorder } from "@features/ad-test/hooks/useSerialRawRecorder";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import type { LlmDialogueEntryInput } from "@features/ad-test/types/llmDialogue";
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
  onLlmDialogueEntry?: (entry: LlmDialogueEntryInput) => void;
};

const DURATION_S = 60;
const INTRO_AUTO_START_DELAY_MS = 500;
const STABLE_TRANSCRIPT_DELAY_MS = 700;
const FLUENCY_INTRO_AUDIO_URL = getAssessmentBankAssetUrl(
  "moca-8.3-mandarin",
  "tts-audio/08-verbal-fluency-intro.mp3"
);

function readToken() {
  return localStorage.getItem("auth_token") ?? "";
}

function fluencyPath(path: "init" | "segment" | "flush" | "stream") {
  return `/api/v1/ad-test/fluency/${path}?token=${encodeURIComponent(readToken())}`;
}

function normalizeTranscriptSnapshot(value: string) {
  return value.replace(/[，,。；;、\s]/g, "").trim();
}

function getTranscriptDelta(previous: string, current: string) {
  if (!previous || !current.startsWith(previous)) return current;
  return current.slice(previous.length);
}

export function useRealtimeAsrTask({
  stage,
  disabled = false,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  onLlmDialogueEntry,
}: UseRealtimeAsrTaskOptions) {
  const [phase, setPhase] = useState<FluencyPhase>("ready");
  const [secondsLeft, setSecondsLeft] = useState(DURATION_S);
  const [errorMessage, setErrorMessage] = useState("");
  const [introPlaybackFailed, setIntroPlaybackFailed] = useState(false);
  const [promptPlaybackError, setPromptPlaybackError] = useState("");

  const timerRef = useRef<number | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const sharedCaptureRef = useRef<MediaStream | null>(null);
  const finalizingRef = useRef(false);
  const persistedAudioRef = useRef(false);
  const mountedRef = useRef(false);
  const phaseRef = useRef<FluencyPhase>("ready");
  const introStartedRef = useRef(false);
  const acceptBackendSegmentsRef = useRef(true);
  const pendingPromptAudioFileRef = useRef("");
  const recordingEndAtRef = useRef<number | null>(null);
  const submitTimeoutRef = useRef<() => void>(() => {});
  const introAutoStartTimerRef = useRef<number | null>(null);
  const stableTranscriptTimerRef = useRef<number | null>(null);
  const pendingTranscriptRef = useRef("");
  const lastSubmittedTranscriptRef = useRef("");
  const segmentQueueRef = useRef<Promise<void>>(Promise.resolve());
  const startTestRef = useRef<() => Promise<void>>(async () => {});
  const runTokenRef = useRef(0);

  const rawRecorder = useSerialRawRecorder();
  const { isPromptBusy, startFlow, cancelFlow } = useMocaPromptFlowController();
  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

  const sendSegmentToBackend = useCallback(async (text: string) => {
    if (!acceptBackendSegmentsRef.current) return;
    const response = await fetch(fluencyPath("segment"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!response.ok) {
      throw new Error(`Stage 8 segment failed: ${response.status}`);
    }
  }, []);

  const clearStableTranscriptTimer = useCallback(() => {
    if (stableTranscriptTimerRef.current !== null) {
      window.clearTimeout(stableTranscriptTimerRef.current);
      stableTranscriptTimerRef.current = null;
    }
  }, []);

  const enqueueSegment = useCallback((text: string) => {
    segmentQueueRef.current = segmentQueueRef.current
      .catch(() => undefined)
      .then(() => sendSegmentToBackend(text));
    return segmentQueueRef.current;
  }, [sendSegmentToBackend]);

  const commitStableTranscript = useCallback((text: string) => {
    const snapshot = normalizeTranscriptSnapshot(text);
    if (!snapshot) return segmentQueueRef.current;
    const delta = getTranscriptDelta(lastSubmittedTranscriptRef.current, snapshot);
    if (!delta) return segmentQueueRef.current;
    lastSubmittedTranscriptRef.current = snapshot;
    return enqueueSegment(delta);
  }, [enqueueSegment]);

  const handleSegmentSyncError = useCallback((error: unknown) => {
    if (!mountedRef.current) return;
    const reason = error instanceof Error ? error.message : "未知错误";
    setErrorMessage(`实时转写同步失败：${reason}`);
  }, []);

  const scheduleStableTranscript = useCallback((text: string, isFinal: boolean) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    pendingTranscriptRef.current = trimmed;
    clearStableTranscriptTimer();
    if (isFinal) {
      void commitStableTranscript(trimmed).catch(handleSegmentSyncError);
      return;
    }
    stableTranscriptTimerRef.current = window.setTimeout(() => {
      stableTranscriptTimerRef.current = null;
      void commitStableTranscript(pendingTranscriptRef.current).catch(handleSegmentSyncError);
    }, STABLE_TRANSCRIPT_DELAY_MS);
  }, [clearStableTranscriptTimer, commitStableTranscript, handleSegmentSyncError]);

  const flushStableTranscriptQueue = useCallback(async () => {
    clearStableTranscriptTimer();
    if (pendingTranscriptRef.current) {
      await commitStableTranscript(pendingTranscriptRef.current);
    }
    await segmentQueueRef.current;
  }, [clearStableTranscriptTimer, commitStableTranscript]);

  const asr = useStreamAsr({
    stage: 8,
    onTranscript: (text, isFinal) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      scheduleStableTranscript(trimmed, isFinal);
      if (isFinal) {
        onLlmDialogueEntry?.({ stage: 8, speaker: "participant", content: trimmed });
      }
    },
  });
  const asrRef = useRef(asr);
  asrRef.current = asr;

  const playPromptAudio = useCallback((url: string) => {
    return new Promise<boolean>((resolve) => {
      playExclusiveAudioUrl(url, {
        unlockAudio,
        onStarted: () => dismissAudioAutoplayBlocked(),
        onEnded: () => resolve(true),
        onError: () => {
          notifyAudioAutoplayBlocked();
          resolve(false);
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

  const clearIntroAutoStartTimer = useCallback(() => {
    if (introAutoStartTimerRef.current !== null) {
      window.clearTimeout(introAutoStartTimerRef.current);
      introAutoStartTimerRef.current = null;
    }
  }, []);

  const beginRun = useCallback(() => {
    runTokenRef.current += 1;
    return runTokenRef.current;
  }, []);

  const invalidateRun = useCallback(() => {
    runTokenRef.current += 1;
  }, []);

  const isRunActive = useCallback(
    (runToken: number) =>
      mountedRef.current && runToken === runTokenRef.current,
    []
  );

  const stopDualRecorders = useCallback(
    async (stopReason: Parameters<typeof rawRecorder.stop>[0]) => {
      clearTimer();
      asrRef.current.stop();
      asrRef.current.abort();
      await rawRecorder.stop(stopReason);
      releaseSharedCapture();
      onRecordingStateChange?.({ isRecording: false, secondsLeft: 0 });
    },
    [clearTimer, onRecordingStateChange, rawRecorder, releaseSharedCapture]
  );

  const startDualRecorders = useCallback(async (runToken?: number) => {
    await stopDualRecorders("restart");
    if (runToken !== undefined && !isRunActive(runToken)) return false;
    const baseStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: { ideal: 1 },
        echoCancellation: { ideal: false },
        noiseSuppression: { ideal: false },
        autoGainControl: { ideal: true },
      },
    });
    if (runToken !== undefined && !isRunActive(runToken)) {
      baseStream.getTracks().forEach((track) => track.stop());
      return false;
    }
    sharedCaptureRef.current = baseStream;

    const asrStream = new MediaStream(baseStream.getTracks().map((track) => track.clone()));
    const rawStream = new MediaStream(baseStream.getTracks().map((track) => track.clone()));
    await asrRef.current.start(asrStream);
    if (runToken !== undefined && !isRunActive(runToken)) {
      asrRef.current.stop();
      asrRef.current.abort();
      asrStream.getTracks().forEach((track) => track.stop());
      rawStream.getTracks().forEach((track) => track.stop());
      releaseSharedCapture();
      return false;
    }
    await rawRecorder.start(rawStream);
    if (runToken !== undefined && !isRunActive(runToken)) {
      await stopDualRecorders("stage_change");
      return false;
    }
    return true;
  }, [isRunActive, rawRecorder, releaseSharedCapture, stopDualRecorders]);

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
    recordingEndAtRef.current = null;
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
      const runToken = runTokenRef.current;
      if (!isRunActive(runToken) || phaseRef.current !== "counting") return;
      pendingPromptAudioFileRef.current = file;
      await stopDualRecorders("replay_guidance");
      if (!isRunActive(runToken)) return;
      const played = await playPromptAudio(
        `/api/v1/ad-test/banks/moca-8.3-mandarin/assets/tts-audio/${file}`
      );
      if (!played) {
        if (isRunActive(runToken)) {
          setPromptPlaybackError("提示音未播放，请重播当前提示语后继续作答。");
        }
        return;
      }
      if (!isRunActive(runToken) || phaseRef.current !== "counting") return;
      setPromptPlaybackError("");
      const started = await startDualRecorders(runToken);
      if (!started || !isRunActive(runToken)) return;
      const endAt = recordingEndAtRef.current;
      if (endAt !== null) {
        const resumeCountdown = () => {
          if (!isRunActive(runToken)) {
            clearTimer();
            return;
          }
          const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
          setSecondsLeft(remaining);
          onRecordingStateChange?.({ isRecording: true, secondsLeft: remaining });
          if (remaining <= 0) {
            clearTimer();
            submitTimeoutRef.current();
          }
        };
        resumeCountdown();
        if (Date.now() < endAt) {
          timerRef.current = window.setInterval(resumeCountdown, 200);
        }
      }
    },
    [
      clearTimer,
      isRunActive,
      onRecordingStateChange,
      playPromptAudio,
      startDualRecorders,
      stopDualRecorders,
    ]
  );

  const replayPromptAudio = useCallback(() => {
    const file = pendingPromptAudioFileRef.current;
    if (file) {
      void playAudioAndResume(file);
    }
  }, [playAudioAndResume]);

  const connectSse = useCallback((runToken: number) => {
    const evt = new EventSource(fluencyPath("stream"));
    sseRef.current = evt;

    evt.addEventListener("play_audio", (e) => {
      if (!isRunActive(runToken)) return;
      const data = JSON.parse(e.data) as { file?: string };
      if (data.file) {
        if (data.file === "08-verbal-fluency-reminder.mp3") {
          onLlmDialogueEntry?.({
            stage: 8,
            speaker: "examiner",
            content: "请继续尽量多说蔬菜的名字。",
          });
        }
        void playAudioAndResume(data.file);
      }
    });

    evt.addEventListener("stop_llm", () => {
      if (!isRunActive(runToken)) return;
      acceptBackendSegmentsRef.current = false;
    });

    evt.addEventListener("task_complete", () => {
      if (!isRunActive(runToken)) return;
      onLlmDialogueEntry?.({ stage: 8, speaker: "system", content: "本题作答已结束。" });
      void finishRecording();
    });

    evt.onerror = () => {
      evt.close();
      if (sseRef.current === evt) {
        sseRef.current = null;
      }
    };
  }, [finishRecording, isRunActive, onLlmDialogueEntry, playAudioAndResume]);

  const flushSegments = useCallback(async () => {
    const response = await fetch(fluencyPath("flush"), { method: "POST" });
    if (!response.ok) {
      throw new Error(`Stage 8 flush failed: ${response.status}`);
    }
  }, []);

  const submitEarly = useCallback(
    async (stopReason: Parameters<typeof rawRecorder.stop>[0]) => {
      if (phaseRef.current !== "counting" || finalizingRef.current) return;
      setErrorMessage("");
      setPhase("submitting");
      recordingEndAtRef.current = null;
      clearTimer();

      try {
        await flushStableTranscriptQueue();
        await stopDualRecorders(stopReason);
        await flushSegments();
        await finishRecording();
      } catch (error) {
        if (!mountedRef.current) return;
        setErrorMessage(error instanceof Error ? error.message : "词语流畅性录音保存失败。");
        setPhase("finished");
      }
    },
    [
      clearTimer,
      finishRecording,
      flushSegments,
      flushStableTranscriptQueue,
      rawRecorder,
      stopDualRecorders,
    ]
  );

  useEffect(() => {
    submitTimeoutRef.current = () => {
      void submitEarly("timeout");
    };
  }, [submitEarly]);

  const startTest = useCallback(async () => {
    if (
      phaseRef.current !== "ready" ||
      disabled ||
      isPromptBusy ||
      introPlaybackFailed
    ) {
      return;
    }
    clearIntroAutoStartTimer();
    const runToken = beginRun();
    setErrorMessage("");
    persistedAudioRef.current = false;
    finalizingRef.current = false;
    acceptBackendSegmentsRef.current = true;
    clearStableTranscriptTimer();
    pendingTranscriptRef.current = "";
    lastSubmittedTranscriptRef.current = "";
    segmentQueueRef.current = Promise.resolve();
    phaseRef.current = "counting";
    setPhase("counting");
    setSecondsLeft(DURATION_S);
    try {
      const response = await fetch(fluencyPath("init"), { method: "POST" });
      if (!response.ok) throw new Error(`Stage 8 initialization failed: ${response.status}`);
    } catch {
      if (!isRunActive(runToken)) return;
      phaseRef.current = "ready";
      setPhase("ready");
      setErrorMessage("无法初始化本题，请检查连接后重试。");
      return;
    }
    if (!isRunActive(runToken)) return;
    onLlmDialogueEntry?.({
      stage: 8,
      speaker: "examiner",
      content: "请从现在开始，在一分钟内尽量多说蔬菜的名字。想到一个说一个，重复的不算。",
    });
    connectSse(runToken);
    let started = false;
    try {
      started = await startDualRecorders(runToken);
    } catch (error) {
      if (!isRunActive(runToken)) return;
      phaseRef.current = "ready";
      setPhase("ready");
      setIntroPlaybackFailed(true);
      setErrorMessage(error instanceof Error ? error.message : "麦克风启动失败，请重播提示语后重试。");
      return;
    }
    if (!started || !isRunActive(runToken)) return;
    onRecordingStateChange?.({ isRecording: true, secondsLeft: DURATION_S });

    const endTime = Date.now() + DURATION_S * 1000;
    recordingEndAtRef.current = endTime;
    timerRef.current = window.setInterval(() => {
      if (!isRunActive(runToken)) {
        clearTimer();
        return;
      }
      const remaining = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
      setSecondsLeft(remaining);
      onRecordingStateChange?.({ isRecording: true, secondsLeft: remaining });
      if (remaining <= 0) {
        void submitEarly("timeout");
      }
    }, 200);
  }, [
    beginRun,
    clearStableTranscriptTimer,
    clearIntroAutoStartTimer,
    clearTimer,
    connectSse,
    disabled,
    introPlaybackFailed,
    isRunActive,
    isPromptBusy,
    onRecordingStateChange,
    onLlmDialogueEntry,
    startDualRecorders,
    submitEarly,
  ]);

  startTestRef.current = startTest;

  const scheduleIntroAutoStart = useCallback(() => {
    clearIntroAutoStartTimer();
    introAutoStartTimerRef.current = window.setTimeout(() => {
      introAutoStartTimerRef.current = null;
      if (!mountedRef.current || phaseRef.current !== "ready") return;
      void startTestRef.current();
    }, INTRO_AUTO_START_DELAY_MS);
  }, [clearIntroAutoStartTimer]);

  const replayIntroPrompt = useCallback(() => {
    clearIntroAutoStartTimer();
    setIntroPlaybackFailed(false);
    setErrorMessage("");
    startFlow([{ audioUrl: FLUENCY_INTRO_AUDIO_URL }], {
      onSequenceStart: () => {
        setIntroPlaybackFailed(false);
        setErrorMessage("");
      },
      onSequenceError: () => {
        setIntroPlaybackFailed(true);
        setErrorMessage("引导音频未播放，请检查网络或音量后重播当前提示语。");
      },
      onSequenceEnd: scheduleIntroAutoStart,
    });
  }, [clearIntroAutoStartTimer, scheduleIntroAutoStart, startFlow]);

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
    replayIntroPrompt();
  }, [phase, replayIntroPrompt]);

  useEffect(() => {
    return () => {
      // React StrictMode replays mount effects in DEV. Allow the second setup
      // to restart the introduction after this cleanup stops its first attempt.
      introStartedRef.current = false;
      invalidateRun();
      clearIntroAutoStartTimer();
      clearStableTranscriptTimer();
      clearTimer();
      sseRef.current?.close();
      sseRef.current = null;
      asrRef.current.stop();
      asrRef.current.abort();
      void rawRecorder.stop("unmount");
      rawRecorder.clear();
      releaseSharedCapture();
      cancelFlow();
    };
  }, [
    cancelFlow,
    clearIntroAutoStartTimer,
    clearStableTranscriptTimer,
    clearTimer,
    invalidateRun,
    rawRecorder,
    releaseSharedCapture,
  ]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      invalidateRun();
      clearIntroAutoStartTimer();
      clearStableTranscriptTimer();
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
  }, [
    cancelFlow,
    clearIntroAutoStartTimer,
    clearStableTranscriptTimer,
    clearTimer,
    invalidateRun,
    rawRecorder,
    stage,
    stopDualRecorders,
  ]);

  useEffect(() => {
    return subscribeDebugPauseRecording(async () => {
      invalidateRun();
      clearIntroAutoStartTimer();
      clearStableTranscriptTimer();
      clearTimer();
      sseRef.current?.close();
      sseRef.current = null;
      cancelFlow();
      asrRef.current.stop();
      asrRef.current.abort();
      await stopDualRecorders("debug_pause");
      rawRecorder.clear();
      releaseSharedCapture();
      setPhase("ready");
      onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
    });
  }, [
    cancelFlow,
    clearIntroAutoStartTimer,
    clearStableTranscriptTimer,
    clearTimer,
    invalidateRun,
    onRecordingStateChange,
    rawRecorder,
    releaseSharedCapture,
    stopDualRecorders,
  ]);

  return {
    phase,
    secondsLeft,
    errorMessage,
    introPlaybackFailed,
    promptPlaybackError,
    isPromptBusy,
    asr,
    startTest,
    replayIntroPrompt,
    replayPromptAudio,
    submitEarly,
  };
}
