import { useRef, useState } from "react";
import {
  registerRecorderAudioContext,
  trackMediaStream,
  untrackMediaStream,
  unregisterRecorderAudioContext,
} from "@shared/audio/exclusiveAudio";
import { createRecorderObserverLifecycle } from "@shared/audio/recorderObserverLifecycle";

export type RecorderStatus =
  | "idle"
  | "requesting_permission"
  | "recording"
  | "stopped"
  | "error";

type WindowWithWebkitAudioContext = Window &
  typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
  };

export type UseRecorderOptions = {
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  silenceLevelThreshold?: number;
  speechLevelThreshold?: number;
  minRecordingMs?: number;
  onStreamReady?: (stream: MediaStream) => void | Promise<void>;
  onStreamStopped?: () => void | Promise<void>;
};

const DEFAULT_SILENCE_MS = 4000;
const DEFAULT_SILENCE_LEVEL_THRESHOLD = 0.025;
const DEFAULT_SPEECH_LEVEL_THRESHOLD = 0.06;
const DEFAULT_MIN_RECORDING_MS = 1800;

export function useRecorder(options: UseRecorderOptions = {}) {
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [inputLevel, setInputLevel] = useState(0);

  const autoStopOnSilence = options.autoStopOnSilence ?? true;
  const silenceMs = options.silenceMs ?? DEFAULT_SILENCE_MS;
  const silenceLevelThreshold =
    options.silenceLevelThreshold ?? DEFAULT_SILENCE_LEVEL_THRESHOLD;
  const speechLevelThreshold =
    options.speechLevelThreshold ?? DEFAULT_SPEECH_LEVEL_THRESHOLD;
  const minRecordingMs = options.minRecordingMs ?? DEFAULT_MIN_RECORDING_MS;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const silenceStartedAtRef = useRef<number | null>(null);
  const hasDetectedSpeechRef = useRef(false);
  const autoStopTriggeredRef = useRef(false);
  const stopPromiseRef = useRef<Promise<void> | null>(null);
  const stopResolveRef = useRef<(() => void) | null>(null);
  const startGenerationRef = useRef(0);
  const discardBlobRef = useRef(false);
  const observerStopRef = useRef<() => Promise<void>>(async () => {});
  observerStopRef.current = async () => {
    await options.onStreamStopped?.();
  };
  const observerLifecycleRef = useRef(
    createRecorderObserverLifecycle(() => observerStopRef.current())
  );

  const resetSilenceState = () => {
    recordingStartedAtRef.current = null;
    silenceStartedAtRef.current = null;
    hasDetectedSpeechRef.current = false;
    autoStopTriggeredRef.current = false;
  };

  const cleanupAudioMeter = async () => {
    if (rafIdRef.current != null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const audioCtx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (audioCtx) {
      unregisterRecorderAudioContext(audioCtx);
      try {
        await audioCtx.close();
      } catch {
        // ignore close failures during recorder teardown
      }
    }
    silenceStartedAtRef.current = null;
    setInputLevel(0);
  };

  const resolveStopPromise = () => {
    stopResolveRef.current?.();
    stopResolveRef.current = null;
    stopPromiseRef.current = null;
  };

  const ensureStopPromise = () => {
    if (!stopPromiseRef.current) {
      stopPromiseRef.current = new Promise<void>((resolve) => {
        stopResolveRef.current = resolve;
      });
    }
    return stopPromiseRef.current;
  };

  const startAudioMeter = async (stream: MediaStream) => {
    await cleanupAudioMeter();

    const AudioCtxCtor =
      window.AudioContext ||
      (window as WindowWithWebkitAudioContext).webkitAudioContext;

    const ctx = new AudioCtxCtor();
    audioCtxRef.current = ctx;
    registerRecorderAudioContext(ctx);

    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        // ignore
      }
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;

    source.connect(analyser);

    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    analyser.connect(silentGain);
    silentGain.connect(ctx.destination);

    const dataArray = new Uint8Array(analyser.fftSize);

    const tick = () => {
      analyser.getByteTimeDomainData(dataArray);

      let sum = 0;
      for (let i = 0; i < dataArray.length; i += 1) {
        const v = (dataArray[i] - 128) / 128;
        sum += v * v;
      }

      const rms = Math.sqrt(sum / dataArray.length);
      const level = Math.min(1, rms * 5);
      setInputLevel(level);

      if (autoStopOnSilence && recordingStartedAtRef.current != null) {
        const now = performance.now();
        const recordingMs = now - recordingStartedAtRef.current;

        if (level >= speechLevelThreshold) {
          hasDetectedSpeechRef.current = true;
          silenceStartedAtRef.current = null;
        } else if (
          hasDetectedSpeechRef.current &&
          recordingMs >= minRecordingMs &&
          level <= silenceLevelThreshold
        ) {
          silenceStartedAtRef.current ??= now;
          const silentForMs = now - silenceStartedAtRef.current;
          const recorder = mediaRecorderRef.current;

          if (
            recorder &&
            recorder.state === "recording" &&
            silentForMs >= silenceMs &&
            !autoStopTriggeredRef.current
          ) {
            autoStopTriggeredRef.current = true;
            recorder.stop();
            return;
          }
        } else {
          silenceStartedAtRef.current = null;
        }
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    rafIdRef.current = requestAnimationFrame(tick);
  };

  const start = async (deviceId?: string) => {
    const startGeneration = ++startGenerationRef.current;
    discardBlobRef.current = false;
    try {
      setErrorMessage("");
      setAudioBlob(null);
      resetSilenceState();
      setStatus("requesting_permission");

      // 权限状态预检
      let permState: PermissionState = "prompt";
      try {
        if (navigator.permissions?.query) {
          const perm = await navigator.permissions.query({ name: "microphone" as PermissionName });
          permState = perm.state;
          if (permState === "denied") {
            setStatus("error");
            setErrorMessage(
              `麦克风权限已被浏览器永久拒绝。\n修复方法：点击地址栏左侧的锁/信息图标 → 找到「麦克风」→ 改为「允许」→ 然后刷新页面。`
            );
            return;
          }
        }
      } catch {
        // permissions.query 可能不支持，继续尝试 getUserMedia
      }

      const constraints: MediaStreamConstraints = {
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (startGeneration !== startGenerationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      trackMediaStream(stream);

      // 音频电平表失败不阻塞录音
      try {
        await startAudioMeter(stream);
      } catch (meterError) {
        console.warn("[Recorder] Audio meter failed, recording without VU:", meterError);
      }
      if (startGeneration !== startGenerationRef.current) {
        untrackMediaStream(stream);
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        await cleanupAudioMeter();
        return;
      }

      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const chunks: Blob[] = [];

      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(chunks, {
          type: mimeType || "audio/webm",
        });

        void (async () => {
          await cleanupAudioMeter();
          if (streamRef.current) {
            untrackMediaStream(streamRef.current);
            streamRef.current.getTracks().forEach((track) => track.stop());
          }
          streamRef.current = null;
          try {
            await observerLifecycleRef.current.stopAfterPendingStart();
          } catch {
            // A realtime observer must never block archival recording teardown.
          }
          resetSilenceState();

          if (
            discardBlobRef.current ||
            startGeneration !== startGenerationRef.current
          ) {
            discardBlobRef.current = false;
            setAudioBlob(null);
            setStatus("idle");
            resolveStopPromise();
            return;
          }

          if (blob.size === 0) {
            setStatus("error");
            setErrorMessage("录音为空：请至少说 2-3 秒后再停止。");
            resolveStopPromise();
            return;
          }

          setAudioBlob(blob);
          setStatus("stopped");
          resolveStopPromise();
        })();
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      recordingStartedAtRef.current = performance.now();
      setStatus("recording");
      void observerLifecycleRef.current
        .start(() => options.onStreamReady?.(stream))
        .catch(() => {});
    } catch (err) {
      if (startGeneration !== startGenerationRef.current) {
        void cleanupAudioMeter();
        if (streamRef.current) {
          untrackMediaStream(streamRef.current);
          streamRef.current.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
        }
        resolveStopPromise();
        return;
      }
      console.error("[Recorder] getUserMedia failed:", err);
      void cleanupAudioMeter();
      if (streamRef.current) {
        untrackMediaStream(streamRef.current);
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      streamRef.current = null;
      resetSilenceState();
      setStatus("error");
      resolveStopPromise();

      const domErr = err as DOMException;
      const name = domErr?.name || "UnknownError";
      const detail = domErr?.message || String(err);

      if (name === "NotAllowedError") {
        setErrorMessage(
          `麦克风权限被拒绝。\n\n` +
          `修复方法（按顺序尝试）：\n` +
          `1. 点击地址栏左侧的锁/信息图标 → 麦克风 → 设为「允许」→ 刷新页面\n` +
          `2. 如果已允许但仍报错：打开 Chrome 设置 → 隐私和安全 → 网站设置 → 麦克风 → 找到 localhost → 删除 → 刷新页面重新授权\n` +
          `3. Windows：设置 → 隐私 → 麦克风 → 确保「允许应用访问你的麦克风」已开启`
        );
      } else if (name === "TypeError") {
        setErrorMessage(
          "当前浏览器不支持录音功能。请在 Chrome / Edge / Firefox 中打开此页面。\n\n如果是在微信内打开的，请点击右上角「...」→「在浏览器中打开」。"
        );
      } else if (name === "NotFoundError") {
        setErrorMessage("未检测到麦克风设备。请确认麦克风已正确连接。");
      } else if (name === "NotReadableError") {
        setErrorMessage("麦克风被其他软件占用。请关闭微信语音/腾讯会议/录音软件后重试。");
      } else if (name === "AbortError") {
        setErrorMessage("录音请求被中断，请重试。");
      } else {
        setErrorMessage(
          `录音失败 (${name})：${detail}\n\n` +
          `请尝试：\n` +
          `1. 检查麦克风是否连接\n` +
          `2. 关闭其他使用麦克风的程序\n` +
          `3. 在浏览器地址栏点击锁图标，确认麦克风权限为「允许」`
        );
      }
    }
  };

  const stop = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === "recording") {
      const stopPromise = ensureStopPromise();
      try {
        recorder.requestData();
      } catch {
        // ignore requestData failures
      }
      recorder.stop();
      return stopPromise;
    }
    return stopPromiseRef.current ?? Promise.resolve();
  };

  const discard = async () => {
    startGenerationRef.current += 1;
    discardBlobRef.current = true;
    const recorder = mediaRecorderRef.current;
    if (recorder?.state === "recording") {
      await stop();
    } else {
      await cleanupAudioMeter();
      if (streamRef.current) {
        untrackMediaStream(streamRef.current);
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      discardBlobRef.current = false;
    }
    await observerLifecycleRef.current.discard();
    setAudioBlob(null);
    setErrorMessage("");
    resetSilenceState();
    setStatus("idle");
  };

  const reset = () => {
    void cleanupAudioMeter();
    setAudioBlob(null);
    setErrorMessage("");
    resetSilenceState();
    setStatus("idle");
  };

  return {
    status,
    audioBlob,
    errorMessage,
    inputLevel,
    start,
    stop,
    discard,
    reset,
  };
}
