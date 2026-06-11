import { Mic } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useAudioRecorder } from "@features/ad-test/hooks/useAudioRecorder";
import { useCountdown } from "@features/ad-test/hooks/useCountdown";

const WAVE_DELAYS_MS = [0, 80, 160, 240, 320, 400, 480];
const PROTECTION_MS = 1000;

export interface VoiceRecordButtonProps {
  onRecordingComplete: (audioBlob: Blob) => void;
  maxSeconds?: number;
  showCountdown?: boolean;
  disabled?: boolean;
  hideInternalCountdown?: boolean;
  autoStopOnSilence?: boolean;
  /** 音频播完后自动开始录音，外部传入 +1 触发 */
  autoStart?: boolean;
  /** autoStart 触发器，每次递增时自动开始 */
  autoStartTrigger?: number;
  variant?: "default" | "wechatTap";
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
  autoStopOnSilence = true,
  autoStart = false,
  autoStartTrigger = 0,
  variant = "default",
  onRecordingStateChange,
}: VoiceRecordButtonProps) {
  const { status, audioBlob, errorMessage, inputLevel, start, stop, reset } =
    useAudioRecorder({ autoStopOnSilence });
  const isRecording = status === "recording";
  const hasTimeLimit = typeof maxSeconds === "number" && maxSeconds > 0;
  const protectedUntilRef = useRef(0);

  const handleStopRecording = useCallback(() => {
    stop();
  }, [stop]);

  // 音频播完后自动开始录音
  const lastAutoTriggerRef = useRef(0);
  useEffect(() => {
    if (!autoStart || autoStartTrigger <= 0 || disabled || isRecording || status === "requesting_permission") return;
    if (autoStartTrigger === lastAutoTriggerRef.current) return;
    lastAutoTriggerRef.current = autoStartTrigger;
    if (status === "stopped") reset();
    protectedUntilRef.current = performance.now() + PROTECTION_MS;
    void start();
  }, [autoStart, autoStartTrigger, disabled, isRecording, status, reset, start]);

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

    // 防误触：自动开始后 1 秒内点击无效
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

  const meterBars = useMemo(
    () =>
      Array.from({ length: 8 }, (_, index) => {
        const threshold = (index + 1) / 8;
        const isActive = inputLevel >= threshold;
        // 从左到右递增：单边阶梯式
        const progress = index / 7;
        const baseHeight = 8 + progress * 36;
        const activeBoost = isActive ? inputLevel * (10 + progress * 28) : 0;
        // 颜色渐变：青色 → 翠绿 → 黄绿
        const colors = [
          "bg-cyan-300", "bg-teal-300", "bg-emerald-300",
          "bg-green-300", "bg-lime-300",
        ];
        const colorIndex = Math.min(
          Math.floor(progress * (colors.length - 1) + 0.5),
          colors.length - 1
        );
        return {
          id: index,
          height: Math.min(52, Math.round(baseHeight + activeBoost)),
          opacity: isActive ? 0.9 : 0.22,
          colorClass: colors[colorIndex],
          animationDelay: `${index * 50}ms`,
        };
      }),
    [inputLevel]
  );

  if (variant === "wechatTap") {
    return (
      <div className="flex w-full flex-col items-center justify-end gap-4 pb-2 pt-3">
        {isRecording ? (
          <div className="mx-auto w-fit rounded-[2rem] bg-slate-950/80 px-5 py-4 text-white shadow-[0_24px_60px_rgba(15,23,42,0.25)]">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-[1.5rem] bg-white/10 animate-meter-glow">
                <Mic size={30} strokeWidth={2} />
              </div>
              <div className="flex items-end gap-[3px]">
                {meterBars.map((bar) => (
                  <span
                    key={bar.id}
                    className={`w-[8px] rounded-full transition-all duration-100 ${bar.colorClass}`}
                    style={{
                      height: `${bar.height}px`,
                      opacity: bar.opacity,
                      animationDelay: bar.animationDelay,
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 text-sm text-slate-200">
              <span>再次点击，结束回答</span>
              {showCountdown && hasTimeLimit ? (
                <span className="rounded-full bg-white/10 px-3 py-1 font-medium text-white">
                  {secondsLeft}s
                </span>
              ) : null}
            </div>
          </div>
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
