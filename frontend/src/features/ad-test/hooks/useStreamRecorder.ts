import { useCallback, useEffect, useRef, useState } from "react";
import {
  registerRecorderAudioContext,
  trackMediaStream,
  untrackMediaStream,
  unregisterRecorderAudioContext,
} from "@shared/audio/exclusiveAudio";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";

type StreamRecorderState = {
  status: "idle" | "connecting" | "recording" | "stopping";
  transcript: string;
  finalText: string;
  error: string | null;
  debugUrl: string;
  debugHasToken: boolean;
  debugInputSampleRate: number;
  debugSentChunks: number;
  debugInputRms: number;
  debugServerReceivedChunks: number;
};

const PCM_SAMPLE_RATE = 16000;
const CHUNK_MS = 200;
const SAMPLES_PER_CHUNK = Math.round((PCM_SAMPLE_RATE * CHUNK_MS) / 1000);
const WS_DEBUG_TAG = "ws-debug-2026-05-27-01";

function resampleFloat32(
  input: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number
): Float32Array {
  if (!input.length || inputSampleRate === outputSampleRate) {
    return input;
  }

  const ratio = inputSampleRate / outputSampleRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const position = i * ratio;
    const leftIndex = Math.floor(position);
    const rightIndex = Math.min(leftIndex + 1, input.length - 1);
    const weight = position - leftIndex;
    output[i] = input[leftIndex] * (1 - weight) + input[rightIndex] * weight;
  }

  return output;
}

function float32ToInt16(float32: Float32Array): Int16Array {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return int16;
}

function computeRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i] ?? 0;
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / samples.length);
}

