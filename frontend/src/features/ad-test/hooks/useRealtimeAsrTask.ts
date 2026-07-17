import { useCallback, useEffect, useRef, useState } from "react";
import { getAssessmentBankAssetUrl, uploadAudio } from "@features/ad-test/api/adTestApi";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import { useSerialRawRecorder } from "@features/ad-test/hooks/useSerialRawRecorder";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import type { LlmDialogueEntryInput } from "@features/ad-test/types/llmDialogue";
import { useStreamAsr } from "@shared/asr/useStreamAsr";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import { createMocaNavigationResourceScope } from "@shared/audio/mocaNavigationDiscard";
import {
  registerMocaNavigationDiscardHandler,
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
} from "@shared/audio/transientAudio";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import { openStreamingEventSource } from "@shared/streamingOrigin";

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
  return `/api/v1/ad-test/fluency/${path}`;
}

function fluencyAuthHeaders() {
  return { Authorization: `Bearer ${readToken()}` };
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
  const runActivityRef = useRef(0);
  const navigationResourceScopeRef = useRef(createMocaNavigationResourceScope());

  const rawRecorder = useSerialRawRecorder();
  const { isPromptBusy, startFlow, cancelFlow } = useMocaPromptFlowController();
  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

  const fetchForCurrentActivity = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const controller =
        navigationResourceScopeRef.current.createAbortController();
      try {
        return await fetch(input, { ...init, signal: controller.signal });
      } finally {
        navigationResourceScopeRef.current.releaseAbortController(controller);
      }
    },
    []
  );

  const clearStableTranscriptTimer = useCallback(() => {
    if (stableTranscriptTimerRef.current !== null) {
      window.clearTimeout(stableTranscriptTimerRef.current);
      stableTranscriptTimerRef.current = null;
    }
  }, []);

  const sendSegmentToBackendRef = useRef<
    (text: string, runToken: number) => Promise<void>
  >(async () => {});

  const enqueueSegment = useCallback((text: string) => {
    const runToken = runTokenRef.current;
    segmentQueueRef.current = segmentQueueRef.current
      .catch(() => undefined)
      .then(() => sendSegmentToBackendRef.current(text, runToken));
    return segmentQueueRef.current;
  }, []);

  const commitStableTranscript = useCallback((text: string) => {
    const snapshot = normalizeTranscriptSnapshot(text);
    if (!snapshot) return segmentQueueRef.current;
    const delta = getTranscriptDelta(lastSubmittedTranscriptRef.current, snapshot);
    if (!delta) return segmentQueueRef.current;
    lastSubmittedTranscriptRef.current = snapshot;
    return enqueueSegment(delta);
  }, [enqueueSegment]);

  const handleSegmentSyncError = useCallback((error: unknown) => {
    if (
      !mountedRef.current ||
      !navigationResourceScopeRef.current.isActivityCurrent(
        runActivityRef.current
      ) ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      return;
    }
    const reason = error instanceof Error ? error.message : "未知错误";
    setErrorMessage(`实时转写同步失败：${reason}`);
  }, []);

  const scheduleStableTranscript = useCallback((text: string, isFinal: boolean) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const activity = runActivityRef.current;
    pendingTranscriptRef.current = trimmed;
    clearStableTranscriptTimer();
    if (isFinal) {
      void commitStableTranscript(trimmed).catch(handleSegmentSyncError);
      return;
    }
    stableTranscriptTimerRef.current = window.setTimeout(() => {
      stableTranscriptTimerRef.current = null;
      if (
        !navigationResourceScopeRef.current.isActivityCurrent(activity)
      ) {
        return;
      }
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
      if (
        !mountedRef.current ||
        !acceptBackendSegmentsRef.current ||
        !navigationResourceScopeRef.current.isActivityCurrent(
          runActivityRef.current
        )
      ) {
        return;
      }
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
    runActivityRef.current =
      navigationResourceScopeRef.current.captureActivity();
    return runTokenRef.current;
  }, []);

  const invalidateRun = useCallback(() => {
    runTokenRef.current += 1;
  }, []);

  const isRunActive = useCallback(
    (runToken: number) =>
      mountedRef.current &&
      runToken === runTokenRef.current &&
      navigationResourceScopeRef.current.isActivityCurrent(
        runActivityRef.current
      ),
    []
  );

  const sendSegmentToBackend = useCallback(
    async (text: string, runToken: number) => {
      if (
        !acceptBackendSegmentsRef.current ||
        !isRunActive(runToken)
      ) {
        return;
      }
      const response = await fetchForCurrentActivity(fluencyPath("segment"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...fluencyAuthHeaders() },
        body: JSON.stringify({ text }),
      });
      if (!isRunActive(runToken)) return;
      if (!response.ok) {
        throw new Error(`Stage 8 segment failed: ${response.status}`);
      }
    },
    [fetchForCurrentActivity, isRunActive]
  );
  sendSegmentToBackendRef.current = sendSegmentToBackend;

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

  const persistAudioAndAdvance = useCallback(async (runToken: number) => {
    if (!isRunActive(runToken)) return;
    if (persistedAudioRef.current) {
      if (!isRunActive(runToken)) return;
      onAudioReady(new Blob([], { type: "audio/webm" }), {
        shouldAdvanceStage: true,
        advanceImmediately: true,
        skipAudioUpload: true,
      });
      return;
    }

    const audioBlob = rawRecorder.getMergedBlob();
    if (audioBlob.size > 0) {
      const controller =
        navigationResourceScopeRef.current.createAbortController();
      try {
        await uploadAudio(audioBlob, stage, controller.signal);
      } finally {
        navigationResourceScopeRef.current.releaseAbortController(controller);
      }
    }
    if (!isRunActive(runToken)) return;
    persistedAudioRef.current = true;
    rawRecorder.clear();
    onAudioReady(new Blob([], { type: "audio/webm" }), {
      shouldAdvanceStage: true,
      advanceImmediately: true,
      skipAudioUpload: true,
    });
  }, [isRunActive, onAudioReady, rawRecorder, stage]);

  const finishRecording = useCallback(async () => {
    const runToken = runTokenRef.current;
    if (
      finalizingRef.current ||
      !isRunActive(runToken)
    ) {
      return;
    }
    finalizingRef.current = true;
    recordingEndAtRef.current = null;
    setPhase("submitting");
    clearTimer();
    sseRef.current?.close();
    sseRef.current = null;

    try {
      await stopDualRecorders("complete");
      if (!isRunActive(runToken)) return;
      setPhase("finished");
      await persistAudioAndAdvance(runToken);
    } catch (error) {
      if (!isRunActive(runToken)) return;
      setErrorMessage(error instanceof Error ? error.message : "词语流畅性录音保存失败。");
      setPhase("finished");
    } finally {
      finalizingRef.current = false;
    }
  }, [clearTimer, isRunActive, persistAudioAndAdvance, stopDualRecorders]);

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

  const connectSse = useCallback(async (runToken: number) => {
    const ticketResponse = await fetchForCurrentActivity(
      "/api/v1/ad-test/fluency/stream-ticket",
      {
        method: "POST",
        headers: fluencyAuthHeaders(),
      }
    );
    if (!ticketResponse.ok) {
      throw new Error(`Stage 8 SSE ticket failed: ${ticketResponse.status}`);
    }
    const ticketPayload = (await ticketResponse.json()) as { ticket?: string };
    if (!ticketPayload.ticket) {
      throw new Error("Stage 8 SSE ticket missing");
    }
    if (!isRunActive(runToken)) return;
    const controller =
      navigationResourceScopeRef.current.createAbortController();
    let evt: EventSource;
    try {
      evt = await openStreamingEventSource(
        `${fluencyPath("stream")}?ticket=${encodeURIComponent(ticketPayload.ticket)}`,
        controller.signal
      );
    } finally {
      navigationResourceScopeRef.current.releaseAbortController(controller);
    }
    if (!isRunActive(runToken)) {
      evt.close();
      return;
    }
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
  }, [
    fetchForCurrentActivity,
    finishRecording,
    isRunActive,
    onLlmDialogueEntry,
    playAudioAndResume,
  ]);

  const flushSegments = useCallback(async (runToken: number) => {
    if (!isRunActive(runToken)) return;
    const response = await fetchForCurrentActivity(fluencyPath("flush"), {
      method: "POST",
      headers: fluencyAuthHeaders(),
    });
    if (!isRunActive(runToken)) return;
    if (!response.ok) {
      throw new Error(`Stage 8 flush failed: ${response.status}`);
    }
  }, [fetchForCurrentActivity, isRunActive]);

  const submitEarly = useCallback(
    async (stopReason: Parameters<typeof rawRecorder.stop>[0]) => {
      if (phaseRef.current !== "counting" || finalizingRef.current) return;
      const runToken = runTokenRef.current;
      if (!isRunActive(runToken)) return;
      setErrorMessage("");
      setPhase("submitting");
      recordingEndAtRef.current = null;
      clearTimer();

      try {
        await flushStableTranscriptQueue();
        if (!isRunActive(runToken)) return;
        await stopDualRecorders(stopReason);
        if (!isRunActive(runToken)) return;
        await flushSegments(runToken);
        if (!isRunActive(runToken)) return;
        await finishRecording();
      } catch (error) {
        if (!isRunActive(runToken)) return;
        setErrorMessage(error instanceof Error ? error.message : "词语流畅性录音保存失败。");
        setPhase("finished");
      }
    },
    [
      clearTimer,
      finishRecording,
      flushSegments,
      flushStableTranscriptQueue,
      isRunActive,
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
      const response = await fetchForCurrentActivity(fluencyPath("init"), {
        method: "POST",
        headers: fluencyAuthHeaders(),
      });
      if (!isRunActive(runToken)) return;
      if (!response.ok) throw new Error(`Stage 8 initialization failed: ${response.status}`);
      await connectSse(runToken);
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
    fetchForCurrentActivity,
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

  const discardCurrentActivity = useCallback(async () => {
    acceptBackendSegmentsRef.current = false;
    invalidateRun();
    navigationResourceScopeRef.current.invalidate();
    clearIntroAutoStartTimer();
    clearStableTranscriptTimer();
    clearTimer();
    recordingEndAtRef.current = null;
    submitTimeoutRef.current = () => {};
    pendingTranscriptRef.current = "";
    lastSubmittedTranscriptRef.current = "";
    pendingPromptAudioFileRef.current = "";
    segmentQueueRef.current = Promise.resolve();
    sseRef.current?.close();
    sseRef.current = null;
    cancelFlow();
    asrRef.current.stop();
    asrRef.current.abort();
    releaseSharedCapture();
    await rawRecorder.stop("debug_pause");
    rawRecorder.clear();
    finalizingRef.current = false;
    phaseRef.current = "ready";
    setPhase("ready");
    setSecondsLeft(DURATION_S);
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
  }, [
    cancelFlow,
    clearIntroAutoStartTimer,
    clearStableTranscriptTimer,
    clearTimer,
    invalidateRun,
    onRecordingStateChange,
    rawRecorder,
    releaseSharedCapture,
  ]);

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
      navigationResourceScopeRef.current.invalidate();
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
      await discardCurrentActivity();
    });
  }, [discardCurrentActivity]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerMocaNavigationDiscardHandler(() =>
      discardCurrentActivity()
    );
  }, [discardCurrentActivity]);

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
