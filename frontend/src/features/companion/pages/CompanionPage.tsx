import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useRecorder } from "@features/chat/hooks/useRecorder";
import { useTtsPlayback } from "@features/chat/hooks/useTtsPlayback";
import { useSessionState } from "@features/chat/hooks/useSessionState";
import { useTextChat } from "@features/chat/hooks/useTextChat";
import { useAudioChat } from "@features/chat/hooks/useAudioChat";
import {
  exportCompanionSessionPackage,
  importCompanionSessionPackage,
  setUnauthorizedHandler,
  updateSessionSettings,
} from "@features/chat/api/chatApi";
import { setAdminUnauthorizedHandler } from "@features/admin/api/adminApi";
import { setCompanionUnauthorizedHandler } from "@features/companion/api/companionApi";
import {
  exportResearchMaterialsZip,
  setResearchUnauthorizedHandler,
} from "@features/research/api/researchApi";
import {
  cleanupAudioUrls,
  formatTimeLabel,
} from "@features/chat/utils/chatUtils";
import { isDesktopViewportLocked } from "@shared/desktopViewport";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import { getErrorMessage } from "@shared/errorUtils";
import { DEFAULT_SCREENING_PROMPT, DEFAULT_COMPANION_PROMPT, PROMPT_SCREENING_KEY, PROMPT_COMPANION_KEY } from "@shared/prompts";
import { COMPANION_LLM_TTS_ENABLED_KEY } from "@shared/storageKeys";
import Sidebar from "@features/chat/components/Sidebar";
import Topbar from "@features/chat/components/Topbar";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import Composer from "@features/chat/components/Composer";
import PromptEditor from "@features/chat/components/PromptEditor";
import AdminSessionsDrawer from "@features/admin/components/AdminSessionsDrawer";
import { useProactiveChat } from "@features/companion/hooks/useProactiveChat";
import {
  deriveCompanionStatus,
  getInitiativeStatusLabel,
  shouldShowRestoreInitiative,
} from "@features/companion/utils/companionState";
import type { AuthUser } from "@features/auth/api/authApi";
import RecordingPopover from "@shared/audio/RecordingPopover";
import { useBackendCapabilities } from "@shared/runtime/backendCapabilitiesContext";

type CompanionPageProps = {
  currentUser: AuthUser | null;
  onLogout?: () => void;
};

const HISTORY_AUTO_COLLAPSE_WIDTH = 1024;

function normalizePromptMode(
  value: string | null | undefined,
  fallback: "screening" | "companion"
): "screening" | "companion" {
  return value === "screening" || value === "companion" ? value : fallback;
}

function getCompanionStartGreeting() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 11) return "\u65e9\u4e0a\u597d";
  if (hour >= 11 && hour < 14) return "\u4e2d\u5348\u597d";
  if (hour >= 14 && hour < 18) return "\u4e0b\u5348\u597d";
  if (hour >= 18 && hour < 23) return "\u665a\u4e0a\u597d";
  return "\u591c\u6df1\u4e86\uff0c\u6162\u6162\u804a";
}

