import { useRef, useState } from "react";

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

type UseRecorderOptions = {
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  silenceLevelThreshold?: number;
  speechLevelThreshold?: number;
  minRecordingMs?: number;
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
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const silenceStartedAtRef = useRef<number | null>(null);
  const hasDetectedSpeechRef = useRef(false);
  const autoStopTriggeredRef = useRef(false);

  const resetSilenceState = () => {
    recordingStartedAtRef.current = null;
    silenceStartedAtRef.current = null;
    hasDetectedSpeechRef.current = false;
    autoStopTriggeredRef.current = false;
  };

  const cleanupAudioMeter = () => {
    if (rafIdRef.current != null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    silenceStartedAtRef.current = null;
    setInputLevel(0);
  };

  const startAudioMeter = async (stream: MediaStream) => {
    cleanupAudioMeter();

    const AudioCtxCtor =
      window.AudioContext ||
      (window as WindowWithWebkitAudioContext).webkitAudioContext;

    const ctx = new AudioCtxCtor();
    audioCtxRef.current = ctx;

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
    try {
      setErrorMessage("");
      setAudioBlob(null);
      resetSilenceState();
      setStatus("requesting_permission");

      const audioConstraints: MediaTrackConstraints = {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
      });

      streamRef.current = stream;
      await startAudioMeter(stream);

      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";

      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );

      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: mimeType || "audio/webm",
        });

        cleanupAudioMeter();

        if (blob.size === 0) {
          setStatus("error");
          setErrorMessage("录音为空：请至少说 2-3 秒后再停止。");
          streamRef.current?.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          resetSilenceState();
          return;
        }

        setAudioBlob(blob);
        setStatus("stopped");

        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        resetSilenceState();
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      recordingStartedAtRef.current = performance.now();
      setStatus("recording");
    } catch (err) {
      console.error(err);
      cleanupAudioMeter();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      resetSilenceState();
      setStatus("error");
      setErrorMessage("无法访问麦克风：请检查权限，或确认是否被其他软件占用。");
    }
  };

  const stop = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === "recording") {
      recorder.stop();
    }
  };

  const reset = () => {
    cleanupAudioMeter();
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
    reset,
  };
}
