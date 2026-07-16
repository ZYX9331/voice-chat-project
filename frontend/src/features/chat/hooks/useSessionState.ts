import { useState } from "react";
import { getErrorMessage } from "@shared/errorUtils";
import type { MouseEvent } from "react";
import type { ChatMsg, SessionMeta } from "@features/chat/types/chat";
import {
  deleteSessionOnBackend,
  fetchSessionDetail,
  fetchSessions,
} from "@features/chat/api/chatApi";

type UseSessionStateParams = {
  isUploading: boolean;
  resetTtsPlayback: () => void;
  cleanupAudioUrls: (messages: ChatMsg[]) => void;
  setBackendStatus: (value: string) => void;
  setTextInput: (value: string) => void;
  setPendingSince: (value: number | null) => void;
  setThinkingSeconds: (value: number) => void;
  setLastLatencySeconds: (value: number | null) => void;
  resetRecorder: () => void;
  setIsHydratingSession: (value: boolean) => void;
};

const HISTORY_QUERY_MIN_LENGTH = 2;

function sessionMatchesHistoryQuery(session: SessionMeta, query: string) {
  const haystack = [
    session.title,
    session.lastPreview,
    session.updatedAt,
    session.createdAt,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return haystack.includes(query);
}

export function useSessionState({
  isUploading,
  resetTtsPlayback,
  cleanupAudioUrls,
  setBackendStatus,
  setTextInput,
  setPendingSince,
  setThinkingSeconds,
  setLastLatencySeconds,
  resetRecorder,
  setIsHydratingSession,
}: UseSessionStateParams) {
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [currentSessionId, setCurrentSessionId] = useState<string>("");
  const [currentSessionTitle, setCurrentSessionTitle] = useState<string>("新对话");
  const [currentSessionPromptMode, setCurrentSessionPromptMode] = useState<string>("");
  const [currentSessionInitiativeEnabled, setCurrentSessionInitiativeEnabled] =
    useState<boolean | null>(null);
  const [currentSessionInitiativeMuted, setCurrentSessionInitiativeMuted] =
    useState<boolean | null>(null);
  const [currentSessionUnansweredCount, setCurrentSessionUnansweredCount] =
    useState<number | null>(null);
  const [currentSessionLastInitiativeAt, setCurrentSessionLastInitiativeAt] =
    useState<string>("");
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [historyQuery, setHistoryQuery] = useState("");
  const normalizedHistoryQuery = historyQuery.trim().toLowerCase();
  const effectiveHistoryQuery =
    normalizedHistoryQuery.length >= HISTORY_QUERY_MIN_LENGTH
      ? normalizedHistoryQuery
      : "";
  const filteredSessions = effectiveHistoryQuery
    ? sessions.filter((session) =>
        sessionMatchesHistoryQuery(session, effectiveHistoryQuery)
      )
    : sessions;

  function resetCurrentSessionView() {
    setCurrentSessionId("");
    setCurrentSessionTitle("新对话");
    setCurrentSessionPromptMode("");
    setCurrentSessionInitiativeEnabled(null);
    setCurrentSessionInitiativeMuted(null);
    setCurrentSessionUnansweredCount(null);
    setCurrentSessionLastInitiativeAt("");
    setMessages([]);
  }

  async function refreshSessions() {
    const data = await fetchSessions();
    setSessions(data.items);

    if (!currentSessionId && data.items.length === 0) {
      resetCurrentSessionView();
    }
  }

  async function openSession(sessionId: string) {
    if (isUploading) return;
    if (!sessionId) return;

    resetTtsPlayback();
    setIsHydratingSession(true);
    try {
      const detail = await fetchSessionDetail(sessionId);
      cleanupAudioUrls(messages);
      setCurrentSessionId(detail.id);
      setCurrentSessionTitle(detail.title || "新对话");
      setCurrentSessionPromptMode(detail.promptMode || "");
      setCurrentSessionInitiativeEnabled(
        typeof detail.initiativeEnabled === "boolean"
          ? detail.initiativeEnabled
          : null
      );
      setCurrentSessionInitiativeMuted(
        typeof detail.initiativeMuted === "boolean" ? detail.initiativeMuted : null
      );
      setCurrentSessionUnansweredCount(
        typeof detail.unansweredInitiativeCount === "number"
          ? detail.unansweredInitiativeCount
          : null
      );
      setCurrentSessionLastInitiativeAt(detail.lastAssistantInitiativeAt || "");
      setMessages(detail.messages || []);
      setBackendStatus("后端：已加载历史会话");
      setTextInput("");
      setPendingSince(null);
      setThinkingSeconds(0);
      setLastLatencySeconds(null);
    } catch (error: unknown) {
      setBackendStatus(
        `后端：加载会话失败 ❌ ${getErrorMessage(error, "未知错误")}`
      );
    } finally {
      setIsHydratingSession(false);
    }
  }

  async function bootstrap() {
    setSessionsLoading(true);
    try {
      const data = await fetchSessions();
      setSessions(data.items);
      resetCurrentSessionView();
      setBackendStatus(
        data.items.length > 0 ? "后端：历史会话已加载，可开始新对话" : "后端：未请求"
      );
    } catch (error: unknown) {
      setBackendStatus(
        `后端：初始化失败 ❌ ${getErrorMessage(error, "未知错误")}`
      );
    } finally {
      setSessionsLoading(false);
    }
  }

  function resetSessionState() {
    setSessions([]);
    setSessionsLoading(false);
    resetCurrentSessionView();
  }

  function handleNewChat() {
    if (isUploading) return;

    resetTtsPlayback();
    cleanupAudioUrls(messages);
    resetCurrentSessionView();
    setBackendStatus("后端：未请求");
    setTextInput("");
    setPendingSince(null);
    setThinkingSeconds(0);
    setLastLatencySeconds(null);
    resetRecorder();
  }

  async function handleDeleteSession(
    e: MouseEvent<HTMLButtonElement>,
    sessionId: string
  ) {
    e.stopPropagation();
    if (isUploading) return;

    const ok = window.confirm("确定删除这个会话吗？");
    if (!ok) return;

    try {
      await deleteSessionOnBackend(sessionId);
      const updated = await fetchSessions();
      setSessions(updated.items);

      if (currentSessionId === sessionId) {
        cleanupAudioUrls(messages);
        resetTtsPlayback();

        if (updated.items.length > 0) {
          resetCurrentSessionView();
          setBackendStatus("后端：历史会话已加载，可开始新对话");
        } else {
          resetCurrentSessionView();
        }

        setTextInput("");
        setPendingSince(null);
        setThinkingSeconds(0);
        setLastLatencySeconds(null);
      }
    } catch (error: unknown) {
      setBackendStatus(
        `后端：删除会话失败 ❌ ${getErrorMessage(error, "未知错误")}`
      );
    }
  }

  return {
    sessions,
    filteredSessions,
    historyQuery,
    sessionsLoading,
    currentSessionId,
    currentSessionTitle,
    currentSessionPromptMode,
    currentSessionInitiativeEnabled,
    currentSessionInitiativeMuted,
    currentSessionUnansweredCount,
    currentSessionLastInitiativeAt,
    messages,
    setCurrentSessionId,
    setCurrentSessionTitle,
    setCurrentSessionPromptMode,
    setCurrentSessionInitiativeEnabled,
    setCurrentSessionInitiativeMuted,
    setCurrentSessionUnansweredCount,
    setCurrentSessionLastInitiativeAt,
    setMessages,
    setHistoryQuery,
    refreshSessions,
    openSession,
    bootstrap,
    handleNewChat,
    handleDeleteSession,
    resetSessionState,
  };
}


