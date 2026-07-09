import { useCallback, useEffect, useRef, useState } from "react";
import { useAudioRecorder } from "@features/ad-test/hooks/useAudioRecorder";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import type { AsrStatus } from "@shared/asr/useStreamAsr";
import {
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
} from "@shared/audio/transientAudio";
import { useCompatibility } from "@shared/runtime/useCompatibility";

type RecordingState = { isRecording: boolean; secondsLeft: number | null };
type RuntimePhase = "booting" | "playing" | "listening" | "thinking" | "done";
type SsePayload = Record<string, unknown>;
type CustomEventHandlers = Record<string, (payload: SsePayload) => void>;

type RecorderOptions = {
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  minRecordingMs?: number;
};

type UseSseDrivenMocaStageOptions = {
  disabled?: boolean;
  streamPath: string;
  initPath: string;
  submitPath: string;
  audioDonePath: string;
  audioFileName: string;
  stopPath?: string;
  getAudioUrl: (file: string) => string;
  defaultTimeoutSeconds?: number;
  recorderOptions?: RecorderOptions;
  uploadStatusText?: string;
  emptyTranscriptText?: string;
  transcriptUnavailableText?: string;
  onRecordingStateChange?: (state: RecordingState) => void;
  onPlayAudio?: (payload: SsePayload) => void;
  onStartRecording?: (payload: SsePayload) => void;
  onTaskComplete?: (payload: SsePayload) => void;
  onDebugPause?: () => void;
  customEvents?: CustomEventHandlers;
  shouldUseFreeSilence?: (payload: SsePayload) => boolean;
};

const DEFAULT_TIMEOUT_SECONDS = 30;
const FREE_SILENCE_TIMEOUT_MS = 8000;
const INPUT_ACTIVITY_THRESHOLD = 0.045;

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

