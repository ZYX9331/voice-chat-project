import { useEffect, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { ChatMsg } from "@features/chat/types/chat";
import { requestProactive } from "@features/companion/api/companionApi";

const IDLE_THRESHOLD_SEC = 90;
const IDLE_CHECK_INTERVAL_MS = 10000;
const LOCAL_COOLDOWN_SEC = 120;

type UseProactiveChatParams = {
  enabled: boolean;
  currentSessionId: string;
  currentSessionPromptMode: string;
  initiativeEnabled: boolean;
  initiativeMuted?: boolean | null;
  unansweredCount?: number | null;
  isHydratingSession: boolean;
  messages: ChatMsg[];
  setMessages: Dispatch<SetStateAction<ChatMsg[]>>;
  setCurrentSessionUnansweredCount?: Dispatch<SetStateAction<number | null>>;
  refreshSessions: () => Promise<void>;
};

export function useProactiveChat({
  enabled,
  currentSessionId,
  currentSessionPromptMode,
  initiativeEnabled,
  initiativeMuted,
  unansweredCount,
  isHydratingSession,
  messages,
  setMessages,
  setCurrentSessionUnansweredCount,
  refreshSessions,
}: UseProactiveChatParams) {
  const MAX_UNANSWERED_INITIATIVE = 2;
  const lastActivityRef = useRef<number>(0);
  const lastProactiveAtRef = useRef<number>(0);
  const prevHydratingRef = useRef<boolean>(isHydratingSession);
  const reopenTriggeredForRef = useRef<string>("");
  const reopenPendingForRef = useRef<string>("");
  const latestStateRef = useRef({
    enabled,
    currentSessionId,
    currentSessionPromptMode,
    initiativeEnabled,
    initiativeMuted,
    unansweredCount,
    isHydratingSession,
    messagesLen: messages.length,
  });
  const setMessagesRef = useRef(setMessages);
  const refreshSessionsRef = useRef(refreshSessions);
  const setCurrentSessionUnansweredCountRef = useRef(setCurrentSessionUnansweredCount);

  useEffect(() => {
    latestStateRef.current = {
      enabled,
      currentSessionId,
      currentSessionPromptMode,
      initiativeEnabled,
      initiativeMuted,
      unansweredCount,
      isHydratingSession,
      messagesLen: messages.length,
    };
    setMessagesRef.current = setMessages;
    refreshSessionsRef.current = refreshSessions;
    setCurrentSessionUnansweredCountRef.current = setCurrentSessionUnansweredCount;
  }, [
    enabled,
    currentSessionId,
    currentSessionPromptMode,
    initiativeEnabled,
    initiativeMuted,
    unansweredCount,
    isHydratingSession,
    messages.length,
    setMessages,
    refreshSessions,
    setCurrentSessionUnansweredCount,
  ]);

  const isEligibleForProactive = (state: typeof latestStateRef.current) => {
    if (!state.enabled) return false;
    if (!state.currentSessionId) return false;
    if (state.currentSessionPromptMode !== "companion") return false;
    if (!state.initiativeEnabled) return false;
    if (state.initiativeMuted === true) return false;
    if ((state.unansweredCount ?? 0) >= MAX_UNANSWERED_INITIATIVE) return false;
    return true;
  };

  useEffect(() => {
    if (lastActivityRef.current === 0) {
      lastActivityRef.current = Date.now();
    }
    const mark = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ["mousemove", "keydown", "click", "touchstart", "scroll"];
    events.forEach((evt) => window.addEventListener(evt, mark, { passive: true }));
    return () => {
      events.forEach((evt) => window.removeEventListener(evt, mark));
    };
  }, []);

  useEffect(() => {
    lastActivityRef.current = Date.now();
    reopenTriggeredForRef.current = "";
    reopenPendingForRef.current = "";
  }, [currentSessionId]);

  useEffect(() => {
    const wasHydrating = prevHydratingRef.current;
    prevHydratingRef.current = isHydratingSession;
    if (!enabled || !currentSessionId) {
      reopenPendingForRef.current = "";
      return;
    }
    if (currentSessionPromptMode !== "companion") {
      reopenPendingForRef.current = "";
      return;
    }
    if (!initiativeEnabled) {
      reopenPendingForRef.current = "";
      return;
    }
    if (initiativeMuted === true) {
      reopenPendingForRef.current = "";
      return;
    }
    if ((unansweredCount ?? 0) >= MAX_UNANSWERED_INITIATIVE) {
      reopenPendingForRef.current = "";
      return;
    }
    if (isHydratingSession) {
      reopenPendingForRef.current = "";
      return;
    }
    if (wasHydrating && !isHydratingSession) {
      reopenPendingForRef.current = currentSessionId;
    }
  }, [
    enabled,
    currentSessionId,
    currentSessionPromptMode,
    initiativeEnabled,
    initiativeMuted,
    unansweredCount,
    isHydratingSession,
  ]);

  useEffect(() => {
    if (!enabled || !currentSessionId) return;
    if (currentSessionPromptMode !== "companion") return;
    if (!initiativeEnabled) return;
    if (initiativeMuted === true) return;
    if ((unansweredCount ?? 0) >= MAX_UNANSWERED_INITIATIVE) return;
    if (isHydratingSession) return;
    if (messages.length === 0) return;
    if (reopenPendingForRef.current !== currentSessionId) return;
    if (reopenTriggeredForRef.current === currentSessionId) return;
    reopenTriggeredForRef.current = currentSessionId;
    reopenPendingForRef.current = "";

    void (async () => {
      try {
        const resp = await requestProactive(currentSessionId, "reopen_session");
        if (!resp.shouldInitiate) return;
        setMessagesRef.current((prev) => [
          ...prev,
          {
            id: resp.message.id,
            role: "assistant",
            text: resp.message.text,
            createdAt: resp.message.createdAt,
            initiative: true,
            topicType: resp.message.topicType,
            triggerReason: resp.message.triggerReason,
          },
        ]);
        setCurrentSessionUnansweredCountRef.current?.((prev) =>
          typeof prev === "number" ? prev + 1 : 1
        );
        lastProactiveAtRef.current = Date.now();
        lastActivityRef.current = Date.now();
        await refreshSessionsRef.current();
      } catch {
        // ignore proactive errors
      }
    })();
  }, [
    enabled,
    currentSessionId,
    currentSessionPromptMode,
    initiativeEnabled,
    initiativeMuted,
    unansweredCount,
    isHydratingSession,
    messages.length,
  ]);

  useEffect(() => {
    if (!enabled || !currentSessionId) return;
    const timer = window.setInterval(() => {
      const state = latestStateRef.current;
      if (!isEligibleForProactive(state)) return;
      if (state.isHydratingSession) return;
      const now = Date.now();
      const idleSec = Math.floor((now - lastActivityRef.current) / 1000);
      if (idleSec < IDLE_THRESHOLD_SEC) return;
      if ((now - lastProactiveAtRef.current) / 1000 < LOCAL_COOLDOWN_SEC) return;

      void (async () => {
        try {
          const resp = await requestProactive(
            state.currentSessionId,
            "idle_timeout",
            idleSec
          );
          if (!resp.shouldInitiate) return;
          setMessagesRef.current((prev) => [
            ...prev,
            {
              id: resp.message.id,
              role: "assistant",
              text: resp.message.text,
              createdAt: resp.message.createdAt,
              initiative: true,
              topicType: resp.message.topicType,
              triggerReason: resp.message.triggerReason,
            },
          ]);
          setCurrentSessionUnansweredCountRef.current?.((prev) =>
            typeof prev === "number" ? prev + 1 : 1
          );
          lastProactiveAtRef.current = Date.now();
          lastActivityRef.current = Date.now();
          await refreshSessionsRef.current();
        } catch {
          // ignore proactive errors
        }
      })();
    }, IDLE_CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [enabled, currentSessionId]);
}