export default function CompanionPage({ currentUser, onLogout }: CompanionPageProps) {
  const navigate = useNavigate();
  const { coarsePointer, isFullscreen, isFullscreenSupported, toggleFullscreen } =
    useCompatibility();
  const capabilities = useBackendCapabilities();
  const canUseTextChat = !capabilities.isLoading && capabilities.hasChatModel;
  const canUseAudioChat = canUseTextChat && capabilities.hasSaucEnv;
  const canUseTts = capabilities.hasTtsEnv;
  const [, setBackendStatus] = useState<string>("Backend: idle");
  const [isUploading, setIsUploading] = useState(false);
  const [isHydratingSession, setIsHydratingSession] = useState(false);
  const [, setPendingSince] = useState<number | null>(null);
  const [, setThinkingSeconds] = useState(0);
  const [, setLastLatencySeconds] = useState<number | null>(null);
  const defaultPromptMode: "screening" | "companion" = "companion";
  const [promptEditorOpen, setPromptEditorOpen] = useState(false);
  const [adminDrawerOpen, setAdminDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isExportingResearchMaterials, setIsExportingResearchMaterials] =
    useState(false);
  const [sessionPackageBusy, setSessionPackageBusy] = useState(false);
  const [initiativeEnabled, setInitiativeEnabled] = useState(true);
  const [llmTtsEnabled, setLlmTtsEnabled] = useState(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem(COMPANION_LLM_TTS_ENABLED_KEY) !== "false";
  });
  const [historyCollapsed, setHistoryCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    if (isDesktopViewportLocked()) return false;
    return window.innerWidth <= HISTORY_AUTO_COLLAPSE_WIDTH;
  });
  const [historySearchFocusToken, setHistorySearchFocusToken] = useState(0);
  const [screeningPrompt, setScreeningPrompt] = useState(() => {
    return localStorage.getItem(PROMPT_SCREENING_KEY) || DEFAULT_SCREENING_PROMPT;
  });
  const [companionPrompt, setCompanionPrompt] = useState(() => {
    return localStorage.getItem(PROMPT_COMPANION_KEY) || DEFAULT_COMPANION_PROMPT;
  });

  const {
    autoPlayAudioUrl,
    setAutoPlayAudioUrl,
    ttsAudioDoneRef,
    resetTtsPlayback,
    playNextTtsSegment,
    enqueueTtsSegment,
    beginIncomingTtsStream,
    endIncomingTtsStream,
  } = useTtsPlayback();

  const chatScrollRef = useRef<HTMLElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textInputSetterRef = useRef<(value: string) => void>(() => {});
  const resetTtsPlaybackRef = useRef(resetTtsPlayback);
  const bootstrapRef = useRef<() => void>(() => {});
  const importPackageInputRef = useRef<HTMLInputElement | null>(null);

  const { status, audioBlob, inputLevel, start, stop, reset } = useRecorder();

  const {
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
    setMessages,
    setHistoryQuery,
    refreshSessions,
    openSession,
    bootstrap,
    handleNewChat,
    handleDeleteSession,
    resetSessionState,
  } = useSessionState({
    isUploading,
    resetTtsPlayback,
    cleanupAudioUrls,
    setBackendStatus,
    setTextInput: (value: string) => textInputSetterRef.current(value),
    setPendingSince,
    setThinkingSeconds,
    setLastLatencySeconds,
    resetRecorder: reset,
    setIsHydratingSession,
  });

  const { textInput, setTextInput, handleSendText, handleTextKeyDown } = useTextChat({
    currentSessionId,
    setCurrentSessionId,
    setCurrentSessionTitle,
    setMessages,
    refreshSessions,
    resetTtsPlayback,
    enqueueTtsSegment,
    playNextTtsSegment,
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
    canUseChat: canUseTextChat,
    llmTtsEnabled: llmTtsEnabled && canUseTts,
    promptMode: normalizePromptMode(currentSessionPromptMode, defaultPromptMode),
    systemPromptOverride:
      normalizePromptMode(currentSessionPromptMode, defaultPromptMode) === "companion"
        ? DEFAULT_COMPANION_PROMPT
        : screeningPrompt,
    setCurrentSessionPromptMode,
    setCurrentSessionUnansweredCount,
  });

  textInputSetterRef.current = setTextInput;

  useAudioChat({
    audioBlob,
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
    llmTtsEnabled: llmTtsEnabled && canUseTts,
    promptMode: normalizePromptMode(currentSessionPromptMode, defaultPromptMode),
    systemPromptOverride:
      normalizePromptMode(currentSessionPromptMode, defaultPromptMode) === "companion"
        ? DEFAULT_COMPANION_PROMPT
        : screeningPrompt,
    setCurrentSessionPromptMode,
    setCurrentSessionUnansweredCount,
  });

  const handleLogout = useCallback(() => {
    onLogout?.();
    cleanupAudioUrls(messages);
    resetSessionState();
    resetTtsPlayback();
    reset();
    setTextInput("");
    setAutoPlayAudioUrl("");
    setBackendStatus("Backend: signed out");
    setIsUploading(false);
    setIsHydratingSession(false);
    setPendingSince(null);
    setThinkingSeconds(0);
    setLastLatencySeconds(null);
  }, [
    onLogout,
    messages,
    resetSessionState,
    resetTtsPlayback,
    reset,
    setTextInput,
    setAutoPlayAudioUrl,
    setBackendStatus,
    setIsUploading,
    setIsHydratingSession,
    setPendingSince,
    setThinkingSeconds,
    setLastLatencySeconds,
  ]);

  const effectivePromptMode = normalizePromptMode(
    currentSessionPromptMode,
    defaultPromptMode
  );
  const companionStatus = deriveCompanionStatus({
    isCompanion: effectivePromptMode === "companion",
    initiativeEnabled,
    initiativeMuted: currentSessionInitiativeMuted,
    unansweredCount: currentSessionUnansweredCount,
    lastInitiativeAt: currentSessionLastInitiativeAt,
  });
  const showInitiativeControls = effectivePromptMode === "companion";
  const showInitiativeStatus = showInitiativeControls && Boolean(currentSessionId);
  const initiativeStatusLabel = showInitiativeStatus
    ? getInitiativeStatusLabel(companionStatus)
    : "";
  const showRestoreInitiative =
    showInitiativeStatus && shouldShowRestoreInitiative(companionStatus);
  const handlePromptModeChange = useCallback(
    (nextMode: "screening" | "companion") => {
      if (nextMode === "companion") return;
      navigate("/ad-test");
    },
    [navigate]
  );
  const handlePromptSave = useCallback(
    (next: { screeningPrompt: string; companionPrompt: string }) => {
      const nextScreening = next.screeningPrompt || DEFAULT_SCREENING_PROMPT;
      setScreeningPrompt(nextScreening);
      setCompanionPrompt(DEFAULT_COMPANION_PROMPT);
      localStorage.setItem(PROMPT_SCREENING_KEY, nextScreening);
      localStorage.setItem(PROMPT_COMPANION_KEY, DEFAULT_COMPANION_PROMPT);
    },
    []
  );
  const handlePromptReset = useCallback(() => {
    setScreeningPrompt(DEFAULT_SCREENING_PROMPT);
    setCompanionPrompt(DEFAULT_COMPANION_PROMPT);
    localStorage.setItem(PROMPT_SCREENING_KEY, DEFAULT_SCREENING_PROMPT);
    localStorage.setItem(PROMPT_COMPANION_KEY, DEFAULT_COMPANION_PROMPT);
  }, []);

  const toggleInitiative = useCallback(async () => {
    const next = !initiativeEnabled;
    setInitiativeEnabled(next);
    if (currentSessionId) {
      try {
        await updateSessionSettings(currentSessionId, {
          initiativeEnabled: next,
          initiativeMuted: !next ? true : false,
          unansweredInitiativeCount: next ? 0 : undefined,
        });
        setCurrentSessionInitiativeEnabled(next);
        setCurrentSessionInitiativeMuted(!next ? true : false);
        if (next) setCurrentSessionUnansweredCount(0);
      } catch {
        // ignore
      }
    } else {
      setCurrentSessionInitiativeMuted(!next ? true : false);
      if (next) setCurrentSessionUnansweredCount(0);
    }
  }, [
    initiativeEnabled,
    currentSessionId,
    setCurrentSessionInitiativeEnabled,
    setCurrentSessionInitiativeMuted,
    setCurrentSessionUnansweredCount,
  ]);

  const toggleLlmTts = useCallback(() => {
    setLlmTtsEnabled((current) => {
      const next = !current;
      localStorage.setItem(COMPANION_LLM_TTS_ENABLED_KEY, String(next));
      if (!next) {
        resetTtsPlayback();
        setAutoPlayAudioUrl("");
      }
      return next;
    });
  }, [resetTtsPlayback, setAutoPlayAudioUrl]);

  const handleOpenHistory = useCallback(() => {
    setHistoryCollapsed(false);
    setHistorySearchFocusToken((value) => value + 1);
  }, []);

  const handleExportResearchMaterials = useCallback(async () => {
    if (isExportingResearchMaterials) return;
    setIsExportingResearchMaterials(true);
    setBackendStatus("Backend: exporting research bundle");
    try {
      const { blob, filename } = await exportResearchMaterialsZip();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename || "research_materials_export.zip";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setBackendStatus("Backend: research bundle exported");
    } catch (error: unknown) {
      setBackendStatus(
        `Backend: research bundle export failed - ${getErrorMessage(error, "Unknown error")}`
      );
      window.alert(getErrorMessage(error, "Failed to export research bundle."));
    } finally {
      setIsExportingResearchMaterials(false);
    }
  }, [isExportingResearchMaterials, setBackendStatus]);

  const handleExportSessionPackage = useCallback(async () => {
    if (!currentSessionId || sessionPackageBusy) return;
    setSessionPackageBusy(true);
    setBackendStatus("Backend: exporting companion session package");
    try {
      const { blob, filename } = await exportCompanionSessionPackage(currentSessionId);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setBackendStatus("Backend: companion session package exported");
    } catch (error: unknown) {
      setBackendStatus(
        `Backend: companion session package export failed - ${getErrorMessage(error, "Unknown error")}`
      );
      window.alert(getErrorMessage(error, "Failed to export companion session package."));
    } finally {
      setSessionPackageBusy(false);
    }
  }, [currentSessionId, sessionPackageBusy, setBackendStatus]);

  const handleImportPackageClick = useCallback(() => {
    if (sessionPackageBusy) return;
    importPackageInputRef.current?.click();
  }, [sessionPackageBusy]);

  const handleImportSessionPackage = useCallback(
    async (file: File | undefined) => {
      if (!file || sessionPackageBusy) return;
      setSessionPackageBusy(true);
      setBackendStatus("Backend: importing companion session package");
      try {
        const result = await importCompanionSessionPackage(file);
        await refreshSessions();
        if (result.sessionId) {
          await openSession(result.sessionId);
        }
        setBackendStatus("Backend: companion session package imported");
      } catch (error: unknown) {
        setBackendStatus(
          `Backend: companion session package import failed - ${getErrorMessage(error, "Unknown error")}`
        );
        window.alert(getErrorMessage(error, "Failed to import companion session package."));
      } finally {
        setSessionPackageBusy(false);
        if (importPackageInputRef.current) {
          importPackageInputRef.current.value = "";
        }
      }
    },
    [openSession, refreshSessions, sessionPackageBusy, setBackendStatus]
  );

  const restoreInitiative = useCallback(async () => {
    setInitiativeEnabled(true);
    setCurrentSessionInitiativeEnabled(true);
    setCurrentSessionInitiativeMuted(false);
    setCurrentSessionUnansweredCount(0);
    if (currentSessionId) {
      try {
        await updateSessionSettings(currentSessionId, {
          initiativeEnabled: true,
          initiativeMuted: false,
          unansweredInitiativeCount: 0,
        });
      } catch {
        // ignore
      }
    }
  }, [
    currentSessionId,
    setCurrentSessionInitiativeEnabled,
    setCurrentSessionInitiativeMuted,
    setCurrentSessionUnansweredCount,
  ]);

  useEffect(() => {
    if (typeof currentSessionInitiativeEnabled === "boolean") {
      setInitiativeEnabled(currentSessionInitiativeEnabled);
    }
  }, [currentSessionInitiativeEnabled]);

  useEffect(() => {
    if (!currentSessionId) return;
    if (currentSessionPromptMode !== "companion") return;
    if (currentSessionInitiativeMuted == null) {
      setCurrentSessionInitiativeMuted(false);
    }
    if (currentSessionUnansweredCount == null) {
      setCurrentSessionUnansweredCount(0);
    }
  }, [
    currentSessionId,
    currentSessionPromptMode,
    currentSessionInitiativeMuted,
    currentSessionUnansweredCount,
    setCurrentSessionInitiativeMuted,
    setCurrentSessionUnansweredCount,
  ]);

  useEffect(() => {
    if (!currentSessionId) return;
    if (currentSessionPromptMode !== "companion") return;
    if (typeof currentSessionInitiativeEnabled === "boolean") return;
    void updateSessionSettings(currentSessionId, {
      initiativeEnabled,
    }).catch(() => {});
  }, [
    currentSessionId,
    currentSessionPromptMode,
    currentSessionInitiativeEnabled,
    initiativeEnabled,
  ]);

  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container) return;

    const frameId = window.requestAnimationFrame(() => {
      const behavior: ScrollBehavior = isHydratingSession ? "auto" : "smooth";
      try {
        container.scrollTo({ top: container.scrollHeight, behavior });
      } catch {
        container.scrollTop = container.scrollHeight;
      }
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [messages, isUploading, isHydratingSession]);

  useEffect(() => {
    resetTtsPlaybackRef.current = resetTtsPlayback;
  }, [resetTtsPlayback]);

  useEffect(() => {
    bootstrapRef.current = bootstrap;
  }, [bootstrap]);

  useEffect(() => {
    return () => {
      resetTtsPlaybackRef.current();
    };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleLogout);
    return () => setUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    setAdminUnauthorizedHandler(handleLogout);
    return () => setAdminUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    setCompanionUnauthorizedHandler(handleLogout);
    return () => setCompanionUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    setResearchUnauthorizedHandler(handleLogout);
    return () => setResearchUnauthorizedHandler(null);
  }, [handleLogout]);

  useEffect(() => {
    if (!currentUser) return;
    bootstrapRef.current();
  }, [currentUser]);

  useEffect(() => {
    if (companionPrompt !== DEFAULT_COMPANION_PROMPT) {
      setCompanionPrompt(DEFAULT_COMPANION_PROMPT);
    }
    localStorage.setItem(PROMPT_COMPANION_KEY, DEFAULT_COMPANION_PROMPT);
  }, [companionPrompt]);

  useEffect(() => {
    function handleResize() {
      if (isDesktopViewportLocked()) return;
      if (window.innerWidth <= HISTORY_AUTO_COLLAPSE_WIDTH) {
        setHistoryCollapsed(true);
      }
    }

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useProactiveChat({
    enabled: Boolean(currentUser) && currentSessionPromptMode === "companion",
    currentSessionId,
    currentSessionPromptMode,
    initiativeEnabled,
    initiativeMuted: currentSessionInitiativeMuted,
    unansweredCount: currentSessionUnansweredCount,
    isHydratingSession,
    messages,
    setMessages,
    setCurrentSessionUnansweredCount,
    refreshSessions,
  });

  async function handleRecordClick() {
    if (isUploading || isHydratingSession || !canUseAudioChat) return;

    if (status === "recording") {
      stop();
      return;
    }

    if (status === "stopped") reset();
    await start();
  }

  const canSendText =
    canUseTextChat && !isUploading && !isHydratingSession && textInput.trim().length > 0;
  const showRecordingPopover =
    status === "requesting_permission" || status === "recording";
  const companionStartGreeting = useMemo(() => getCompanionStartGreeting(), []);

  return (
    <div
      className={`app-shell companion-shell desktop-ui ${
        historyCollapsed ? "companion-history-collapsed" : ""
      }`}
    >
      <input
        ref={importPackageInputRef}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        className="hidden-file-input"
        onChange={(event) => {
          void handleImportSessionPackage(event.target.files?.[0]);
        }}
      />

      <Sidebar
        sessions={filteredSessions}
        totalSessions={sessions.length}
        sessionsLoading={sessionsLoading}
        historyQuery={historyQuery}
        currentSessionId={currentSessionId}
        isUploading={isUploading}
        collapsed={historyCollapsed}
        historyFocusToken={historySearchFocusToken}
        voiceActive={status === "recording"}
        voiceDisabled={
          isUploading || isHydratingSession || status === "requesting_permission"
        }
        initiativeEnabled={initiativeEnabled}
        initiativeDisabled={!showInitiativeControls}
        settingsActive={settingsOpen}
        onToggleCollapse={() => setHistoryCollapsed((value) => !value)}
        onOpenSettings={() => setSettingsOpen(true)}
        onNewChat={handleNewChat}
        onOpenHistory={handleOpenHistory}
        onHistoryQueryChange={setHistoryQuery}
        onVoiceAction={() => {
          void handleRecordClick();
        }}
        onToggleInitiative={() => {
          void toggleInitiative();
        }}
        onOpenSession={openSession}
        onDeleteSession={handleDeleteSession}
        formatTimeLabel={formatTimeLabel}
      />

      <main className="main-panel companion-main">
        <Topbar
          currentSessionTitle={currentSessionTitle}
          currentSessionId={currentSessionId}
          onLogout={handleLogout}
          promptMode="companion"
          onPromptModeChange={handlePromptModeChange}
          promptModeLocked={false}
          onOpenPromptEditor={() => setPromptEditorOpen(true)}
          onOpenAdminDrawer={
            currentUser?.role === "admin" ? () => setAdminDrawerOpen(true) : undefined
          }
          onOpenAdScreeningAdmin={
            currentUser?.role === "admin"
              ? () => navigate("/screening-admin")
              : undefined
          }
          initiativeEnabled={initiativeEnabled}
          onToggleInitiative={toggleInitiative}
          showInitiativeToggle={showInitiativeControls}
          initiativeStatusLabel={initiativeStatusLabel}
          showInitiativeStatus={showInitiativeStatus}
          showRestoreInitiative={showRestoreInitiative}
          onRestoreInitiative={restoreInitiative}
          onExportResearchMaterials={
            currentUser?.role === "admin" ? handleExportResearchMaterials : undefined
          }
          exportResearchMaterialsLoading={isExportingResearchMaterials}
          onExportSessionPackage={currentSessionId ? handleExportSessionPackage : undefined}
          onImportSessionPackage={handleImportPackageClick}
          sessionPackageBusy={sessionPackageBusy}
          llmTtsEnabled={llmTtsEnabled && canUseTts}
          onToggleLlmTts={toggleLlmTts}
          showFullscreenToggle={coarsePointer && isFullscreenSupported}
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => {
            void toggleFullscreen();
          }}
          settingsOpen={settingsOpen}
          onSettingsOpenChange={setSettingsOpen}
        />

        <ChatMessageList
          messages={messages}
          currentSessionId={currentSessionId}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onMessageAudioUrl={(messageId, audioUrl) => {
            setMessages((prev) =>
              prev.map((message) =>
                message.id === messageId ? { ...message, audioUrl } : message
              )
            );
          }}
          onAutoPlayHandled={() => setAutoPlayAudioUrl("")}
          endRef={endRef}
          scrollContainerRef={chatScrollRef}
          emptyState={{
            variant: "companion",
            title: companionStartGreeting,
            description:
              "\u60f3\u804a\u70b9\u4ec0\u4e48\uff1f\u53ef\u4ee5\u76f4\u63a5\u8f93\u5165\uff0c\u4e5f\u53ef\u4ee5\u6309\u4f4f\u8bed\u97f3\u5f00\u59cb\u3002",
            hints: [],
          }}
        />

        <footer className="composer-wrap">
          {showRecordingPopover ? (
            <div className="companion-recording-popover" aria-live="polite">
              <RecordingPopover inputLevel={inputLevel} message="再次点击，结束录音" />
            </div>
          ) : null}

          <Composer
            status={status}
            isUploading={isUploading}
            isHydratingSession={isHydratingSession}
            levelPct={Math.round(inputLevel * 100)}
            textInput={textInput}
            onTextChange={setTextInput}
            onTextKeyDown={handleTextKeyDown}
            onSendText={handleSendText}
            canSendText={canSendText}
            onRecordClick={handleRecordClick}
            onNewChat={handleNewChat}
            voiceEnabled={canUseAudioChat}
          />
        </footer>
      </main>
      {promptEditorOpen ? (
        <PromptEditor
          screeningPrompt={screeningPrompt}
          companionPrompt={companionPrompt}
          onSave={handlePromptSave}
          onReset={handlePromptReset}
          onClose={() => setPromptEditorOpen(false)}
        />
      ) : null}
      <AdminSessionsDrawer
        open={adminDrawerOpen}
        onClose={() => setAdminDrawerOpen(false)}
      />
    </div>
  );
}