export function useSseDrivenMocaStage(options: UseSseDrivenMocaStageOptions) {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const recorder = useAudioRecorder({
    autoStopOnSilence: options.recorderOptions?.autoStopOnSilence ?? true,
    silenceMs: options.recorderOptions?.silenceMs ?? 1200,
    minRecordingMs: options.recorderOptions?.minRecordingMs ?? 600,
  });

  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

  const [phase, setPhase] = useState<RuntimePhase>("booting");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [latestTranscript, setLatestTranscript] = useState("");

  const sseRef = useRef<EventSource | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const freeSilenceTimerRef = useRef<number | null>(null);
  const freeLastActivityAtRef = useRef(Date.now());
  const freeSilenceActiveRef = useRef(false);
  const didInitRef = useRef(false);
  const mountedRef = useRef(false);
  const isSubmittingRef = useRef(false);
  const ignoreNextBlobRef = useRef(false);
  const pendingStopAfterSubmitRef = useRef(false);
  const recorderStatusRef = useRef(recorder.status);

  useEffect(() => {
    recorderStatusRef.current = recorder.status;
  }, [recorder.status]);

  const notifyRecordingState = useCallback((state: RecordingState) => {
    optionsRef.current.onRecordingStateChange?.(state);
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
    setSecondsLeft(null);
  }, []);

  const post = useCallback(async (path: string, body?: BodyInit | null, contentType?: string) => {
    const headers: Record<string, string> = {};
    if (contentType) headers["Content-Type"] = contentType;
    return fetch(appendToken(path), {
      method: "POST",
      headers,
      body: body ?? undefined,
    });
  }, []);

  const postEmptySubmit = useCallback(async () => {
    isSubmittingRef.current = true;
    setPhase("thinking");
    notifyRecordingState({ isRecording: false, secondsLeft: null });
    const response = await post(optionsRef.current.submitPath, new FormData());
    try {
      const payload = (await response.json()) as { transcript?: string };
      setLatestTranscript(
        payload.transcript?.trim() || optionsRef.current.emptyTranscriptText || "(timeout: no response)"
      );
    } catch {
      setLatestTranscript(optionsRef.current.emptyTranscriptText || "(timeout: no response)");
    }
  }, [notifyRecordingState, post]);

  const submitTimeout = useCallback(async () => {
    if (recorderStatusRef.current === "recording") {
      clearTimers();
      ignoreNextBlobRef.current = true;
      setPhase("thinking");
      notifyRecordingState({ isRecording: false, secondsLeft: null });
      await recorder.stop();
      return;
    }
    await postEmptySubmit();
  }, [clearTimers, notifyRecordingState, postEmptySubmit, recorder]);

  const submitCurrent = useCallback(async () => {
    if (recorderStatusRef.current === "recording") {
      clearTimers();
      setPhase("thinking");
      notifyRecordingState({ isRecording: false, secondsLeft: null });
      await recorder.stop();
      return;
    }
    await postEmptySubmit();
  }, [clearTimers, notifyRecordingState, postEmptySubmit, recorder]);

  const stopAfterCurrentRecording = useCallback(async () => {
    const stopPath = optionsRef.current.stopPath;
    if (!stopPath) return;
    if (recorderStatusRef.current !== "recording") {
      await post(stopPath);
      return;
    }
    pendingStopAfterSubmitRef.current = true;
    await recorder.stop();
    window.setTimeout(() => {
      if (!pendingStopAfterSubmitRef.current) return;
      if (recorderStatusRef.current === "recording") return;
      pendingStopAfterSubmitRef.current = false;
      recorder.reset();
      void post(stopPath);
    }, 0);
  }, [post, recorder]);

  const startCountdown = useCallback(
    (timeoutSeconds: number | null) => {
      if (!timeoutSeconds) {
        setSecondsLeft(null);
        return;
      }
      const endAt = Date.now() + timeoutSeconds * 1000;
      setSecondsLeft(timeoutSeconds);
      countdownTimerRef.current = window.setInterval(() => {
        const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
        setSecondsLeft(remaining);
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
    [clearTimers, notifyRecordingState, stopAfterCurrentRecording, submitTimeout]
  );

  const startFreeSilenceWatcher = useCallback(() => {
    freeSilenceActiveRef.current = true;
    freeLastActivityAtRef.current = Date.now();
    freeSilenceTimerRef.current = window.setInterval(() => {
      if (Date.now() - freeLastActivityAtRef.current < FREE_SILENCE_TIMEOUT_MS) return;
      clearTimers();
      void stopAfterCurrentRecording();
    }, 200);
  }, [clearTimers, stopAfterCurrentRecording]);

  const startRecorder = useCallback(async (payload: SsePayload) => {
    if (optionsRef.current.disabled) return;
    if (recorder.status === "stopped" || recorder.status === "error") {
      recorder.reset();
    }
    await recorder.start();
    recorderStatusRef.current = "recording";
    const timeoutSeconds = getTimeoutSeconds(
      payload,
      optionsRef.current.defaultTimeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS
    );
    const useFreeSilence = Boolean(optionsRef.current.shouldUseFreeSilence?.(payload));
    notifyRecordingState({ isRecording: true, secondsLeft: useFreeSilence ? null : timeoutSeconds });
    if (useFreeSilence) {
      startFreeSilenceWatcher();
    } else {
      startCountdown(timeoutSeconds);
    }
  }, [notifyRecordingState, recorder, startCountdown, startFreeSilenceWatcher]);

  const playAudioSequence = useCallback(
    async (files: string[]) => {
      clearTimers();
      await recorder.stop();
      setPhase("playing");
      notifyRecordingState({ isRecording: false, secondsLeft: null });

      for (const file of files) {
        await new Promise<void>((resolve) => {
          playExclusiveAudioUrl(optionsRef.current.getAudioUrl(file), {
            unlockAudio,
            onStarted: () => dismissAudioAutoplayBlocked(),
            onEnded: () => resolve(),
            onError: () => {
              notifyAudioAutoplayBlocked();
              resolve();
            },
          });
        });
      }

      await post(optionsRef.current.audioDonePath);
    },
    [clearTimers, notifyRecordingState, post, recorder, unlockAudio, dismissAudioAutoplayBlocked, notifyAudioAutoplayBlocked]
  );

  const connectSse = useCallback(async () => {
    const eventSource = new EventSource(appendToken(optionsRef.current.streamPath));
    sseRef.current = eventSource;

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      eventSource.onopen = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      eventSource.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error(`SSE failed: ${optionsRef.current.streamPath}`));
        }
      };

      eventSource.addEventListener("play_audio", (raw) => {
        if (!mountedRef.current) return;
        const payload = parseSsePayload(raw as MessageEvent<string>);
        optionsRef.current.onPlayAudio?.(payload);
        const files = getFiles(payload);
        if (files.length > 0) {
          void playAudioSequence(files);
        }
      });

      eventSource.addEventListener("start_recording", (raw) => {
        if (!mountedRef.current) return;
        const payload = parseSsePayload(raw as MessageEvent<string>);
        isSubmittingRef.current = false;
        pendingStopAfterSubmitRef.current = false;
        optionsRef.current.onStartRecording?.(payload);
        setPhase("listening");
        clearTimers();
        void startRecorder(payload);
      });

      eventSource.addEventListener("task_complete", (raw) => {
        if (!mountedRef.current) return;
        const payload = parseSsePayload(raw as MessageEvent<string>);
        clearTimers();
        recorder.stop();
        setPhase("done");
        notifyRecordingState({ isRecording: false, secondsLeft: 0 });
        optionsRef.current.onTaskComplete?.(payload);
      });

      for (const eventName of Object.keys(optionsRef.current.customEvents ?? {})) {
        eventSource.addEventListener(eventName, (raw) => {
          if (!mountedRef.current) return;
          const payload = parseSsePayload(raw as MessageEvent<string>);
          optionsRef.current.customEvents?.[eventName]?.(payload);
        });
      }
    });
  }, [clearTimers, notifyRecordingState, playAudioSequence, recorder, startRecorder]);

  const bootstrap = useCallback(async () => {
    if (optionsRef.current.disabled || didInitRef.current) return;
    didInitRef.current = true;
    await connectSse();
    await post(optionsRef.current.initPath);
  }, [connectSse, post]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    return () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      recorder.stop();
    };
  }, [clearTimers, recorder]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      if (recorderStatusRef.current !== "recording") return;
      pendingStopAfterSubmitRef.current = Boolean(optionsRef.current.stopPath);
      await recorder.stop();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  }, [clearTimers, recorder]);

  useEffect(() => {
    return subscribeDebugPauseRecording(async () => {
      clearTimers();
      sseRef.current?.close();
      sseRef.current = null;
      isSubmittingRef.current = true;
      pendingStopAfterSubmitRef.current = false;
      if (recorderStatusRef.current === "recording") {
        await recorder.stop();
      }
      recorder.reset();
      setPhase("done");
      notifyRecordingState({ isRecording: false, secondsLeft: null });
      optionsRef.current.onDebugPause?.();
    });
  }, [clearTimers, notifyRecordingState, recorder]);

  useEffect(() => {
    if (!recorder.audioBlob || isSubmittingRef.current) return;
    if (ignoreNextBlobRef.current) {
      ignoreNextBlobRef.current = false;
      recorder.reset();
      void postEmptySubmit().finally(() => {
        isSubmittingRef.current = false;
      });
      return;
    }

    const audioBlob = recorder.audioBlob;
    isSubmittingRef.current = true;
    clearTimers();
    setPhase("thinking");
    notifyRecordingState({ isRecording: false, secondsLeft: null });

    const formData = new FormData();
    formData.append("audio", audioBlob, optionsRef.current.audioFileName);

    void post(optionsRef.current.submitPath, formData)
      .then(async (response) => {
        try {
          const payload = (await response.json()) as { transcript?: string };
          setLatestTranscript(
            payload.transcript?.trim() ||
              optionsRef.current.emptyTranscriptText ||
              "(no clear speech detected)"
          );
        } catch {
          setLatestTranscript(
            optionsRef.current.transcriptUnavailableText || "(transcript unavailable)"
          );
        }
        if (pendingStopAfterSubmitRef.current && optionsRef.current.stopPath) {
          pendingStopAfterSubmitRef.current = false;
          await post(optionsRef.current.stopPath);
        }
      })
      .finally(() => {
        recorder.reset();
      });
  }, [clearTimers, notifyRecordingState, post, postEmptySubmit, recorder]);

  useEffect(() => {
    if (!recorder.audioBlob) return;
    setLatestTranscript(optionsRef.current.uploadStatusText || "Uploading audio for recognition...");
  }, [recorder.audioBlob]);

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
    setLatestTranscript,
    submitCurrent,
    submitTimeout,
    stopAfterCurrentRecording,
    post,
    transcriptStatus,
  };
}
