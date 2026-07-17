import { useEffect } from "react";
import { API_BASE } from "@shared/config";
import { useRef } from "react";
import { registerMocaNavigationDiscardHandler } from "@shared/audio/transientAudio";
import { createMocaAudioRunScope } from "@features/chat/hooks/mocaAudioRunScope";
import { getErrorMessage } from "@shared/errorUtils";
import { requestFullTts, streamSSE } from "@features/chat/api/chatApi";
import { resolveAudioUrl, uid } from "@features/chat/utils/chatUtils";
import type { ChatMsg } from "@features/chat/types/chat";
import type { StreamEvent } from "@features/chat/types/chat";
import type { Dispatch, SetStateAction } from "react";

function getFriendlyAudioErrorMessage(message?: string) {
  const raw = (message || "").trim();
  if (!raw) return "未知错误";
  if (
    raw.includes("SAUC error: code=20000003") ||
    raw.includes("no valid speech in audio")
  ) {
    return "没有听到清晰语音，请点击重试，并在开始后直接说出答案。";
  }
  return raw;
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
  canUseAudioChat: boolean;
  llmTtsEnabled?: boolean;
  promptMode: "screening" | "companion";
  systemPromptOverride: string;
  stage?: number;
  interactionMode?: string;
  transcriptText?: string | null;
  transcriptSource?: "sauc_realtime" | null;
  segmentMeta?: Array<{
    segmentIndex: number;
    segmentStartAt: number;
    segmentEndAt: number | null;
    stopReason: string;
    isSystemInterrupted: boolean;
  }> | null;
  onStreamDone?: (event: Extract<StreamEvent, { type: "done" }>) => void;
  onStreamError?: (event?: Extract<StreamEvent, { type: "error" }>) => void;
  setCurrentSessionPromptMode: (mode: string) => void;
  setCurrentSessionUnansweredCount?: (value: number) => void;
  enableMocaNavigationDiscard?: boolean;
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
  canUseAudioChat,
  llmTtsEnabled = true,
  promptMode,
  systemPromptOverride,
  stage,
  interactionMode,
  transcriptText,
  transcriptSource,
  segmentMeta,
  onStreamDone,
  onStreamError,
  setCurrentSessionPromptMode,
  setCurrentSessionUnansweredCount,
  enableMocaNavigationDiscard = false,
}: UseAudioChatParams) {
  const mocaRunScopeRef =
    useRef<ReturnType<typeof createMocaAudioRunScope> | null>(null);

  useEffect(() => {
    if (!import.meta.env.DEV || !enableMocaNavigationDiscard) return;
    const scope =
      mocaRunScopeRef.current ??
      (mocaRunScopeRef.current = createMocaAudioRunScope());
    const unregister = registerMocaNavigationDiscardHandler(() =>
      scope.discard()
    );
    return () => {
      unregister();
      if (mocaRunScopeRef.current === scope) {
        mocaRunScopeRef.current = null;
      }
      void scope.discard();
    };
  }, [enableMocaNavigationDiscard]);

  useEffect(() => {
    if (!audioBlob || !canUseAudioChat) return;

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
    const mocaRunScope =
      import.meta.env.DEV && enableMocaNavigationDiscard
        ? mocaRunScopeRef.current ??
          (mocaRunScopeRef.current = createMocaAudioRunScope())
        : null;
    const mocaRun = mocaRunScope?.begin() ?? null;
    const isCurrent = () => !cancelled && (!mocaRun || mocaRun.isCurrent());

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

    const runTask = (async () => {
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
        form.append("assistantMessageId", assistantMsgId);
        if (stage != null) {
          form.append("stage", String(stage));
        }
        if (interactionMode) {
          form.append("interactionMode", interactionMode);
        }
        if (transcriptSource) {
          form.append("transcriptText", transcriptText || "");
        } else if (transcriptText) {
          form.append("transcriptText", transcriptText);
        }
        if (transcriptSource) {
          form.append("transcriptSource", transcriptSource);
        }
        if (segmentMeta) {
          form.append("segmentMeta", JSON.stringify(segmentMeta));
        }

        await streamSSE(
          `${API_BASE}${audioStreamPath}`,
          {
            method: "POST",
            body: form,
            signal: mocaRun?.signal,
          },
          (event) => {
            if (!isCurrent()) return;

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
              if (!assistantText.trim() && !event.suppressAssistantPlaceholder) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, text: "（模型未返回内容）", localOnly: true }
                    : m
                  )
                );
              }
              onStreamDone?.(event);
              setBackendStatus("后端：已返回结果 ✅");
              return;
            }

            if (event.type === "error") {
              onStreamError?.(event);
              setBackendStatus("后端：请求失败 ❌");
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        text: `调用失败：${getFriendlyAudioErrorMessage(event.message)}`,
                        localOnly: true,
                      }
                    : m
                )
              );
            }
          }
        );
        if (!isCurrent()) return;

        if (streamSucceeded) {
          if (llmTtsEnabled && assistantText.trim()) {
            const applyTts = async () => {
              const audioUrl = await requestFullTts(assistantText, resolvedSessionId, {
                cacheKey: assistantMsgId,
                messageId: assistantMsgId,
                signal: mocaRun?.signal,
              });
              if (cancelled) return;
              if (mocaRun && !mocaRun.isCurrent()) return;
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
            };
            if (mocaRun) {
              await applyTts();
            } else {
              void applyTts();
            }
          }
          if (promptMode === "companion" && isCurrent()) {
            await refreshSessions();
            if (!isCurrent()) return;
          }
        }
      } catch (error: unknown) {
        if (!isCurrent() || mocaRun?.signal.aborted) return;

        onStreamError?.();
        setBackendStatus("后端：请求失败 ❌");
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  text: `调用失败：${getFriendlyAudioErrorMessage(
                    getErrorMessage(error, "未知错误")
                  )}`,
                  localOnly: true,
                }
              : m
          )
        );
      } finally {
        if (isCurrent()) {
          setIsUploading(false);
          setPendingSince(null);
          setThinkingSeconds(0);
          setLastLatencySeconds((performance.now() - startedAt) / 1000);
        }
        mocaRun?.finish();
      }
    })();
    if (mocaRunScope) {
      mocaRunScope.track(runTask);
    }

    return () => {
      cancelled = true;
      if (mocaRunScope) {
        void mocaRunScope.discard();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioBlob, canUseAudioChat]);
}


