import { Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";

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
  onOpenAdScreeningAdmin?: () => void;
  onToggleFullscreen?: () => void;
  showFullscreenToggle?: boolean;
  isFullscreen?: boolean;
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
  onOpenAdScreeningAdmin,
  onToggleFullscreen,
  showFullscreenToggle,
  isFullscreen,
}: TopbarProps) {
  void currentSessionId;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const canSwitchMode = Boolean(promptMode);
  const hasSettingsActions = Boolean(
    onOpenPromptEditor ||
      onOpenAdminDrawer ||
      onOpenAdScreeningAdmin ||
      showInitiativeToggle ||
      showRestoreInitiative ||
      onExportResearchMaterials ||
      onExportSessionPackage ||
      onImportSessionPackage ||
      showFullscreenToggle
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
  }, [settingsOpen]);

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

        {hasSettingsActions ? (
          <div
            className={`settings-menu ${settingsOpen ? "open" : ""}`}
            ref={settingsRef}
          >
            <button
              className="prompt-btn settings-trigger"
              type="button"
              aria-label="设置"
              aria-haspopup="menu"
              aria-expanded={settingsOpen}
              title="设置"
              onClick={() => setSettingsOpen((open) => !open)}
            >
              <Settings size={17} strokeWidth={2.2} aria-hidden="true" />
            </button>
            <div className="settings-popover" role="menu" aria-label="设置菜单">
              {onOpenPromptEditor ? (
                <button
                  type="button"
                  onClick={() => {
                    onOpenPromptEditor();
                    closeSettings();
                  }}
                  role="menuitem"
                >
                  提示词
                </button>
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
              {showInitiativeToggle ? (
                <button
                  type="button"
                  onClick={() => {
                    onToggleInitiative?.();
                    closeSettings();
                  }}
                  role="menuitem"
                >
                  主动陪聊：{initiativeEnabled ? "开" : "关"}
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
                  {sessionPackageBusy ? "处理中..." : "导出本次聊天"}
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
                  导入聊天包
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
            </div>
          </div>
        ) : null}

        {currentUsername ? (
          <span className="user-chip">用户：{currentUsername}</span>
        ) : null}
        {onLogout ? (
          <button className="logout-btn" onClick={onLogout}>
            退出
          </button>
        ) : null}
        <div className="topbar-badge">语音 + 文字</div>
      </div>
    </header>
  );
}
