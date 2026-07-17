import { useState, useCallback, useRef, useEffect } from "react";
import { useStreamAsr } from "@shared/asr/useStreamAsr";
import { streamChatWebSocket } from "@features/chat/api/chatApi";
import type { TextChatStreamPayload } from "@features/chat/api/chatApi";
import type { StreamEvent } from "@features/chat/types/chat";
import { resolveAudioUrl } from "@features/chat/utils/chatUtils";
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

    const payload: TextChatStreamPayload = {
      text,
      promptMode,
      stage,
    };
    if (sessionIdRef.current) payload.sessionId = sessionIdRef.current;

    runChatStream(payload);
  }

  async function runChatStream(payload: TextChatStreamPayload) {
    try {
      await streamChatWebSocket(payload, processStreamEvent);
    } catch (err) {
      setError(getErrorMessage(err, "WebSocket 连接失败"));
    } finally {
      if (!cancelledRef.current) setStatus("done");
    }
  }

  function processStreamEvent(ev: StreamEvent) {
    switch (ev.type) {
      case "start":
        if (ev.sessionId) sessionIdRef.current = ev.sessionId;
        break;
      case "delta":
        if (ev.content) setLlmText((current) => current + ev.content);
        break;
      case "audio_segment":
        if (ev.audio) {
          audioQueueRef.current.push(ev.audio);
          playNextInQueue();
        }
        break;
      case "audio_done":
        break;
      case "done":
        setStatus("done");
        break;
      case "error":
        setError(ev.message ?? "Unknown model error");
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