export function useStreamRecorder() {
  const [state, setState] = useState<StreamRecorderState>({
    status: "idle",
    transcript: "",
    finalText: "",
    error: null,
    debugUrl: "",
    debugHasToken: false,
    debugInputSampleRate: 0,
    debugSentChunks: 0,
    debugInputRms: 0,
    debugServerReceivedChunks: 0,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunkBufRef = useRef<Float32Array>(new Float32Array(0));
  const connectionGenRef = useRef(0);

  const cleanup = useCallback(() => {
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
      streamRef.current.getTracks().forEach((track) => track.stop());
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
  }, []);

  const onTranscript = useCallback((text: string, isFinal: boolean) => {
    setState((prev) => ({
      ...prev,
      transcript: text,
      finalText: isFinal ? text : prev.finalText,
    }));
  }, []);

  const start = useCallback(
    async (wsUrl: string, token?: string, inputStream?: MediaStream) => {
      cleanup();
      const gen = ++connectionGenRef.current;
      setState({
        status: "connecting",
        transcript: "",
        finalText: "",
        error: null,
        debugUrl: "",
        debugHasToken: false,
        debugInputSampleRate: 0,
        debugSentChunks: 0,
        debugInputRms: 0,
        debugServerReceivedChunks: 0,
      });

      try {
        const wsToken = token || localStorage.getItem(AUTH_TOKEN_KEY) || "";
        const wsUrlWithAuth = wsUrl.includes("?")
          ? `${wsUrl}&token=${encodeURIComponent(wsToken)}`
          : `${wsUrl}?token=${encodeURIComponent(wsToken)}`;
        console.info("[useStreamRecorder:start]", {
          debugTag: WS_DEBUG_TAG,
          wsUrl,
          wsUrlWithAuth,
          hasToken: Boolean(wsToken),
        });
        setState((prev) => ({
          ...prev,
          debugUrl: wsUrlWithAuth,
          debugHasToken: Boolean(wsToken),
        }));

        const stream =
          inputStream ??
          (await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: false,
            },
          }));
        if (gen !== connectionGenRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        trackMediaStream(stream);

        const audioCtx = new AudioContext();
        audioCtxRef.current = audioCtx;
        registerRecorderAudioContext(audioCtx);
        const inputSampleRate = audioCtx.sampleRate;
        setState((prev) => ({
          ...prev,
          debugInputSampleRate: inputSampleRate,
        }));

        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(1024, 1, 1);
        processorRef.current = processor;
        chunkBufRef.current = new Float32Array(0);

        const ws = new WebSocket(wsUrlWithAuth);
        wsRef.current = ws;
        ws.binaryType = "arraybuffer";

        ws.onopen = () => {
          if (gen !== connectionGenRef.current) return;
          // Resume AudioContext — Chrome requires explicit resume after user gesture
          audioCtx.resume().then(() => {
            if (gen !== connectionGenRef.current) return;
            if (audioCtx.state !== "running") {
              console.error("[useStreamRecorder] AudioContext resume failed, state:", audioCtx.state);
              setState((prev) => ({
                ...prev,
                error: `AudioContext 无法启动 (state=${audioCtx.state})，请尝试点击页面后重试`,
              }));
              return;
            }
            // Only connect the audio graph AFTER WebSocket is open AND AudioContext is running.
            // If we connect earlier, onaudioprocess fires before WS is ready
            // and early PCM chunks get dropped → ASR misses the beginning.
            source.connect(processor);
            const gainNode = audioCtx.createGain();
            gainNode.gain.value = 0;
            processor.connect(gainNode);
            gainNode.connect(audioCtx.destination);
            console.info("[useStreamRecorder] audio graph connected, ctx.state:", audioCtx.state, "inputSampleRate:", inputSampleRate);
          });
          setState((prev) => ({
            ...prev,
            status: "recording",
            error: null,
            debugUrl: wsUrlWithAuth,
            debugHasToken: Boolean(wsToken),
          }));
        };

        ws.onmessage = (event) => {
          if (gen !== connectionGenRef.current) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === "transcript") {
              onTranscript(msg.text || "", Boolean(msg.isFinal));
            } else if (msg.type === "debug") {
              setState((prev) => ({
                ...prev,
                debugServerReceivedChunks:
                  typeof msg.chunkCount === "number"
                    ? msg.chunkCount
                    : prev.debugServerReceivedChunks,
              }));
            } else if (msg.type === "error") {
              setState((prev) => ({ ...prev, error: msg.message || null }));
            }
          } catch {
            // ignore parse errors
          }
        };

        ws.onerror = () => {
          if (gen !== connectionGenRef.current) return;
          setState((prev) => ({
            ...prev,
            error: `WebSocket连接失败 [${WS_DEBUG_TAG}] hasToken=${String(Boolean(wsToken))} url=${wsUrlWithAuth}`,
          }));
        };

        ws.onclose = (ev) => {
          if (gen !== connectionGenRef.current) return;
          console.info("[useStreamRecorder:close]", {
            debugTag: WS_DEBUG_TAG,
            code: ev.code,
            reason: ev.reason,
            wasClean: ev.wasClean,
          });
          if (ev.code === 4001) {
            setState((prev) => ({
              ...prev,
              status: "idle",
              error: `登录失效，请重新登录后再试 [${WS_DEBUG_TAG}] hasToken=${String(Boolean(wsToken))} url=${wsUrlWithAuth}`,
            }));
            return;
          }
          setState((prev) => ({
            ...prev,
            status: "idle",
          }));
        };

        processor.onaudioprocess = (event) => {
          if (gen !== connectionGenRef.current) return;

          const input = event.inputBuffer.getChannelData(0);
          const resampled = resampleFloat32(input, inputSampleRate, PCM_SAMPLE_RATE);
          const rms = computeRms(resampled);

          // Debug: detect silent input (possible causes: AEC suppression, track muted, ctx suspended)
          if (rms === 0 && streamRef.current) {
            const track = streamRef.current.getAudioTracks()[0];
            if (track) {
              console.warn("[useStreamRecorder] input rms=0, track.muted:", track.muted, "track.readyState:", track.readyState, "ctx.state:", audioCtx.state);
            }
          }

          setState((prev) => ({
            ...prev,
            debugInputRms: Number(rms.toFixed(4)),
          }));
          const current = chunkBufRef.current;
          const merged = new Float32Array(current.length + resampled.length);
          merged.set(current);
          merged.set(resampled, current.length);

          let offset = 0;
          while (offset + SAMPLES_PER_CHUNK <= merged.length) {
            const chunk = merged.slice(offset, offset + SAMPLES_PER_CHUNK);
            // Boost gain for weak mic signals (compensates Chrome's conservative AGC).
            // Boost is soft-limited to [-1, 1] to avoid clipping.
            const BOOST_GAIN = 50;
            const gained = new Float32Array(chunk.length);
            for (let gi = 0; gi < chunk.length; gi += 1) {
              gained[gi] = Math.max(-1, Math.min(1, chunk[gi] * BOOST_GAIN));
            }
            const pcm = float32ToInt16(gained);

            // 无论 WS 是否断开都要追踪计数；断开后不再 send
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(pcm.buffer);
            } else {
              console.warn(
                `[useStreamRecorder:onaudioprocess] dropping pcm chunk: ws=${String(Boolean(wsRef.current))} readyState=${wsRef.current?.readyState ?? "null"} gen=${gen}`
              );
            }
            setState((prev) => ({
              ...prev,
              debugSentChunks: prev.debugSentChunks + 1,
            }));
            offset += SAMPLES_PER_CHUNK;
          }
          chunkBufRef.current = merged.slice(offset);
        };

        // Audio graph connected in ws.onopen (after WebSocket is ready)
      } catch (err) {
        if (gen !== connectionGenRef.current) return;
        const wsToken = token || localStorage.getItem(AUTH_TOKEN_KEY) || "";
        const wsUrlWithAuth = wsUrl.includes("?")
          ? `${wsUrl}&token=${encodeURIComponent(wsToken)}`
          : `${wsUrl}?token=${encodeURIComponent(wsToken)}`;
        setState((prev) => ({
          ...prev,
          status: "idle",
          error: `${String(err)} [${WS_DEBUG_TAG}] hasToken=${String(Boolean(wsToken))} url=${wsUrlWithAuth}`,
        }));
        cleanup();
      }
    },
    [cleanup, onTranscript]
  );

  const stop = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "done" }));
    }
    setState((prev) => ({ ...prev, status: "stopping" }));

    let timeoutId: number | undefined;
    const finalize = () => {
      if (timeoutId != null) {
        window.clearTimeout(timeoutId);
      }
      cleanup();
      setState((prev) => ({
        ...prev,
        status: "idle",
      }));
    };

    timeoutId = window.setTimeout(finalize, 3000);

    const wsCurrent = wsRef.current;
    if (wsCurrent) {
      const origOnClose = wsCurrent.onclose;
      wsCurrent.onclose = (ev) => {
        finalize();
        if (origOnClose) {
          origOnClose.call(wsCurrent, ev);
        }
      };

      const origOnMessage = wsCurrent.onmessage;
      wsCurrent.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "transcript" && msg.isFinal) {
            setState((prev) => ({
              ...prev,
              transcript: msg.text || "",
              finalText: msg.text || prev.finalText,
            }));
            finalize();
            return;
          }
        } catch {
          // ignore parse errors
        }
        if (origOnMessage) {
          origOnMessage.call(wsCurrent, ev);
        }
      };
    }
  }, [cleanup]);

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  return {
    ...state,
    start,
    stop,
  };
}
