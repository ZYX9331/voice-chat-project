import { useCallback, useEffect, useRef, useState } from "react";
import {
  registerRecorderAudioContext,
  trackMediaStream,
  untrackMediaStream,
  unregisterRecorderAudioContext,
} from "@shared/audio/exclusiveAudio";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { getStreamingWebSocketCandidateUrls } from "@shared/streamingOrigin";

// ---- Types ----

export type AsrStatus = "idle" | "connecting" | "recording" | "stopping";

export type AsrDebugInfo = {
  wsUrl: string;
  hasToken: boolean;
  inputSampleRate: number;
  sentChunks: number;
  inputRms: number;
  serverReceivedChunks: number;
};

export type UseStreamAsrOptions = {
  /** Required: which stage (e.g. 6 for serial sevens, 7 for repetition) */
  stage: number;
  /** Optional: pass an existing MediaStream instead of creating one */
  inputStream?: MediaStream;
  /** Optional: auth token override */
  token?: string;
  /** Called when transcript text arrives */
  onTranscript?: (text: string, isFinal: boolean) => void;
};

export type UseStreamAsrReturn = {
  /** Current connection state */
  status: AsrStatus;
  /** Latest partial transcript */
  transcript: string;
  /** Latest final transcript (accumulated) */
  finalText: string;
  /** Error message if any */
  error: string | null;
  /** Debug info (only visible in DEV) */
  debug: AsrDebugInfo;
  /** Start recording + streaming */
  start: (stream?: MediaStream) => Promise<void>;
  /** Stop recording gracefully and resolve with the last SAUC transcript. */
  stop: () => Promise<string>;
  /** Abort recording immediately and tear down local resources */
  abort: () => void;
};

// ---- Constants ----

const PCM_SAMPLE_RATE = 16000;
const CHUNK_MS = 200;
const SAMPLES_PER_CHUNK = Math.round((PCM_SAMPLE_RATE * CHUNK_MS) / 1000);
const STREAM_WS_CONNECT_TIMEOUT_MS = 8_000;
const DEBUG_STREAM_ASR = false;

function debugStreamAsrLog(...args: unknown[]) {
  void args;
}

function debugStreamAsrWarn(...args: unknown[]) {
  if (DEBUG_STREAM_ASR) {
    console.warn(...args);
  }
}

// ---- Audio DSP ----

function resampleFloat32(
  input: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number
): Float32Array {
  if (!input.length || inputSampleRate === outputSampleRate) return input;
  const ratio = inputSampleRate / outputSampleRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const pos = i * ratio;
    const li = Math.floor(pos);
    const ri = Math.min(li + 1, input.length - 1);
    output[i] = input[li] * (1 - (pos - li)) + input[ri] * (pos - li);
  }
  return output;
}

function float32ToInt16(f32: Float32Array): Int16Array {
  const i16 = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) {
    const s = Math.max(-1, Math.min(1, f32[i]));
    i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return i16;
}

function computeRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
  return Math.sqrt(sumSq / samples.length);
}

function applyAdaptiveGain(samples: Float32Array): Float32Array {
  // Compute current RMS to determine if we need gain
  const rms = computeRms(samples);
  // Target RMS ~0.05 (moderate speech level for SAUC)
  // Cap gain at 20x to avoid clipping normal speech
  const gain = rms > 0 ? Math.min(20, 0.05 / rms) : 1;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-1, Math.min(1, samples[i] * gain));
  }
  return out;
}

// ---- Hook ----

