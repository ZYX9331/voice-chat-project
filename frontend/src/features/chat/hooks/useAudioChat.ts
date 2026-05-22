import { useEffect } from "react";
import { API_BASE } from "@shared/config";
import { requestFullTts, streamSSE } from "@features/chat/api/chatApi";
import { resolveAudioUrl, uid } from "@features/chat/utils/chatUtils";
import type { ChatMsg } from "@features/chat/types/chat";
import type { Dispatch, SetStateAction } from "react";

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

type UseAudioChatParams = {
  audioBlob: Blob | null;
  audioStreamPath?: string;
  currentSessionId: string;
  setCurrentSessionId: (id: string) => void;
  setCurrentSessionTitle: (title: string) => void;
  setMessages: Dispatch<SetStateAction<ChatMsg[]>>;
  refreshSessions: () => Promise<void>;
  resetTtsPlayback: () => void;
  setBackendStatus: (value: string) => void;
  setIsUploading: (value: boolean) => void;
  setPendingSince: (value: number | null) => void;
  setThinkingSeconds: (value: number) => void;
  setLastLatencySeconds: (value: number | null) => void;
  setAutoPlayAudioUrl: (value: string) => void;
  promptMode: "screening" | "companion";
  systemPromptOverride: string;
  stage?: number;
  onStreamDone?: () => void;
  setCurrentSessionPromptMode: (mode: string) => void;
  setCurrentSessionUnansweredCount?: (value: number) => void;
};

export function useAudioChat({
  audioBlob,
  audioStreamPath = "/chat/audio/stream",
  currentSessionId,
  setCurrentSessionId,
  setCurrentSessionTitle,
  setMessages,
  refreshSessions,
  resetTtsPlayback,
  setBackendStatus,
  setIsUploading,
  setPendingSince,
  setThinkingSeconds,
  setLastLatencySeconds,
  setAutoPlayAudioUrl,
  promptMode,
  systemPromptOverride,
  stage,
  onStreamDone,
  setCurrentSessionPromptMode,
  setCurrentSessionUnansweredCount,
}: UseAudioChatParams) {
  useEffect(() => {
    if (!audioBlob) return;

    resetTtsPlayback();
    const audioUrl = URL.createObjectURL(audioBlob);
    const audioMsgId = uid();
    const assistantMsgId = uid();
    const startedAt = performance.now();
    const placeholder = "正在思考…";
    let cancelled = false;
    let streamSucceeded = false;
    let assistantText = "";
    let resolvedSessionId = currentSessionId;

    setMessages((prev) => [
      ...prev,
      {
        id: audioMsgId,
        role: "user",
        text: "语音消息（转写中…）",
        audioUrl,
        localOnly: true,
      },
      {
        id: assistantMsgId,
        role: "assistant",
        text: placeholder,
        localOnly: true,
      },
    ]);
    setCurrentSessionUnansweredCount?.(0);

    (async () => {
      try {
        setIsUploading(true);
        setPendingSince(startedAt);
        setLastLatencySeconds(null);
        setBackendStatus("后端：上传中…");

        const form = new FormData();
        form.append("audio", audioBlob, "recording.webm");
        if (currentSessionId) form.append("sessionId", currentSessionId);
        form.append("deviceLabel", "browser");
        form.append("promptMode", promptMode);
        form.append("systemPromptOverride", systemPromptOverride);
        if (stage != null) {
          form.append("stage", String(stage));
        }

        await streamSSE(
          `${API_BASE}${audioStreamPath}`,
          {
            method: "POST",
            body: form,
          },
          (event) => {
            if (cancelled) return;

            if (event.type === "start") {
              if (event.sessionId) {
                resolvedSessionId = event.sessionId;
                setCurrentSessionId(event.sessionId);
              }
              if (event.sessionTitle) setCurrentSessionTitle(event.sessionTitle);
              setCurrentSessionPromptMode(promptMode);
              if (event.transcript) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === audioMsgId
                      ? {
                          ...m,
                          text: event.transcript,
                          createdAt: new Date().toISOString(),
                        }
                      : m
                  )
                );
              }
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
                        text: assistantText,
                      }
                    : m
                )
              );
              return;
            }

            if (event.type === "done") {
              streamSucceeded = true;
              if (!assistantText.trim()) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, text: "（模型未返回内容）", localOnly: true }
                    : m
                  )
                );
              }
              onStreamDone?.();
              setBackendStatus("后端：已返回结果 ✅");
              return;
            }

            if (event.type === "error") {
              setBackendStatus("后端：请求失败 ❌");
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        text: `调用失败：${event.message ?? "未知错误"}`,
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
          if (promptMode === "companion") {
            await refreshSessions();
          }
        }
      } catch (error: unknown) {
        if (cancelled) return;

        setBackendStatus("后端：请求失败 ❌");
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  text: `调用失败：${getErrorMessage(error, "未知错误")}`,
                  localOnly: true,
                }
              : m
          )
        );
      } finally {
        if (!cancelled) {
          setIsUploading(false);
          setPendingSince(null);
          setThinkingSeconds(0);
          setLastLatencySeconds((performance.now() - startedAt) / 1000);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioBlob]);
}


