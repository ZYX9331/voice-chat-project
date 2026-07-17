import { useCallback, useEffect, useRef, useState } from "react";
import { useAudioRecorder } from "@features/ad-test/hooks/useAudioRecorder";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import { preheatAudioUrls } from "@shared/audio/preheatedAudio";
import type { AsrStatus } from "@shared/asr/useStreamAsr";
import { createMocaNavigationResourceScope } from "@shared/audio/mocaNavigationDiscard";
import {
  registerMocaNavigationDiscardHandler,
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
} from "@shared/audio/transientAudio";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import { getStreamingHttpCandidateUrls } from "@shared/streamingOrigin";

type RecordingState = { isRecording: boolean; secondsLeft: number | null };
type RuntimePhase = "booting" | "playing" | "listening" | "thinking" | "done";
type SsePayload = Record<string, unknown>;
type CustomEventHandlers = Record<string, (payload: SsePayload) => void>;
type PendingSubmission = { id: string; audioBlob: Blob | null };
type SubmissionPayload = {
  transcript?: string;
  events?: unknown;
  asr_status?: string;
  retry?: boolean;
  error?: string;
};
type SubmitPending = (submission: PendingSubmission, recovery: boolean) => Promise<void>;

type RecorderOptions = {
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  minRecordingMs?: number;
};

type UseSseDrivenMocaStageOptions = {
  disabled?: boolean;
  streamPath: string;
  streamTicketPath?: string;
  resumePath?: string;
  resumeBeforeInit?: boolean;
  initPath: string;
  submitPath: string;
  audioDonePath: string;
  audioFileName: string;
  stopPath?: string;
  getAudioUrl?: (file: string) => string;
  initialAudioFiles?: string[];
  getAudioFiles?: (payload: SsePayload) => string[];
  protectedAudioPath?: (audioId: string) => string;
  useAuthorizationHeader?: boolean;
  defaultTimeoutSeconds?: number;
  recorderOptions?: RecorderOptions;
  uploadStatusText?: string;
  emptyTranscriptText?: string;
  transcriptUnavailableText?: string;
  onRecordingStateChange?: (state: RecordingState) => void;
  onRecorderStreamStart?: (stream: MediaStream) => void | Promise<void>;
  onRecorderStreamStop?: () => void | string | Promise<void | string>;
  getRealtimeTranscript?: () => string | Promise<string>;
  realtimeTranscriptSource?: boolean;
  onPlayAudio?: (payload: SsePayload) => void;
  onStartRecording?: (payload: SsePayload) => void;
  onTranscript?: (transcript: string) => void;
  onTaskComplete?: (payload: SsePayload) => void;
  onDebugPause?: () => void;
  customEvents?: CustomEventHandlers;
  shouldUseFreeSilence?: (payload: SsePayload) => boolean;
  shouldRecordUntilManualStop?: (payload: SsePayload) => boolean;
};

const DEFAULT_TIMEOUT_SECONDS = 30;
const FREE_SILENCE_TIMEOUT_MS = 8000;
const INPUT_ACTIVITY_THRESHOLD = 0.045;
const AUDIO_SUBMIT_TIMEOUT_MS = 55_000;

function readToken() {
  return localStorage.getItem(AUTH_TOKEN_KEY) ?? "";
}

