import { useCallback, useEffect } from "react";
import { useAudioRecorder } from "@features/ad-test/hooks/useAudioRecorder";
import { useCountdown } from "@features/ad-test/hooks/useCountdown";

const WAVE_DELAYS_MS = [0, 80, 160, 240, 320, 400, 480];

export interface VoiceRecordButtonProps {
  onRecordingComplete: (audioBlob: Blob) => void;
  maxSeconds?: number;
  showCountdown?: boolean;
  disabled?: boolean;
  hideInternalCountdown?: boolean;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
}

export default function VoiceRecordButton({
  onRecordingComplete,
  maxSeconds,
  showCountdown = false,
  disabled = false,
  hideInternalCountdown = false,
  onRecordingStateChange,
}: VoiceRecordButtonProps) {
  const { status, audioBlob, errorMessage, start, stop, reset } = useAudioRecorder();
  const isRecording = status === "recording";
  const hasTimeLimit = typeof maxSeconds === "number" && maxSeconds > 0;

  const handleStopRecording = useCallback(() => {
    stop();
  }, [stop]);

  const { secondsLeft, start: startCountdown, stop: stopCountdown, reset: resetCountdown } =
    useCountdown(maxSeconds ?? 60, handleStopRecording);

  useEffect(() => {
    if (!audioBlob) return;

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

  const handleClick = useCallback(async () => {
    if (disabled) return;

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
        aria-label={isRecording ? "停止录音" : "开始录音"}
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
          <span>点击说话</span>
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
