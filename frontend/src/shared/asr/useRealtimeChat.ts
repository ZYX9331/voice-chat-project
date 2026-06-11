import { useState, useCallback, useRef, useEffect } from "react";
import { useStreamAsr } from "@shared/asr/useStreamAsr";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { resolveAudioUrl } from "@features/chat/utils/chatUtils";
import { API_BASE } from "@shared/config";
import { getErrorMessage } from "@shared/errorUtils";

// ---- Types ----

export type PipelineStatus = "idle" | "listening" | "thinking" | "speaking" | "done";

export type PipelineState = {
  status: PipelineStatus;
  asrTranscript: string;
  asrFinal: string;
  llmText: string;
  error: string | null;
};

export type UseRealtimeChatOptions = {
  stage: number;
  promptMode?: "screening" | "companion";
  sessionId?: string;
};

// ---- SSE event types ----
type SseEvent =
  | { type: "start"; sessionId: string; sessionTitle: string; transcript: string }
  | { type: "delta"; content: string }
  | { type: "audio_segment"; segmentId: string; index: number; encoding: string; audio: string }
  | { type: "audio_done" }
  | { type: "done" }
  | { type: "error"; message: string };

// ---- Hook ----

export function useRealtimeChat(options: UseRealtimeChatOptions) {
  const { stage, promptMode = "companion", sessionId: initialSessionId } = options;

  const [status, setStatus] = useState<PipelineStatus>("idle");
  const [llmText, setLlmText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const sessionIdRef = useRef(initialSessionId ?? "");
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioQueueRef = useRef<string[]>([]);
  const cancelledRef = useRef(false);

  const asr = useStreamAsr({
    stage,
    onTranscript: (_partial, isFinal) => {
      if (isFinal && _partial.trim()) {
        handleAsrComplete(_partial.trim());
      }
    },
  });

  function handleAsrComplete(text: string) {
    if (cancelledRef.current) return;
    setStatus("thinking");
    setError(null);
    setLlmText("");
    audioQueueRef.current = [];
    stopActiveAudio();

    const token = localStorage.getItem(AUTH_TOKEN_KEY) ?? "";
    const body: Record<string, unknown> = {
      text,
      promptMode,
      stage,
    };
    if (sessionIdRef.current) body.sessionId = sessionIdRef.current;

    runSSE(body, token);
  }

  async function runSSE(body: Record<string, unknown>, token: string) {
    try {
      const res = await fetch(`${API_BASE}/chat/text/stream-tts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        setError(`HTTP ${res.status}`);
        setStatus("done");
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) return;

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done || cancelledRef.current) break;
        buffer += decoder.decode(value, { stream: true });

        // Parse SSE events
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        let eventData: Record<string, unknown> | null = null;

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            try {
              eventData = JSON.parse(line.slice(6));
              processSSEEvent(eventData as unknown as SseEvent);
            } catch { /* skip partial JSON */ }
          }
        }
      }
    } catch (err) {
      setError(getErrorMessage(err, "SSE 连接失败"));
    } finally {
      if (!cancelledRef.current) setStatus("done");
    }
  }

  function processSSEEvent(ev: SseEvent) {
    switch (ev.type) {
      case "start":
        if (ev.sessionId) sessionIdRef.current = ev.sessionId;
        break;
      case "delta":
        setLlmText(ev.content);
        break;
      case "audio_segment":
        audioQueueRef.current.push(ev.audio);
        playNextInQueue();
        break;
      case "audio_done":
        break;
      case "done":
        setStatus("done");
        break;
      case "error":
        setError(ev.message);
        break;
    }
  }

  function playNextInQueue() {
    if (activeAudioRef.current) return; // already playing
    const nextB64 = audioQueueRef.current.shift();
    if (!nextB64) return;

    const binary = atob(nextB64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: "audio/mp3" });
    const url = URL.createObjectURL(blob);

    const audio = new Audio(resolveAudioUrl(url));
    activeAudioRef.current = audio;
    audio.onended = () => {
      activeAudioRef.current = null;
      URL.revokeObjectURL(url);
      if (audioQueueRef.current.length > 0) {
        playNextInQueue();
      } else {
        setStatus("done");
      }
    };
    audio.play().catch(() => {
      activeAudioRef.current = null;
      URL.revokeObjectURL(url);
    });
  }

  function stopActiveAudio() {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current.removeAttribute("src");
      activeAudioRef.current.load();
      activeAudioRef.current = null;
    }
  }

  const start = useCallback(async () => {
    cancelledRef.current = false;
    setStatus("listening");
    setError(null);
    setLlmText("");
    await asr.start();
  }, [asr]);

  const stop = useCallback(() => {
    cancelledRef.current = true;
    asr.stop();
    stopActiveAudio();
    setStatus("idle");
  }, [asr]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    asr.stop();
    stopActiveAudio();
    audioQueueRef.current = [];
    setStatus("idle");
    setError(null);
  }, [asr]);

  useEffect(() => () => {
    cancelledRef.current = true;
    stopActiveAudio();
  }, []);

  return {
    status,
    asrTranscript: asr.transcript,
    asrFinal: asr.finalText,
    asrDebug: asr.debug,
    asrError: asr.error,
    llmText,
    error,
    start,
    stop,
    cancel,
  };
}