function appendToken(path: string) {
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}token=${encodeURIComponent(readToken())}`;
}

function parseSsePayload(raw: MessageEvent<string>): SsePayload {
  try {
    const parsed = JSON.parse(raw.data);
    return parsed && typeof parsed === "object" ? (parsed as SsePayload) : {};
  } catch {
    return {};
  }
}

function getFiles(payload: SsePayload) {
  return Array.isArray(payload.files) ? payload.files.filter((file) => typeof file === "string") : [];
}

function getTimeoutSeconds(payload: SsePayload, fallback: number) {
  return typeof payload.timeout_seconds === "number" ? payload.timeout_seconds : fallback;
}

function getAudioId(payload: SsePayload) {
  return typeof payload.audio_id === "string" ? payload.audio_id : null;
}

function getInitFallbackEvents(payload: unknown): SsePayload[] {
  if (!payload || typeof payload !== "object") return [];
  const events = (payload as { events?: unknown }).events;
  return Array.isArray(events)
    ? events.filter((event): event is SsePayload => Boolean(event) && typeof event === "object")
    : [];
}

function createSubmissionId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useSseDrivenMocaStage(options: UseSseDrivenMocaStageOptions) {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);
  const recorderStartTokenRef = useRef(0);
  const navigationActivityScopeRef = useRef(createMocaNavigationResourceScope());
  const navigationActivityRef = useRef(
    navigationActivityScopeRef.current.captureActivity()
  );
  const navigationDiscardedRef = useRef(false);

  const recorder = useAudioRecorder({
    autoStopOnSilence: options.recorderOptions?.autoStopOnSilence ?? true,
    silenceMs: options.recorderOptions?.silenceMs ?? 1200,
    minRecordingMs: options.recorderOptions?.minRecordingMs ?? 600,
    onStreamReady: async (stream) => {
      const onRecorderStreamStart = optionsRef.current.onRecorderStreamStart;
      if (!onRecorderStreamStart) return;
      const activity = navigationActivityScopeRef.current.captureActivity();
      const startToken = recorderStartTokenRef.current;
      const asrStream = new MediaStream(
        stream.getTracks().map((track) => track.clone())
      );
      await onRecorderStreamStart(asrStream);
      if (
        startToken !== recorderStartTokenRef.current ||
        !navigationActivityScopeRef.current.isActivityCurrent(activity)
      ) {
        asrStream.getTracks().forEach((track) => track.stop());
      }
    },
    onStreamStopped: async () => {
      await optionsRef.current.onRecorderStreamStop?.();
    },
  });
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;

  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

  const [phase, setPhase] = useState<RuntimePhase>("booting");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [latestTranscript, setLatestTranscript] = useState("");
  const [audioPlaybackError, setAudioPlaybackError] = useState("");
  const [submissionError, setSubmissionError] = useState("");

  const sseRef = useRef<EventSource | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const freeSilenceTimerRef = useRef<number | null>(null);
  const freeLastActivityAtRef = useRef<number | null>(null);
  const freeSilenceActiveRef = useRef(false);
  const didInitRef = useRef(false);
  const hasInitializedSessionRef = useRef(false);
  const mountedRef = useRef(false);
  const isSubmittingRef = useRef(false);
  const discardNextBlobRef = useRef(false);
  const pendingStopAfterSubmitRef = useRef(false);
  const skipPendingStartRecordingRef = useRef(false);
  const recorderStatusRef = useRef(recorder.status);
  const secondsLeftRef = useRef<number | null>(null);
  const pendingAudioFilesRef = useRef<string[]>([]);
  const pendingAudioIdRef = useRef<string | null>(null);
  const audioPlaybackBlockedRef = useRef(false);
  const reconnectingRef = useRef(false);
  const reconnectSseRef = useRef<() => void>(() => {});
  const dispatchSseEventRef = useRef<(payload: SsePayload) => void>(() => {});
  const bootstrapAttemptRef = useRef(0);
  const initialAudioPreheatedRef = useRef(false);
  const pendingSubmissionRef = useRef<PendingSubmission | null>(null);
  const submitPendingRef = useRef<SubmitPending>(async () => {});
  const connectingEventSourcesRef = useRef(new Set<EventSource>());
  const reconnectTimerKeyRef = useRef(Symbol("sse-reconnect"));
  const stopAfterSubmitTimerKeyRef = useRef(Symbol("stop-after-submit"));

  const isActivityCurrent = useCallback(
    (activity: number) =>
      mountedRef.current &&
      !navigationDiscardedRef.current &&
      navigationActivityScopeRef.current.isActivityCurrent(activity),
    []
  );

  const fetchForActivity = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const controller =
        navigationActivityScopeRef.current.createAbortController();
      const inputSignal = init?.signal;
      const abortFromInput = () => controller.abort();
      if (inputSignal?.aborted) {
        controller.abort();
      } else {
        inputSignal?.addEventListener("abort", abortFromInput, { once: true });
      }
      try {
        return await fetch(input, { ...init, signal: controller.signal });
      } finally {
        inputSignal?.removeEventListener("abort", abortFromInput);
        navigationActivityScopeRef.current.releaseAbortController(controller);
      }
    },
    []
  );

  useEffect(() => {
    if (initialAudioPreheatedRef.current) return;
    const { getAudioUrl, initialAudioFiles } = optionsRef.current;
    if (!getAudioUrl || !initialAudioFiles?.length) return;
    initialAudioPreheatedRef.current = true;
    void preheatAudioUrls(initialAudioFiles.map(getAudioUrl));
  }, []);

  useEffect(() => {
    recorderStatusRef.current = recorder.status;
  }, [recorder.status]);

  const notifyRecordingState = useCallback((state: RecordingState) => {
    optionsRef.current.onRecordingStateChange?.(state);
  }, []);

  const updateSecondsLeft = useCallback((value: number | null) => {
    secondsLeftRef.current = value;
    setSecondsLeft(value);
  }, []);

  const notifyTranscript = useCallback((transcript: string | undefined) => {
    const normalized = transcript?.trim() || "";
    if (normalized) optionsRef.current.onTranscript?.(normalized);
  }, []);

  const dispatchResponseFallbackEvents = useCallback((payload: unknown) => {
    for (const event of getInitFallbackEvents(payload)) {
      dispatchSseEventRef.current(event);
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (freeSilenceTimerRef.current !== null) {
      window.clearInterval(freeSilenceTimerRef.current);
      freeSilenceTimerRef.current = null;
    }
    freeSilenceActiveRef.current = false;
    updateSecondsLeft(null);
  }, [updateSecondsLeft]);

  const post = useCallback(async (
    path: string,
    body?: BodyInit | null,
    contentType?: string,
    signal?: AbortSignal
  ) => {
    const headers: Record<string, string> = {};
    if (contentType) headers["Content-Type"] = contentType;
    const useAuthorizationHeader = Boolean(optionsRef.current.useAuthorizationHeader);
    if (useAuthorizationHeader) {
      headers.Authorization = `Bearer ${readToken()}`;
    }
    return fetchForActivity(useAuthorizationHeader ? path : appendToken(path), {
      method: "POST",
      headers,
      body: body ?? undefined,
      signal,
    });
  }, [fetchForActivity]);

  const postWithTimeout = useCallback(async (path: string, body: FormData) => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), AUDIO_SUBMIT_TIMEOUT_MS);
    navigationActivityScopeRef.current.trackTimer(controller, () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    });
    try {
      return await post(path, body, undefined, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("音频提交超时，正在保留本次录音以便恢复。");
      }
      throw error;
    } finally {
      window.clearTimeout(timeoutId);
      navigationActivityScopeRef.current.releaseTimer(controller);
    }
  }, [post]);

  const postWithAuthorization = useCallback(async (path: string) => {
    return fetchForActivity(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${readToken()}` },
    });
  }, [fetchForActivity]);

  const postStopStage = useCallback(
    async (path: string) => {
      const activity = navigationActivityScopeRef.current.captureActivity();
      const response = await post(path);
      if (!isActivityCurrent(activity)) return;
      if (response.ok) {
        const payload = await response.json().catch(() => null);
        if (!isActivityCurrent(activity)) return;
        dispatchResponseFallbackEvents(payload);
      }
    },
    [dispatchResponseFallbackEvents, isActivityCurrent, post]
  );

  const submitPending = useCallback(async (submission: PendingSubmission, recovery: boolean) => {
    const activity = navigationActivityScopeRef.current.captureActivity();
    if (!isActivityCurrent(activity)) return;
    isSubmittingRef.current = true;
    setSubmissionError("");
    setPhase("thinking");
    notifyRecordingState({ isRecording: false, secondsLeft: null });

    const formData = new FormData();
    if (!recovery && submission.audioBlob) {
      formData.append("audio", submission.audioBlob, optionsRef.current.audioFileName);
      const transcript = (await optionsRef.current.getRealtimeTranscript?.())?.trim();
      if (!isActivityCurrent(activity)) return;
      if (optionsRef.current.realtimeTranscriptSource) {
        formData.append("transcriptSource", "sauc_realtime");
        formData.append("text", transcript || "");
      } else if (transcript) {
        formData.append("text", transcript);
      }
    }

    try {
      const recoveryPath = optionsRef.current.resumePath;
      const response = await postWithTimeout(
        recovery && recoveryPath ? recoveryPath : optionsRef.current.submitPath,
        formData
      );
      if (!isActivityCurrent(activity)) return;
      if (!response.ok) {
        throw new Error(`音频提交失败（${response.status}）。`);
      }
      let payload: SubmissionPayload;
      try {
        payload = (await response.json()) as SubmissionPayload;
      } catch {
        throw new Error("音频提交返回了无法识别的响应。");
      }
      if (!isActivityCurrent(activity)) return;

      if (payload.retry) {
        pendingStopAfterSubmitRef.current = false;
        pendingSubmissionRef.current = null;
        isSubmittingRef.current = false;
        setLatestTranscript(payload.error || "音频识别失败，请重新作答。");
        dispatchResponseFallbackEvents(payload);
        return;
      }

      dispatchResponseFallbackEvents(payload);
      if (!isActivityCurrent(activity)) return;
      notifyTranscript(payload.transcript);
      if (payload.asr_status === "failed") {
        setLatestTranscript("音频识别失败，系统已按未识别作答继续流程。");
      } else {
        setLatestTranscript(
          payload.transcript?.trim() ||
            optionsRef.current.emptyTranscriptText ||
            "(no clear speech detected)"
        );
      }
      pendingSubmissionRef.current = null;
      if (recorderRef.current.audioBlob === submission.audioBlob) {
        recorderRef.current.reset();
      }
      if (pendingStopAfterSubmitRef.current && optionsRef.current.stopPath) {
        pendingStopAfterSubmitRef.current = false;
        await postStopStage(optionsRef.current.stopPath);
        if (!isActivityCurrent(activity)) return;
      }
    } catch (error) {
      if (!isActivityCurrent(activity)) return;
      isSubmittingRef.current = false;
      const message = error instanceof Error ? error.message : "音频提交失败。";
      setSubmissionError(message);
      setLatestTranscript(`${message} 录音未重新上传；请再次点击“我说完了”查询本次提交状态。`);
      setPhase("listening");
      notifyRecordingState({ isRecording: false, secondsLeft: null });
    }
  }, [
    dispatchResponseFallbackEvents,
    isActivityCurrent,
    notifyRecordingState,
    notifyTranscript,
    postStopStage,
    postWithTimeout,
  ]);
  submitPendingRef.current = submitPending;

  const postEmptySubmit = useCallback(async () => {
    const submission = { id: createSubmissionId(), audioBlob: null };
    pendingSubmissionRef.current = submission;
    await submitPendingRef.current(submission, false);
  }, []);

  const submitTimeout = useCallback(async () => {
    if (pendingSubmissionRef.current) {
      await submitPendingRef.current(pendingSubmissionRef.current, true);
      return;
    }
    if (recorderStatusRef.current === "recording") {
      clearTimers();
      setPhase("thinking");
      notifyRecordingState({ isRecording: false, secondsLeft: null });
      await recorderRef.current.stop();
      return;
    }
    await postEmptySubmit();
  }, [clearTimers, notifyRecordingState, postEmptySubmit]);

  const submitCurrent = useCallback(async () => {
    if (pendingSubmissionRef.current) {
      await submitPendingRef.current(pendingSubmissionRef.current, true);
      return;
    }
    if (recorderStatusRef.current === "recording") {
      clearTimers();
      setPhase("thinking");
      notifyRecordingState({ isRecording: false, secondsLeft: null });
      await recorderRef.current.stop();
      return;
    }
    await postEmptySubmit();
  }, [clearTimers, notifyRecordingState, postEmptySubmit]);

  const stopAfterCurrentRecording = useCallback(async () => {
    const activity = navigationActivityScopeRef.current.captureActivity();
    const stopPath = optionsRef.current.stopPath;
    if (!stopPath) return;
    if (recorderStatusRef.current !== "recording") {
      await postStopStage(stopPath);
      return;
    }
    pendingStopAfterSubmitRef.current = true;
    skipPendingStartRecordingRef.current = true;
    await recorderRef.current.stop();
    if (!isActivityCurrent(activity)) return;
    const timerId = window.setTimeout(() => {
      navigationActivityScopeRef.current.releaseTimer(
        stopAfterSubmitTimerKeyRef.current
      );
      if (!isActivityCurrent(activity)) return;
      if (!pendingStopAfterSubmitRef.current) return;
      if (recorderStatusRef.current === "recording") return;
      pendingStopAfterSubmitRef.current = false;
      recorderRef.current.reset();
      void postStopStage(stopPath);
    }, 0);
    navigationActivityScopeRef.current.trackTimer(
      stopAfterSubmitTimerKeyRef.current,
      () => window.clearTimeout(timerId)
    );
  }, [isActivityCurrent, postStopStage]);

  const startCountdown = useCallback(
    (timeoutSeconds: number | null) => {
      const activity = navigationActivityScopeRef.current.captureActivity();
      if (!timeoutSeconds) {
        updateSecondsLeft(null);
        return;
      }
      const endAt = Date.now() + timeoutSeconds * 1000;
      updateSecondsLeft(timeoutSeconds);
      countdownTimerRef.current = window.setInterval(() => {
        if (!isActivityCurrent(activity)) {
          clearTimers();
          return;
        }
        const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
        updateSecondsLeft(remaining);
        notifyRecordingState({
          isRecording: recorderStatusRef.current === "recording",
          secondsLeft: remaining,
        });
        if (remaining > 0) return;
        clearTimers();
        if (optionsRef.current.stopPath) {
          void stopAfterCurrentRecording();
        } else {
          void submitTimeout();
        }
      }, 200);
    },
    [
      clearTimers,
      isActivityCurrent,
      notifyRecordingState,
      stopAfterCurrentRecording,
      submitTimeout,
      updateSecondsLeft,
    ]
  );

  const startFreeSilenceWatcher = useCallback(() => {
    const activity = navigationActivityScopeRef.current.captureActivity();
    freeSilenceActiveRef.current = true;
    freeLastActivityAtRef.current = Date.now();
    freeSilenceTimerRef.current = window.setInterval(() => {
      if (!isActivityCurrent(activity)) {
        clearTimers();
        return;
      }
      if (
        freeLastActivityAtRef.current != null &&
        Date.now() - freeLastActivityAtRef.current < FREE_SILENCE_TIMEOUT_MS
      ) {
        return;
      }
      clearTimers();
      void stopAfterCurrentRecording();
    }, 200);
  }, [clearTimers, isActivityCurrent, stopAfterCurrentRecording]);

  const startRecorder = useCallback(async (payload: SsePayload) => {
    if (optionsRef.current.disabled) return;
    const activity = navigationActivityScopeRef.current.captureActivity();
    const startToken = ++recorderStartTokenRef.current;
    const currentRecorder = recorderRef.current;
    const timeoutSeconds = getTimeoutSeconds(
      payload,
      optionsRef.current.defaultTimeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS
    );
    const recordUntilManualStop = Boolean(
      optionsRef.current.shouldRecordUntilManualStop?.(payload)
    );
    const useFreeSilence = Boolean(optionsRef.current.shouldUseFreeSilence?.(payload));
    if (
      currentRecorder.status === "recording" ||
      recorderStatusRef.current === "recording"
    ) {
      recorderStatusRef.current = "recording";
      notifyRecordingState({
        isRecording: true,
        secondsLeft: recordUntilManualStop || useFreeSilence ? null : secondsLeftRef.current,
      });
      return;
    }
    if (currentRecorder.status === "stopped" || currentRecorder.status === "error") {
      currentRecorder.reset();
    }
    await currentRecorder.start();
    if (
      startToken !== recorderStartTokenRef.current ||
      !isActivityCurrent(activity)
    ) {
      await currentRecorder.discard();
      currentRecorder.reset();
      return;
    }
    recorderStatusRef.current = "recording";
    notifyRecordingState({
      isRecording: true,
      secondsLeft: recordUntilManualStop || useFreeSilence ? null : timeoutSeconds,
    });
    if (recordUntilManualStop) {
      return;
    }
    if (useFreeSilence) {
      startFreeSilenceWatcher();
    } else {
      startCountdown(timeoutSeconds);
    }
  }, [
    isActivityCurrent,
    notifyRecordingState,
    startCountdown,
    startFreeSilenceWatcher,
  ]);

  const playAudioSequence = useCallback(
    async (files: string[], audioId: string | null = null) => {
      const activity = navigationActivityScopeRef.current.captureActivity();
      if (!isActivityCurrent(activity)) return false;
      pendingAudioFilesRef.current = files;
      pendingAudioIdRef.current = audioId;
      audioPlaybackBlockedRef.current = false;
      setAudioPlaybackError("");
      clearTimers();
      recorderStartTokenRef.current += 1;
      if (recorderStatusRef.current === "recording") {
        discardNextBlobRef.current = true;
      }
      await recorderRef.current.stop();
      if (!isActivityCurrent(activity)) return false;
      recorderRef.current.reset();
      setPhase("playing");
      notifyRecordingState({ isRecording: false, secondsLeft: null });

      const protectedAudioPath = optionsRef.current.protectedAudioPath;
      const sourceUrls: string[] = [];
      let objectUrl: string | null = null;
      try {
        if (audioId && protectedAudioPath) {
          const response = await fetchForActivity(protectedAudioPath(audioId), {
            headers: { Authorization: `Bearer ${readToken()}` },
          });
          if (!isActivityCurrent(activity)) return false;
          if (!response.ok) throw new Error(`Protected audio failed: ${response.status}`);
          const audioBlob = await response.blob();
          if (!isActivityCurrent(activity)) return false;
          objectUrl = URL.createObjectURL(audioBlob);
          await preheatAudioUrls([objectUrl]);
          if (!isActivityCurrent(activity)) return false;
          sourceUrls.push(objectUrl);
        } else {
          const getAudioUrl = optionsRef.current.getAudioUrl;
          if (!getAudioUrl) throw new Error("Audio URL resolver missing");
          sourceUrls.push(...files.map(getAudioUrl));
        }

        for (const url of sourceUrls) {
        const played = await new Promise<boolean>((resolve) => {
          playExclusiveAudioUrl(url, {
            unlockAudio,
            onStarted: () => {
              if (isActivityCurrent(activity)) {
                dismissAudioAutoplayBlocked();
              }
            },
            onEnded: () => resolve(true),
            onError: () => {
              if (isActivityCurrent(activity)) {
                notifyAudioAutoplayBlocked();
              }
              resolve(false);
            },
          });
        });
        if (!isActivityCurrent(activity)) return false;
        if (!played) {
          audioPlaybackBlockedRef.current = true;
          setAudioPlaybackError("引导音频未播放，请检查网络或音量后重播当前提示语。");
          return false;
        }
      }
      } catch {
        if (!isActivityCurrent(activity)) return false;
        audioPlaybackBlockedRef.current = true;
        notifyAudioAutoplayBlocked();
        setAudioPlaybackError("Audio playback unavailable. Please replay the current prompt.");
        return false;
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }

      const body = audioId
        ? (() => {
            const formData = new FormData();
            formData.append("audio_id", audioId);
            return formData;
          })()
        : undefined;
      const response = await post(optionsRef.current.audioDonePath, body);
      if (!isActivityCurrent(activity)) return false;
      if (response.ok) {
        const payload = await response.json().catch(() => null);
        if (!isActivityCurrent(activity)) return false;
        dispatchResponseFallbackEvents(payload);
      }
      return true;
    },
    [
      clearTimers,
      dispatchResponseFallbackEvents,
      fetchForActivity,
      isActivityCurrent,
      notifyRecordingState,
      post,
      unlockAudio,
      dismissAudioAutoplayBlocked,
      notifyAudioAutoplayBlocked,
    ]
  );

  const dispatchSseEvent = useCallback(
    (payload: SsePayload) => {
      if (
        !isActivityCurrent(navigationActivityRef.current)
      ) {
        return;
      }
      const eventType = typeof payload.type === "string" ? payload.type : "";

      if (eventType === "play_audio") {
        skipPendingStartRecordingRef.current = false;
        setSubmissionError("");
        optionsRef.current.onPlayAudio?.(payload);
        const audioId = getAudioId(payload);
        if (audioId && optionsRef.current.protectedAudioPath) {
          void playAudioSequence([], audioId);
          return;
        }
        const files = optionsRef.current.getAudioFiles?.(payload) ?? getFiles(payload);
        if (files.length > 0) void playAudioSequence(files, audioId);
        return;
      }

      if (eventType === "start_recording") {
        if (audioPlaybackBlockedRef.current) return;
        if (skipPendingStartRecordingRef.current) {
          skipPendingStartRecordingRef.current = false;
          return;
        }
        isSubmittingRef.current = false;
        pendingStopAfterSubmitRef.current = false;
        pendingSubmissionRef.current = null;
        setSubmissionError("");
        optionsRef.current.onStartRecording?.(payload);
        setPhase("listening");
        clearTimers();
        void startRecorder(payload);
        return;
      }

      if (eventType === "task_complete") {
        clearTimers();
        recorderStartTokenRef.current += 1;
        isSubmittingRef.current = true;
        pendingSubmissionRef.current = null;
        setSubmissionError("");
        void recorderRef.current.stop();
        setPhase("done");
        notifyRecordingState({ isRecording: false, secondsLeft: 0 });
        optionsRef.current.onTaskComplete?.(payload);
        return;
      }

      optionsRef.current.customEvents?.[eventType]?.(payload);
    },
    [
      clearTimers,
      isActivityCurrent,
      notifyRecordingState,
      playAudioSequence,
      startRecorder,
    ]
  );
  dispatchSseEventRef.current = dispatchSseEvent;

  const replayPendingAudio = useCallback(() => {
    const files = pendingAudioFilesRef.current;
    const audioId = pendingAudioIdRef.current;
    if (audioId && optionsRef.current.protectedAudioPath) {
      void playAudioSequence([], audioId);
    } else if (files.length > 0) {
      void playAudioSequence(files, audioId);
    }
  }, [playAudioSequence]);

  const terminateStage = useCallback(async () => {
    const activity = navigationActivityScopeRef.current.captureActivity();
    const stopPath = optionsRef.current.stopPath;
    if (!stopPath) return;
    clearTimers();
    isSubmittingRef.current = true;
    pendingStopAfterSubmitRef.current = false;
    setPhase("thinking");
    notifyRecordingState({ isRecording: false, secondsLeft: null });
    if (recorderStatusRef.current === "recording") {
      await recorderRef.current.stop();
      if (!isActivityCurrent(activity)) return;
      recorderRef.current.reset();
    }
    await postStopStage(stopPath);
  }, [clearTimers, isActivityCurrent, notifyRecordingState, postStopStage]);

  const requestStreamTicket = useCallback(async (activity: number) => {
    const path = optionsRef.current.streamTicketPath;
    if (!path) return null;
    const response = await fetchForActivity(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${readToken()}` },
    });
    if (!isActivityCurrent(activity)) return null;
    if (!response.ok) throw new Error(`SSE ticket failed: ${response.status}`);
    const payload = (await response.json()) as { ticket?: string };
    if (!isActivityCurrent(activity)) return null;
    if (!payload.ticket) throw new Error("SSE ticket missing");
    return payload.ticket;
  }, [fetchForActivity, isActivityCurrent]);

  const scheduleReconnect = useCallback((activity: number) => {
    if (!isActivityCurrent(activity) || reconnectingRef.current) return;
    reconnectingRef.current = true;
    const timerId = window.setTimeout(() => {
      navigationActivityScopeRef.current.releaseTimer(
        reconnectTimerKeyRef.current
      );
      if (!isActivityCurrent(activity)) return;
      reconnectingRef.current = false;
      reconnectSseRef.current();
    }, 500);
    navigationActivityScopeRef.current.trackTimer(
      reconnectTimerKeyRef.current,
      () => {
        window.clearTimeout(timerId);
        reconnectingRef.current = false;
      }
    );
  }, [isActivityCurrent]);

  const connectSse = useCallback(async (shouldResume: boolean) => {
    const activity = navigationActivityScopeRef.current.captureActivity();
    const ticket = await requestStreamTicket(activity);
    if (!isActivityCurrent(activity)) return;
    const streamPath = ticket
      ? `${optionsRef.current.streamPath}?ticket=${encodeURIComponent(ticket)}`
      : appendToken(optionsRef.current.streamPath);
    const streamCandidates = getStreamingHttpCandidateUrls(streamPath);
    const connectionController =
      navigationActivityScopeRef.current.createAbortController();

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let candidateIndex = 0;

        const closeCandidate = (eventSource: EventSource) => {
          navigationActivityScopeRef.current.releaseTimer(eventSource);
          connectingEventSourcesRef.current.delete(eventSource);
          eventSource.close();
        };
        const abortConnection = () => {
          if (settled) return;
          settled = true;
          for (const eventSource of connectingEventSourcesRef.current) {
            closeCandidate(eventSource);
          }
          sseRef.current = null;
          reject(new DOMException("Aborted", "AbortError"));
        };
        connectionController.signal.addEventListener("abort", abortConnection, {
          once: true,
        });

        const tryNextCandidate = (eventSource: EventSource) => {
          closeCandidate(eventSource);
          if (
            settled ||
            connectionController.signal.aborted ||
            !isActivityCurrent(activity)
          ) {
            return;
          }
          candidateIndex += 1;
          if (candidateIndex < streamCandidates.length) {
            connectCandidate();
            return;
          }
          sseRef.current = null;
          settled = true;
          reject(new Error(`SSE failed: ${optionsRef.current.streamPath}`));
        };

        const connectCandidate = () => {
          if (
            connectionController.signal.aborted ||
            !isActivityCurrent(activity)
          ) {
            abortConnection();
            return;
          }
          const eventSource = new EventSource(streamCandidates[candidateIndex]);
          connectingEventSourcesRef.current.add(eventSource);
          sseRef.current = eventSource;
          const timeoutId = window.setTimeout(() => {
            navigationActivityScopeRef.current.releaseTimer(eventSource);
            if (settled || sseRef.current !== eventSource) return;
            tryNextCandidate(eventSource);
          }, 8_000);
          navigationActivityScopeRef.current.trackTimer(eventSource, () => {
            window.clearTimeout(timeoutId);
            eventSource.close();
          });

          eventSource.onopen = () => {
            if (
              settled ||
              sseRef.current !== eventSource ||
              !isActivityCurrent(activity)
            ) {
              closeCandidate(eventSource);
              return;
            }
            navigationActivityScopeRef.current.releaseTimer(eventSource);
            connectingEventSourcesRef.current.delete(eventSource);
            settled = true;
            connectionController.signal.removeEventListener(
              "abort",
              abortConnection
            );
            resolve();
          };

          eventSource.onerror = () => {
            if (
              sseRef.current !== eventSource ||
              !isActivityCurrent(activity)
            ) {
              closeCandidate(eventSource);
              return;
            }
            if (!settled) {
              tryNextCandidate(eventSource);
              return;
            }
            if (!optionsRef.current.streamTicketPath) return;
            eventSource.close();
            scheduleReconnect(activity);
          };

          const dispatchIfCurrent = (raw: Event) => {
            if (!isActivityCurrent(activity)) return;
            dispatchSseEvent(parseSsePayload(raw as MessageEvent<string>));
          };
          eventSource.addEventListener("play_audio", dispatchIfCurrent);
          eventSource.addEventListener("start_recording", dispatchIfCurrent);
          eventSource.addEventListener("task_complete", dispatchIfCurrent);
          for (const eventName of Object.keys(optionsRef.current.customEvents ?? {})) {
            eventSource.addEventListener(eventName, dispatchIfCurrent);
          }
        };

        connectCandidate();
      });
    } finally {
      navigationActivityScopeRef.current.releaseAbortController(
        connectionController
      );
    }
    if (!isActivityCurrent(activity)) return;
    const resumePath = optionsRef.current.resumePath;
    if (
      shouldResume &&
      resumePath &&
      (optionsRef.current.resumeBeforeInit !== false || hasInitializedSessionRef.current)
    ) {
      const response = await postWithAuthorization(resumePath);
      if (!isActivityCurrent(activity)) return;
      if (!response.ok) throw new Error(`SSE resume failed: ${response.status}`);
      const payload = await response.json().catch(() => null);
      if (!isActivityCurrent(activity)) return;
      dispatchResponseFallbackEvents(payload);
    }
  }, [
    dispatchResponseFallbackEvents,
    dispatchSseEvent,
    isActivityCurrent,
    postWithAuthorization,
    requestStreamTicket,
    scheduleReconnect,
  ]);

  reconnectSseRef.current = () => {
    const activity = navigationActivityScopeRef.current.captureActivity();
    if (!isActivityCurrent(activity)) return;
    void connectSse(true).catch(() => {
      if (!isActivityCurrent(activity)) return;
      scheduleReconnect(activity);
    });
  };

  const bootstrap = useCallback(async () => {
    if (optionsRef.current.disabled || didInitRef.current) return;
    const activity = navigationActivityScopeRef.current.captureActivity();
    didInitRef.current = true;
    const attempt = ++bootstrapAttemptRef.current;
    void connectSse(false).catch(() => {
      if (
        !isActivityCurrent(activity) ||
        attempt !== bootstrapAttemptRef.current
      ) {
        return;
      }
      reconnectSseRef.current();
    });
    const response = await post(optionsRef.current.initPath);
    if (!isActivityCurrent(activity)) return;
    if (!response.ok) throw new Error(`Stage init failed: ${response.status}`);
    const initPayload = await response.json().catch(() => null);
    if (
      !isActivityCurrent(activity) ||
      attempt !== bootstrapAttemptRef.current
    ) {
      return;
    }
    hasInitializedSessionRef.current = true;
    dispatchResponseFallbackEvents(initPayload);
  }, [
    connectSse,
    dispatchResponseFallbackEvents,
    isActivityCurrent,
    post,
  ]);

  const discardNavigationActivity = useCallback(async () => {
    navigationActivityScopeRef.current.invalidate();
    navigationDiscardedRef.current = true;
    bootstrapAttemptRef.current += 1;
    recorderStartTokenRef.current += 1;
    isSubmittingRef.current = true;
    discardNextBlobRef.current = true;
    pendingSubmissionRef.current = null;
    pendingStopAfterSubmitRef.current = false;
    skipPendingStartRecordingRef.current = true;
    pendingAudioFilesRef.current = [];
    pendingAudioIdRef.current = null;
    freeLastActivityAtRef.current = null;
    reconnectingRef.current = false;
    clearTimers();
    sseRef.current?.close();
    sseRef.current = null;
    for (const eventSource of connectingEventSourcesRef.current) {
      eventSource.close();
    }
    connectingEventSourcesRef.current.clear();
    setLatestTranscript("");
    setSubmissionError("");
    setAudioPlaybackError("");
    await recorderRef.current.discard();
    recorderRef.current.reset();
    recorderStatusRef.current = "idle";
    notifyRecordingState({ isRecording: false, secondsLeft: null });
  }, [clearTimers, notifyRecordingState]);

  useEffect(() => {
    mountedRef.current = true;
    navigationDiscardedRef.current = false;
    navigationActivityRef.current =
      navigationActivityScopeRef.current.captureActivity();
    return () => {
      mountedRef.current = false;
      navigationActivityScopeRef.current.invalidate();
      bootstrapAttemptRef.current += 1;
      didInitRef.current = false;
      hasInitializedSessionRef.current = false;
    };
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerMocaNavigationDiscardHandler(() =>
      discardNavigationActivity()
    );
  }, [discardNavigationActivity]);

  useEffect(() => {
    return () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      void recorderRef.current.stop();
    };
  }, [clearTimers]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      if (recorderStatusRef.current !== "recording") return;
      pendingStopAfterSubmitRef.current = Boolean(optionsRef.current.stopPath);
      await recorderRef.current.stop();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  }, [clearTimers]);

  useEffect(() => {
    return subscribeDebugPauseRecording(async () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      isSubmittingRef.current = true;
      pendingStopAfterSubmitRef.current = false;
      if (recorderStatusRef.current === "recording") {
        await recorderRef.current.stop();
      }
      recorderRef.current.reset();
      setPhase("done");
      notifyRecordingState({ isRecording: false, secondsLeft: null });
      optionsRef.current.onDebugPause?.();
    });
  }, [clearTimers, notifyRecordingState]);

  useEffect(() => {
    if (!recorder.audioBlob || isSubmittingRef.current) return;
    const audioBlob = recorder.audioBlob;
    const audioBlobActivity = navigationActivityScopeRef.current.captureActivity();

    queueMicrotask(() => {
      if (
        !isActivityCurrent(audioBlobActivity) ||
        recorderRef.current.audioBlob !== audioBlob ||
        isSubmittingRef.current
      ) {
        return;
      }

      if (discardNextBlobRef.current) {
        discardNextBlobRef.current = false;
        recorderRef.current.reset();
        return;
      }

      isSubmittingRef.current = true;
      clearTimers();
      setPhase("thinking");
      setSubmissionError("");
      setLatestTranscript(optionsRef.current.uploadStatusText || "Uploading audio for recognition...");
      notifyRecordingState({ isRecording: false, secondsLeft: null });

      const submission = { id: createSubmissionId(), audioBlob };
      pendingSubmissionRef.current = submission;
      void submitPendingRef.current(submission, false);
    });
  }, [
    clearTimers,
    isActivityCurrent,
    notifyRecordingState,
    postEmptySubmit,
    recorder.audioBlob,
  ]);

  useEffect(() => {
    if (!freeSilenceActiveRef.current || phase !== "listening") return;
    if (recorder.inputLevel >= INPUT_ACTIVITY_THRESHOLD) {
      freeLastActivityAtRef.current = Date.now();
    }
  }, [phase, recorder.inputLevel]);

  const transcriptStatus: AsrStatus =
    recorder.status === "recording"
      ? "recording"
      : phase === "booting" || phase === "playing"
        ? "connecting"
        : "idle";

  return {
    phase,
    recorder,
    secondsLeft,
    latestTranscript,
    submissionError,
    audioPlaybackError,
    replayPendingAudio,
    setLatestTranscript,
    submitCurrent,
    submitTimeout,
    stopAfterCurrentRecording,
    terminateStage,
    post,
    transcriptStatus,
  };
}
