import { Mic } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { useAudioRecorder } from "@features/ad-test/hooks/useAudioRecorder";
import { useCountdown } from "@features/ad-test/hooks/useCountdown";
import RecordingPopover from "@shared/audio/RecordingPopover";
import {
  registerMocaNavigationDiscardHandler,
  registerTransientAudioTransitionHandler,
  subscribeDebugPauseRecording,
} from "@shared/audio/transientAudio";

const WAVE_DELAYS_MS = [0, 80, 160, 240, 320, 400, 480];
const PROTECTION_MS = 1000;

export interface VoiceRecordButtonProps {
  onRecordingComplete: (audioBlob: Blob) => void | Promise<void>;
  maxSeconds?: number;
  showCountdown?: boolean;
  disabled?: boolean;
  hideInternalCountdown?: boolean;
  autoStopOnSilence?: boolean;
  autoStart?: boolean;
  autoStartTrigger?: number;
  variant?: "default" | "wechatTap";
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  onRecorderStreamStart?: (stream: MediaStream) => void | Promise<void>;
  onRecorderStreamStop?: () => string | undefined | Promise<string | undefined>;
}

export default function VoiceRecordButton({
  onRecordingComplete,
  maxSeconds,
  showCountdown = false,
  disabled = false,
  hideInternalCountdown = false,
  autoStopOnSilence = true,
  autoStart = false,
  autoStartTrigger = 0,
  variant = "default",
  onRecordingStateChange,
  onRecorderStreamStart,
  onRecorderStreamStop,
}: VoiceRecordButtonProps) {
  const handleRecorderStreamStart = useCallback(
    async (stream: MediaStream) => {
      if (!onRecorderStreamStart) return;
      const asrStream = new MediaStream(
        stream.getTracks().map((track) => track.clone())
      );
      try {
        await onRecorderStreamStart(asrStream);
      } catch (error) {
        asrStream.getTracks().forEach((track) => track.stop());
        throw error;
      }
    },
    [onRecorderStreamStart]
  );
  const handleRecorderStreamStop = useCallback(async () => {
    await onRecorderStreamStop?.();
  }, [onRecorderStreamStop]);
  const { status, audioBlob, errorMessage, inputLevel, start, stop, discard, reset } =
    useAudioRecorder({
      autoStopOnSilence,
      onStreamReady: handleRecorderStreamStart,
      onStreamStopped: handleRecorderStreamStop,
    });
  const isRecording = status === "recording";
  const hasTimeLimit = typeof maxSeconds === "number" && maxSeconds > 0;
  const protectedUntilRef = useRef(0);
  const lastAutoTriggerRef = useRef(0);
  const discardNextBlobRef = useRef(false);

  const handleStopRecording = useCallback(() => {
    stop();
  }, [stop]);

  useEffect(() => {
    if (
      !autoStart ||
      autoStartTrigger <= 0 ||
      disabled ||
      isRecording ||
      status === "requesting_permission"
    ) {
      return;
    }
    if (autoStartTrigger === lastAutoTriggerRef.current) return;
    lastAutoTriggerRef.current = autoStartTrigger;
    if (status === "stopped") reset();
    protectedUntilRef.current = performance.now() + PROTECTION_MS;
    void start();
  }, [autoStart, autoStartTrigger, disabled, isRecording, reset, start, status]);

  const {
    secondsLeft,
    start: startCountdown,
    stop: stopCountdown,
    reset: resetCountdown,
  } = useCountdown(maxSeconds ?? 60, handleStopRecording);

  const discardRecording = useCallback(async () => {
    discardNextBlobRef.current = true;
    lastAutoTriggerRef.current = autoStartTrigger;
    stopCountdown();
    await discard();
    discardNextBlobRef.current = false;
    resetCountdown();
    onRecordingStateChange?.({ isRecording: false, secondsLeft: null });
  }, [
    autoStartTrigger,
    discard,
    onRecordingStateChange,
    resetCountdown,
    stopCountdown,
  ]);

  useEffect(() => {
    if (!audioBlob) return;
    if (discardNextBlobRef.current) {
      discardNextBlobRef.current = false;
      stopCountdown();
      resetCountdown();
      reset();
      return;
    }

    onRecordingComplete(audioBlob);
    stopCountdown();
    resetCountdown();
    reset();
  }, [audioBlob, onRecordingComplete, reset, resetCountdown, stopCountdown]);

  useEffect(() => {
    onRecordingStateChange?.({
      isRecording,
      secondsLeft: hasTimeLimit ? secondsLeft : null,
    });
  }, [hasTimeLimit, isRecording, onRecordingStateChange, secondsLeft]);

  useEffect(() => {
    return registerTransientAudioTransitionHandler(async () => {
      if (status !== "recording") {
        return;
      }
      stopCountdown();
      await stop();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  }, [status, stop, stopCountdown]);

  useEffect(() => {
    return subscribeDebugPauseRecording(async () => {
      await discardRecording();
    });
  }, [discardRecording]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerMocaNavigationDiscardHandler(discardRecording);
  }, [discardRecording]);

  const handleClick = useCallback(async () => {
    if (disabled) return;
    if (performance.now() < protectedUntilRef.current) return;

    if (isRecording) {
      stopCountdown();
      stop();
      return;
    }

    if (status === "stopped") {
      reset();
    }

    resetCountdown();
    await start();
    if (hasTimeLimit) {
      startCountdown();
    }
  }, [
    disabled,
    hasTimeLimit,
    isRecording,
    reset,
    resetCountdown,
    start,
    startCountdown,
    status,
    stop,
    stopCountdown,
  ]);

  if (variant === "wechatTap") {
    return (
      <div className="flex w-full flex-col items-center justify-end gap-4 pb-2 pt-3">
        {isRecording ? (
          <RecordingPopover
            inputLevel={inputLevel}
            countdownText={showCountdown && hasTimeLimit ? `${secondsLeft}s` : null}
          />
        ) : null}

        <button
          type="button"
          onClick={() => {
            void handleClick();
          }}
          disabled={disabled}
          className={[
            "mx-auto flex h-20 w-full max-w-2xl items-center justify-center gap-4",
            "rounded-[2.25rem] px-8 text-center shadow-[0_24px_60px_rgba(15,23,42,0.16)]",
            "transition-all duration-200",
            disabled
              ? "cursor-not-allowed bg-slate-200 text-slate-400"
              : isRecording
                ? "bg-emerald-600 text-white hover:bg-emerald-500 animate-meter-glow"
                : "bg-slate-900 text-white hover:bg-slate-800",
          ].join(" ")}
          aria-pressed={isRecording}
          aria-label={isRecording ? "说完了" : "点我说话"}
        >
          <Mic size={36} strokeWidth={2} aria-hidden="true" className="flex-shrink-0" />
          <span className="text-2xl font-semibold tracking-tight">
            {isRecording ? "说完了" : "点我说话"}
          </span>
        </button>

        {status === "error" && errorMessage ? (
          <p className="text-sm text-rose-600" role="alert">
            {errorMessage}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col items-center gap-3">
      {showCountdown && !hideInternalCountdown && isRecording ? (
        <div
          className="text-center text-5xl font-semibold tracking-tight text-slate-900"
          aria-live="polite"
        >
          {secondsLeft}
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => {
          void handleClick();
        }}
        disabled={disabled}
        className={[
          "mx-auto flex h-16 w-[70vw] min-w-[18rem] max-w-4xl items-center justify-center",
          "rounded-full bg-slate-900 px-6 text-lg font-semibold text-slate-50",
          "shadow-sm transition-colors duration-150",
          disabled
            ? "cursor-not-allowed opacity-50"
            : isRecording
              ? "bg-slate-800"
              : "hover:bg-slate-800",
        ].join(" ")}
        aria-pressed={isRecording}
        aria-label={isRecording ? "说完了" : "点我说话"}
      >
        {isRecording ? (
          <span className="flex h-8 items-center justify-center gap-1" aria-hidden="true">
            {WAVE_DELAYS_MS.map((delay, index) => (
              <span
                key={delay}
                className="h-5 w-[3px] origin-center rounded-full bg-current animate-wave-bar"
                style={{ animationDelay: `${delay}ms`, opacity: 1 - index * 0.06 }}
              />
            ))}
          </span>
        ) : (
          <span>点我说话</span>
        )}
      </button>

      {status === "error" && errorMessage ? (
        <p className="text-sm text-rose-600" role="alert">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
