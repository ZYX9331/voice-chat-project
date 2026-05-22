import { useRef, useState } from "react";
import type {
  Dispatch,
  KeyboardEvent,
  SetStateAction,
  MutableRefObject,
} from "react";
import { API_BASE } from "@shared/config";
import { requestFullTts, streamSSE } from "@features/chat/api/chatApi";
import { resolveAudioUrl, uid } from "@features/chat/utils/chatUtils";
import type { ChatMsg } from "@features/chat/types/chat";

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

type UseTextChatParams = {
  currentSessionId: string;
  setCurrentSessionId: (id: string) => void;
  setCurrentSessionTitle: (title: string) => void;
  setMessages: Dispatch<SetStateAction<ChatMsg[]>>;
  refreshSessions: () => Promise<void>;
  resetTtsPlayback: () => void;
  enqueueTtsSegment: (base64: string, encoding?: string, index?: number) => void;
  playNextTtsSegment: () => string | null;
  ttsAudioDoneRef: MutableRefObject<boolean>;
  setAutoPlayAudioUrl: (value: string) => void;
  beginIncomingTtsStream: () => void;
  endIncomingTtsStream: () => void;
  setBackendStatus: (value: string) => void;
  setIsUploading: (value: boolean) => void;
  setPendingSince: (value: number | null) => void;
  setThinkingSeconds: (value: number) => void;
  setLastLatencySeconds: (value: number | null) => void;
  isUploading: boolean;
  isHydratingSession: boolean;
  promptMode: "screening" | "companion";
  systemPromptOverride: string;
  stage?: number;
  onStreamDone?: () => void;
  setCurrentSessionPromptMode: (mode: string) => void;
  setCurrentSessionUnansweredCount?: (value: number) => void;
};

export function useTextChat({
  currentSessionId,
  setCurrentSessionId,
  setCurrentSessionTitle,
  setMessages,
  refreshSessions,
  resetTtsPlayback,
  enqueueTtsSegment: appendIncomingTtsChunk,
  playNextTtsSegment: playMergedIncomingTts,
  ttsAudioDoneRef,
  setAutoPlayAudioUrl,
  beginIncomingTtsStream,
  endIncomingTtsStream,
  setBackendStatus,
  setIsUploading,
  setPendingSince,
  setThinkingSeconds,
  setLastLatencySeconds,
  isUploading,
  isHydratingSession,
  promptMode,
  systemPromptOverride,
  stage,
  onStreamDone,
  setCurrentSessionPromptMode,
  setCurrentSessionUnansweredCount,
}: UseTextChatParams) {
  const [textInput, setTextInput] = useState("");
  const audioChunkBase64Ref = useRef<string[]>([]);
  const ttsStreamStartedRef = useRef(false);

  async function handleSendText() {
    if (isUploading || isHydratingSession) return;

    const trimmed = textInput.trim();
    if (!trimmed) return;

    resetTtsPlayback();
    audioChunkBase64Ref.current = [];
    ttsStreamStartedRef.current = false;

    const assistantMsgId = uid();
    const startedAt = performance.now();
    const placeholder = "Thinking...";
    let streamSucceeded = false;
    let assistantText = "";
    let resolvedSessionId = currentSessionId;
    let receivedAudioSegments = false;

    setMessages((prev) => [
      ...prev,
      {
        id: uid(),
        role: "user",
        text: trimmed,
        createdAt: new Date().toISOString(),
      },
      {
        id: assistantMsgId,
        role: "assistant",
        text: placeholder,
        localOnly: true,
      },
    ]);
    setCurrentSessionUnansweredCount?.(0);

    setTextInput("");

    try {
      setIsUploading(true);
      setPendingSince(startedAt);
      setLastLatencySeconds(null);
      setBackendStatus("Backend: sending request");

        const payload: {
          text: string;
          sessionId: string | null;
          promptMode: "screening" | "companion";
          systemPromptOverride: string;
          stage?: number;
        } = {
          text: trimmed,
          sessionId: currentSessionId || null,
          promptMode,
          systemPromptOverride,
        };
        if (stage != null) {
          payload.stage = stage;
        }

        await streamSSE(
          `${API_BASE}/chat/text/stream-tts`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
          (event) => {
          if (event.type === "start") {
            if (event.sessionId) {
              resolvedSessionId = event.sessionId;
              setCurrentSessionId(event.sessionId);
            }
            if (event.sessionTitle) setCurrentSessionTitle(event.sessionTitle);
            setCurrentSessionPromptMode(promptMode);
            return;
          }

          if (event.type === "delta") {
            const delta = event.content || "";
            if (!delta) return;

            assistantText += delta;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      text: m.text === placeholder ? assistantText : assistantText,
                    }
                  : m
              )
            );
            return;
          }

          if (event.type === "audio_segment") {
            if (event.audio) {
              console.log(`[tts] received audio_segment idx=${event.index ?? "?"} base64_len=${event.audio.length}`);
              audioChunkBase64Ref.current.push(event.audio);
              if (!ttsStreamStartedRef.current) {
                beginIncomingTtsStream();
                ttsStreamStartedRef.current = true;
              }
              appendIncomingTtsChunk(event.audio, event.encoding, event.index);
              receivedAudioSegments = true;
            }
            return;
          }

          if (event.type === "audio_done") {
            console.log("[tts] received audio_done");
            ttsAudioDoneRef.current = true;
            const mergedUrl = playMergedIncomingTts();
            console.log("[tts] mergedUrl returned", mergedUrl);
            if (mergedUrl) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, audioUrl: mergedUrl } : m
                )
              );
              setAutoPlayAudioUrl(mergedUrl);
              console.log("[tts] assistant message audioUrl attached", mergedUrl);
            }
            audioChunkBase64Ref.current = [];
            ttsStreamStartedRef.current = false;
            endIncomingTtsStream();
            return;
          }

          if (event.type === "done") {
            streamSucceeded = true;
            if (!assistantText.trim()) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, text: "(No model content returned)", localOnly: true }
                    : m
                )
              );
            }
            onStreamDone?.();
            setBackendStatus("Backend: response received");
            return;
          }

          if (event.type === "error") {
            setBackendStatus("Backend: request failed");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      text: `Request failed: ${event.message ?? "Unknown error"}`,
                      localOnly: true,
                    }
                  : m
              )
            );
          }
        }
      );

      if (streamSucceeded) {
        if (assistantText.trim()) {
          if (!receivedAudioSegments) {
            void (async () => {
              const audioUrl = await requestFullTts(assistantText, resolvedSessionId);
              if (audioUrl) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, text: assistantText, audioUrl }
                      : m
                  )
                );
                setAutoPlayAudioUrl(resolveAudioUrl(audioUrl));
              }
            })();
          }
        }
        await refreshSessions();
      }
    } catch (error: unknown) {
      setBackendStatus("Backend: request failed");
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                text: `Request failed: ${getErrorMessage(error, "Unknown error")}`,
                localOnly: true,
              }
            : m
        )
      );
    } finally {
      setIsUploading(false);
      setPendingSince(null);
      setThinkingSeconds(0);
      setLastLatencySeconds((performance.now() - startedAt) / 1000);
    }
  }

  function handleTextKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSendText();
    }
  }

  return {
    textInput,
    setTextInput,
    handleSendText,
    handleTextKeyDown,
  };
}


