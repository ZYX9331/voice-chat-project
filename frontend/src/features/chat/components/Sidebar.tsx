﻿﻿﻿import type { MouseEvent } from "react";
import type { SessionMeta } from "@features/chat/types/chat";
import { useEffect, useRef } from "react";
import {
  History,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  X,
} from "lucide-react";

type SidebarProps = {
  sessions: SessionMeta[];
  totalSessions: number;
  sessionsLoading: boolean;
  historyQuery: string;
  currentSessionId: string;
  isUploading: boolean;
  collapsed: boolean;
  historyFocusToken: number;
  voiceActive: boolean;
  voiceDisabled: boolean;
  initiativeEnabled: boolean;
  initiativeDisabled?: boolean;
  settingsActive: boolean;
  onToggleCollapse: () => void;
  onOpenSettings: () => void;
  onNewChat: () => void;
  onOpenHistory: () => void;
  onHistoryQueryChange: (value: string) => void;
  onVoiceAction: () => void;
  onToggleInitiative: () => void;
  onOpenSession: (id: string) => void;
  onDeleteSession: (e: MouseEvent<HTMLButtonElement>, id: string) => void;
  formatTimeLabel: (value?: string) => string;
};

export default function Sidebar({
  sessions,
  totalSessions,
  sessionsLoading,
  historyQuery,
  currentSessionId,
  isUploading,
  collapsed,
  historyFocusToken,
  voiceActive,
  voiceDisabled,
  initiativeEnabled,
  initiativeDisabled = false,
  settingsActive,
  onToggleCollapse,
  onOpenSettings,
  onNewChat,
  onOpenHistory,
  onHistoryQueryChange,
  onVoiceAction,
  onToggleInitiative,
  onOpenSession,
  onDeleteSession,
  formatTimeLabel,
}: SidebarProps) {
  const trimmedHistoryQuery = historyQuery.trim();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (collapsed || historyFocusToken <= 0) return;
    searchInputRef.current?.focus();
  }, [collapsed, historyFocusToken]);

  function handleHistoryBlankClick(event: MouseEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    onToggleCollapse();
  }

  if (collapsed) {
    return (
      <aside
        className="sidebar sidebar-collapsed shrink-0"
        aria-label="侧边栏"
      >
        <div className="sidebar-resize-handle" aria-hidden="true" />
        <div className="sidebar-rail">
          <div className="rail-header">
            <button
              type="button"
              className="rail-btn rail-toggle"
              onClick={onToggleCollapse}
              title="展开侧边栏"
              aria-label="展开侧边栏"
            >
              <PanelLeftOpen size={20} strokeWidth={2.1} />
            </button>

            <button
              type="button"
              className="rail-logo"
              onClick={onToggleCollapse}
              title="展开侧边栏"
              aria-label="展开侧边栏"
            >
              <img src="/logo.svg" alt="" />
            </button>
          </div>

          <div className="rail-actions">
            <button
              type="button"
              className={`rail-btn ${!currentSessionId ? "active" : ""}`}
              onClick={onNewChat}
              disabled={isUploading}
              title="新对话"
              aria-label="新对话"
            >
              <Plus size={20} strokeWidth={2.1} />
            </button>
          </div>

          <button
            type="button"
            className="rail-expand-zone"
            onClick={onToggleCollapse}
            aria-label="展开侧边栏"
          />

          <div className="rail-actions-bottom">
            <button
              type="button"
              className="rail-btn"
              onClick={onOpenHistory}
              title="历史"
              aria-label="历史"
            >
              <History size={20} strokeWidth={2.1} />
            </button>
            <button
              type="button"
              className="rail-btn"
              onClick={onOpenSettings}
              title="设置"
              aria-label="设置"
            >
              <Settings size={20} strokeWidth={2.1} />
            </button>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-resize-handle" aria-hidden="true" />
      <div className="sidebar-top">
        <div className="brand-row">
          <div className="brand-main">
            <div className="brand-mark" aria-hidden="true">
              <img src="/logo.svg" alt="" />
            </div>
            <div className="brand-text">
              <div className="brand-title">认知陪伴助手</div>
              <div className="brand-subtitle">Companion Chat</div>
            </div>
          </div>

          <button
            type="button"
            className="history-collapse-btn"
            onClick={onToggleCollapse}
            title="收起侧边栏"
            aria-label="收起侧边栏"
          >
            <PanelLeftClose size={18} strokeWidth={2.1} />
          </button>
        </div>

        <button className="new-chat-btn" onClick={onNewChat} disabled={isUploading}>
          ＋ 新对话
        </button>
      </div>

      <div className="sidebar-section-title">历史会话</div>
      <div className="sidebar-search" role="search">
        <Search size={15} strokeWidth={2.1} aria-hidden="true" />
        <input
          ref={searchInputRef}
          value={historyQuery}
          onChange={(event) => onHistoryQueryChange(event.target.value)}
          placeholder="输入 2 个字搜索历史"
          aria-label="搜索历史会话"
        />
        {trimmedHistoryQuery ? (
          <button
            type="button"
            className="sidebar-search-clear"
            onClick={() => onHistoryQueryChange("")}
            aria-label="清空历史搜索"
          >
            <X size={14} strokeWidth={2.2} />
          </button>
        ) : null}
      </div>

      <div
        className="session-list session-list-collapse-zone"
        onClick={handleHistoryBlankClick}
        aria-label="历史会话列表，点击空白处收起侧边栏"
      >
        {sessionsLoading ? (
          <div className="sidebar-empty">正在加载历史记录…</div>
        ) : totalSessions === 0 ? (
          <div className="sidebar-empty">还没有历史会话</div>
        ) : sessions.length === 0 ? (
          <div className="sidebar-empty">没有匹配的历史会话</div>
        ) : (
          sessions.map((item) => {
            const active = item.id === currentSessionId;
            return (
              <div
                key={item.id}
                className={`session-item ${active ? "active" : ""}`}
                onClick={() => onOpenSession(item.id)}
              >
                <div className="session-item-main">
                  <div className="session-title">{item.title || "新对话"}</div>
                  <div className="session-preview">
                    {item.lastPreview || "暂无内容"}
                  </div>
                </div>

                <div className="session-actions">
                  <span className="session-time">{formatTimeLabel(item.updatedAt)}</span>
                  <button
                    className="delete-btn"
                    onClick={(e) => onDeleteSession(e, item.id)}
                    title="删除会话"
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className={`footer-chip ${voiceActive ? "active" : ""}`}
          onClick={onVoiceAction}
          disabled={voiceDisabled}
          aria-pressed={voiceActive}
          title={voiceActive ? "结束当前录音" : "开始语音输入"}
        >
          <Mic size={15} strokeWidth={2.1} />
          <span>{voiceActive ? "录音中" : "语音"}</span>
        </button>
        <button
          type="button"
          className={`footer-chip ${initiativeEnabled ? "active" : ""}`}
          onClick={onToggleInitiative}
          disabled={initiativeDisabled}
          aria-pressed={initiativeEnabled}
          title={initiativeEnabled ? "关闭主动陪聊" : "开启主动陪聊"}
        >
          <Sparkles size={15} strokeWidth={2.1} />
          <span>主动陪聊</span>
        </button>
        <button
          type="button"
          className={`footer-chip ${!collapsed || trimmedHistoryQuery ? "active" : ""}`}
          onClick={onOpenHistory}
          title="展开历史并搜索会话"
        >
          <History size={15} strokeWidth={2.1} />
          <span>历史</span>
        </button>
        <button
          type="button"
          className={`footer-chip ${settingsActive ? "active" : ""}`}
          onClick={onOpenSettings}
          title="打开陪伴设置"
        >
          <Settings size={15} strokeWidth={2.1} />
          <span>设置</span>
        </button>
      </div>
    </aside>
  );
}