export function useStreamAsr(options: UseStreamAsrOptions): UseStreamAsrReturn {
  const { stage, inputStream, token, onTranscript } = options;

  const [status, setStatus] = useState<AsrStatus>("idle");
  const [transcript, setTranscript] = useState("");
  const [finalText, setFinalText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [debug, setDebug] = useState<AsrDebugInfo>({
    wsUrl: "",
    hasToken: false,
    inputSampleRate: 0,
    sentChunks: 0,
    inputRms: 0,
    serverReceivedChunks: 0,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunkBufRef = useRef<Float32Array>(new Float32Array(0));
  const genRef = useRef(0);
  const connectTimerRef = useRef<number | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const latestTextRef = useRef("");
  const stopResultRef = useRef<Promise<string> | null>(null);
  const resolveStopRef = useRef<((text: string) => void) | null>(null);

  const resolveStop = useCallback((text?: string) => {
    const resolve = resolveStopRef.current;
    if (!resolve) return;
    resolveStopRef.current = null;
    stopResultRef.current = null;
    resolve((text ?? latestTextRef.current).trim());
  }, []);

  const cleanup = useCallback(() => {
    if (connectTimerRef.current !== null) {
      window.clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      unregisterRecorderAudioContext(audioCtxRef.current);
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      untrackMediaStream(streamRef.current);
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "done" }));
      }
      ws.close();
    }
    resolveStop();
  }, [resolveStop]);

  const start = useCallback(async (overrideStream?: MediaStream) => {
    cleanup();
    const gen = ++genRef.current;
    setStatus("connecting");
    setTranscript("");
    setFinalText("");
    latestTextRef.current = "";
    setError(null);
    setDebug({ wsUrl: "", hasToken: false, inputSampleRate: 0, sentChunks: 0, inputRms: 0, serverReceivedChunks: 0 });

    try {
      const wsToken = token ?? localStorage.getItem(AUTH_TOKEN_KEY) ?? "";
      const wsUrls = getStreamingWebSocketCandidateUrls(
        `/api/v1/ad-test/audio/stream-ws?stage=${stage}`
      );
      setDebug((prev) => ({
        ...prev,
        wsUrl: wsUrls[0],
        hasToken: Boolean(wsToken),
      }));

      const stream = overrideStream ?? inputStream ?? (await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: { exact: false },
          noiseSuppression: { ideal: false },
          autoGainControl: { ideal: true },
        },
      }));
      if (gen !== genRef.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      streamRef.current = stream;
      trackMediaStream(stream);
      debugStreamAsrLog("[useStreamAsr] getUserMedia OK", {
        tracks: stream.getAudioTracks().map(t => ({ muted: t.muted, readyState: t.readyState, label: t.label })),
      });

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      registerRecorderAudioContext(audioCtx);
      const inputSampleRate = audioCtx.sampleRate;
      debugStreamAsrLog("[useStreamAsr] AudioContext created", {
        state: audioCtx.state,
        sampleRate: inputSampleRate,
        gen,
      });
      setDebug((prev) => ({ ...prev, inputSampleRate }));

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(1024, 1, 1);
      processorRef.current = processor;
      chunkBufRef.current = new Float32Array(0);

      let candidateIndex = 0;
      let hasOpened = false;
      let ws = new WebSocket(wsUrls[candidateIndex]);
      wsRef.current = ws;
      ws.binaryType = "arraybuffer";

      const handleOpen = () => {
        if (gen !== genRef.current) return;
        clearWebSocketConnectTimer();
        hasOpened = true;
        ws.send(JSON.stringify({ type: "start", token: wsToken }));
        debugStreamAsrLog("[useStreamAsr] WS open, ctx.state:", audioCtx.state);
        audioCtx.resume().then(() => {
          if (gen !== genRef.current) return;
          debugStreamAsrLog("[useStreamAsr] resume() resolved, ctx.state:", audioCtx.state);
          if (audioCtx.state !== "running") {
            console.error("[useStreamAsr] ctx still NOT running after resume!");
            setError(`AudioContext 无法启动 (state=${audioCtx.state})`);
            return;
          }
          source.connect(processor);
          const gainNode = audioCtx.createGain();
          gainNode.gain.value = 0;
          processor.connect(gainNode);
          gainNode.connect(audioCtx.destination);
          debugStreamAsrLog("[useStreamAsr] audio graph connected OK");
        }).catch((e) => {
          console.error("[useStreamAsr] resume() rejected:", e);
        });
        setStatus("recording");
      };
      ws.onopen = handleOpen;

      const handleMessage = (ev: MessageEvent) => {
        if (gen !== genRef.current) return;
        try {
          const msg = JSON.parse(ev.data as string);
          if (msg.type === "transcript") {
            const text = msg.text ?? "";
            const isFinal = Boolean(msg.isFinal);
            latestTextRef.current = text;
            setTranscript(text);
            if (isFinal) {
              setFinalText(text);
              resolveStop(text);
            }
            onTranscript?.(text, isFinal);
          } else if (msg.type === "debug") {
            setDebug((prev) => ({ ...prev, serverReceivedChunks: Number(msg.chunkCount) || 0 }));
          } else if (msg.type === "error") {
            console.error("[useStreamAsr] backend error", msg);
            setError(msg.message ?? null);
          }
        } catch { /* ignore parse errors */ }
      };
      ws.onmessage = handleMessage;

      const handleError = () => {
        clearWebSocketConnectTimer();
        if (!hasOpened && connectNextWebSocket()) return;
        console.error("[useStreamAsr] websocket error");
        setError("WebSocket 连接失败");
      };
      ws.onerror = handleError;

      const handleClose = (ev: CloseEvent) => {
        if (gen !== genRef.current) return;
        clearWebSocketConnectTimer();
        if (!hasOpened && connectNextWebSocket()) return;
        debugStreamAsrWarn("[useStreamAsr] websocket closed", {
          code: ev.code,
          reason: ev.reason,
          wasClean: ev.wasClean,
        });
        if (ev.code === 4001) setError("登录失效，请重新登录");
        resolveStop();
        cleanup();
        setStatus("idle");
      };
      ws.onclose = handleClose;

      function connectNextWebSocket() {
        if (
          gen !== genRef.current ||
          candidateIndex + 1 >= wsUrls.length
        ) {
          return false;
        }
        const failedSocket = ws;
        failedSocket.onopen = null;
        failedSocket.onmessage = null;
        failedSocket.onerror = null;
        failedSocket.onclose = null;
        failedSocket.close();

        candidateIndex += 1;
        hasOpened = false;
        ws = new WebSocket(wsUrls[candidateIndex]);
        wsRef.current = ws;
        ws.binaryType = "arraybuffer";
        ws.onopen = handleOpen;
        ws.onmessage = handleMessage;
        ws.onerror = handleError;
        ws.onclose = handleClose;
        setDebug((prev) => ({ ...prev, wsUrl: wsUrls[candidateIndex] }));
        armWebSocketConnectTimer();
        return true;
      }

      function clearWebSocketConnectTimer() {
        if (connectTimerRef.current === null) return;
        window.clearTimeout(connectTimerRef.current);
        connectTimerRef.current = null;
      }

      function armWebSocketConnectTimer() {
        clearWebSocketConnectTimer();
        connectTimerRef.current = window.setTimeout(() => {
          connectTimerRef.current = null;
          if (gen !== genRef.current || hasOpened) return;
          if (connectNextWebSocket()) return;
          setError("WebSocket 连接超时");
          ws.close();
        }, STREAM_WS_CONNECT_TIMEOUT_MS);
      }

      armWebSocketConnectTimer();

      let procCallCount = 0;
      const procLogEvery = 20;
      processor.onaudioprocess = (ev) => {
        if (gen !== genRef.current) return;
        procCallCount++;
        const input = ev.inputBuffer.getChannelData(0);
        const resampled = resampleFloat32(input, inputSampleRate, PCM_SAMPLE_RATE);
        const rms = computeRms(resampled);
        if (procCallCount % procLogEvery === 1) {
          const track = streamRef.current?.getAudioTracks()[0];
          debugStreamAsrLog("[useStreamAsr] onaudioprocess", {
            call: procCallCount,
            rms: Number(rms.toFixed(6)),
            ctxState: audioCtx.state,
            trackMuted: track?.muted,
            trackReady: track?.readyState,
            resampledLen: resampled.length,
          });
        }
        setDebug((prev) => ({ ...prev, inputRms: Number(rms.toFixed(4)) }));

        const current = chunkBufRef.current;
        const merged = new Float32Array(current.length + resampled.length);
        merged.set(current);
        merged.set(resampled, current.length);

        let offset = 0;
        while (offset + SAMPLES_PER_CHUNK <= merged.length) {
          const chunk = merged.slice(offset, offset + SAMPLES_PER_CHUNK);
          const gained = applyAdaptiveGain(chunk);
          const pcm = float32ToInt16(gained);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(pcm.buffer);
          }
          setDebug((prev) => ({ ...prev, sentChunks: prev.sentChunks + 1 }));
          offset += SAMPLES_PER_CHUNK;
        }
        chunkBufRef.current = merged.slice(offset);
      };
    } catch (err) {
      if (gen !== genRef.current) return;
      setError(getErrorMessage(err, "录音启动失败"));
      setStatus("idle");
      cleanup();
    }
  }, [cleanup, resolveStop, stage, token, inputStream, onTranscript]);

  const stop = useCallback((): Promise<string> => {
    if (stopResultRef.current) return stopResultRef.current;
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    const hasActiveSession = Boolean(
      wsRef.current ||
      audioCtxRef.current ||
      streamRef.current ||
      processorRef.current
    );
    if (!hasActiveSession) {
      setStatus("idle");
      return Promise.resolve(latestTextRef.current.trim());
    }
    const result = new Promise<string>((resolve) => {
      resolveStopRef.current = resolve;
    });
    stopResultRef.current = result;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "done" }));
    }
    setStatus("stopping");
    const stopGen = genRef.current;
    stopTimerRef.current = window.setTimeout(() => {
      if (stopGen !== genRef.current) {
        return;
      }
      stopTimerRef.current = null;
      debugStreamAsrWarn("[useStreamAsr] stop timeout finalize", { stopGen });
      cleanup();
      setStatus("idle");
    }, 3000);
    return result;
  }, [cleanup]);

  const abort = useCallback(() => {
    genRef.current += 1;
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    cleanup();
    setStatus("idle");
  }, [cleanup]);

  useEffect(() => () => cleanup(), [cleanup]);

  return { status, transcript, finalText, error, debug, start, stop, abort };
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}
