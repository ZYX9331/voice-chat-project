import { Ellipsis, LogOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

type TopbarProps = {
  className?: string;
  currentSessionTitle: string;
  currentSessionId: string;
  currentUsername?: string;
  onLogout?: () => void;
  promptMode?: "screening" | "companion";
  onPromptModeChange?: (mode: "screening" | "companion") => void;
  onOpenPromptEditor?: () => void;
  onOpenAdminDrawer?: () => void;
  promptModeLocked?: boolean;
  initiativeEnabled?: boolean;
  onToggleInitiative?: () => void;
  showInitiativeToggle?: boolean;
  initiativeStatusLabel?: string;
  showInitiativeStatus?: boolean;
  showRestoreInitiative?: boolean;
  onRestoreInitiative?: () => void;
  onExportResearchMaterials?: () => void;
  exportResearchMaterialsLoading?: boolean;
  onExportSessionPackage?: () => void;
  onImportSessionPackage?: () => void;
  sessionPackageBusy?: boolean;
  llmTtsEnabled?: boolean;
  onToggleLlmTts?: () => void;
  onOpenAdScreeningAdmin?: () => void;
  onToggleFullscreen?: () => void;
  showFullscreenToggle?: boolean;
  isFullscreen?: boolean;
  settingsOpen?: boolean;
  onSettingsOpenChange?: (open: boolean) => void;
};

export default function Topbar({
  className = "",
  currentSessionTitle,
  currentSessionId,
  currentUsername,
  onLogout,
  promptMode,
  onPromptModeChange,
  onOpenPromptEditor,
  onOpenAdminDrawer,
  promptModeLocked,
  initiativeEnabled,
  onToggleInitiative,
  showInitiativeToggle,
  initiativeStatusLabel,
  showInitiativeStatus,
  showRestoreInitiative,
  onRestoreInitiative,
  onExportResearchMaterials,
  exportResearchMaterialsLoading,
  onExportSessionPackage,
  onImportSessionPackage,
  sessionPackageBusy,
  llmTtsEnabled,
  onToggleLlmTts,
  onOpenAdScreeningAdmin,
  onToggleFullscreen,
  showFullscreenToggle,
  isFullscreen,
  settingsOpen: settingsOpenProp,
  onSettingsOpenChange,
}: TopbarProps) {
  void currentSessionId;
  const [internalSettingsOpen, setInternalSettingsOpen] = useState(false);
  const isSettingsControlled =
    typeof settingsOpenProp === "boolean" && onSettingsOpenChange !== undefined;
  const settingsOpen = isSettingsControlled
    ? settingsOpenProp
    : internalSettingsOpen;
  const setSettingsOpen = useCallback(
    (next: boolean) => {
      if (isSettingsControlled) {
        onSettingsOpenChange?.(next);
      } else {
        setInternalSettingsOpen(next);
      }
    },
    [isSettingsControlled, onSettingsOpenChange]
  );
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const canSwitchMode = Boolean(promptMode && onPromptModeChange);
  const hasSettingsActions = Boolean(
    onOpenPromptEditor ||
      onOpenAdminDrawer ||
      onOpenAdScreeningAdmin ||
      showInitiativeToggle ||
      showRestoreInitiative ||
      onExportResearchMaterials ||
      onExportSessionPackage ||
      onImportSessionPackage ||
      onToggleLlmTts ||
      showFullscreenToggle ||
      onLogout
  );

  useEffect(() => {
    if (!settingsOpen) {
      return;
    }

    function handlePointerDown(event: PointerEvent) {
      if (!settingsRef.current?.contains(event.target as Node)) {
        setSettingsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSettingsOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [settingsOpen, setSettingsOpen]);

  function closeSettings() {
    setSettingsOpen(false);
  }

  return (
    <header className={`topbar ${className}`.trim()}>
      <div className="topbar-session">
        <div className="topbar-title">{currentSessionTitle || "新对话"}</div>
      </div>

      <div className="topbar-right">
        {canSwitchMode ? (
          <div className="mode-toggle">
            <button
              className={`mode-btn ${promptMode === "screening" ? "active" : ""}`}
              onClick={() => onPromptModeChange?.("screening")}
              disabled={promptModeLocked}
            >
              筛查模式
            </button>
            <button
              className={`mode-btn ${promptMode === "companion" ? "active" : ""}`}
              onClick={() => onPromptModeChange?.("companion")}
              disabled={promptModeLocked}
            >
              陪伴模式
            </button>
          </div>
        ) : null}

        {showInitiativeStatus && initiativeStatusLabel ? (
          <button
            type="button"
            className="initiative-status initiative-status-button"
            onClick={onToggleInitiative}
            disabled={!onToggleInitiative}
            title="点击切换主动陪聊开关"
          >
            {initiativeStatusLabel}
          </button>
        ) : null}

        {currentUsername ? (
          <span className="user-chip">用户：{currentUsername}</span>
        ) : null}

        {hasSettingsActions ? (
          <div
            className={`settings-menu ${settingsOpen ? "open" : ""}`}
            ref={settingsRef}
          >
            <button
              className="prompt-btn settings-trigger"
              type="button"
              aria-label="更多"
              aria-haspopup="menu"
              aria-expanded={settingsOpen}
              title="更多"
              onClick={() => setSettingsOpen(!settingsOpen)}
            >
              <Ellipsis size={17} strokeWidth={2.2} aria-hidden="true" />
            </button>
            <div className="settings-popover" role="menu" aria-label="更多菜单">
              {onOpenPromptEditor ? (
                <button
                  type="button"
                  onClick={() => {
                    onOpenPromptEditor();
                    closeSettings();
                  }}
                  role="menuitem"
                >
                  提示词设置
                </button>
              ) : null}
              {showInitiativeToggle ? (
                <button
                  type="button"
                  onClick={() => {
                    onToggleInitiative?.();
                    closeSettings();
                  }}
                  role="menuitem"
                >
                  主动陪聊：{initiativeEnabled ? "已开启" : "已关闭"}
                </button>
              ) : null}
              {showRestoreInitiative ? (
                <button
                  type="button"
                  onClick={() => {
                    onRestoreInitiative?.();
                    closeSettings();
                  }}
                  role="menuitem"
                >
                  恢复主动陪聊
                </button>
              ) : null}
              {onToggleLlmTts ? (
                <button
                  type="button"
                  onClick={() => {
                    onToggleLlmTts();
                  }}
                  role="menuitem"
                >
                  LLM 回复语音：{llmTtsEnabled ? "开启" : "关闭"}
                </button>
              ) : null}
              {onExportSessionPackage || onImportSessionPackage ? (
                <div className="settings-separator" />
              ) : null}
              {onExportSessionPackage ? (
                <button
                  type="button"
                  onClick={() => {
                    onExportSessionPackage();
                    closeSettings();
                  }}
                  disabled={sessionPackageBusy}
                  role="menuitem"
                >
                  {sessionPackageBusy ? "导出中..." : "导出本次聊天"}
                </button>
              ) : null}
              {onImportSessionPackage ? (
                <button
                  type="button"
                  onClick={() => {
                    onImportSessionPackage();
                    closeSettings();
                  }}
                  disabled={sessionPackageBusy}
                  role="menuitem"
                >
                  导入聊天记录
                </button>
              ) : null}
              {onOpenAdminDrawer || onOpenAdScreeningAdmin || onExportResearchMaterials ? (
                <div className="settings-separator" />
              ) : null}
              {onOpenAdminDrawer ? (
                <button
                  type="button"
                  onClick={() => {
                    onOpenAdminDrawer();
                    closeSettings();
                  }}
                  role="menuitem"
                >
                  伴聊管理
                </button>
              ) : null}
              {onOpenAdScreeningAdmin ? (
                <button
                  type="button"
                  onClick={() => {
                    onOpenAdScreeningAdmin();
                    closeSettings();
                  }}
                  role="menuitem"
                >
                  筛查后台
                </button>
              ) : null}
              {onExportResearchMaterials ? (
                <button
                  type="button"
                  onClick={() => {
                    onExportResearchMaterials();
                    closeSettings();
                  }}
                  role="menuitem"
                  disabled={exportResearchMaterialsLoading}
                >
                  {exportResearchMaterialsLoading ? "导出中..." : "导出伴聊材料包"}
                </button>
              ) : null}
              {showFullscreenToggle ? (
                <button
                  type="button"
                  onClick={() => {
                    onToggleFullscreen?.();
                    closeSettings();
                  }}
                  role="menuitem"
                >
                  {isFullscreen ? "退出全屏" : "进入全屏"}
                </button>
              ) : null}
              {onLogout ? (
                <>
                  <div className="settings-separator" />
                  <button
                    type="button"
                    onClick={() => {
                      onLogout();
                      closeSettings();
                    }}
                    role="menuitem"
                    className="logout-menu-item"
                  >
                    <LogOut size={14} strokeWidth={2} />
                    <span>退出登录</span>
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ) : null}

        {canSwitchMode && onLogout ? (
          <button className="logout-btn" onClick={onLogout}>
            退出
          </button>
        ) : null}
      </div>
    </header>
  );
}
