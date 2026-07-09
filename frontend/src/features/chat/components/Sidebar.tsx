﻿import type { MouseEvent } from "react";
import type { SessionMeta } from "@features/chat/types/chat";
import {
  History,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Sparkles,
} from "lucide-react";

type SidebarProps = {
  sessions: SessionMeta[];
  sessionsLoading: boolean;
  currentSessionId: string;
  isUploading: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenSettings: () => void;
  onNewChat: () => void;
  onOpenSession: (id: string) => void;
  onDeleteSession: (e: MouseEvent<HTMLButtonElement>, id: string) => void;
  formatTimeLabel: (value?: string) => string;
};

export default function Sidebar({
  sessions,
  sessionsLoading,
  currentSessionId,
  isUploading,
  collapsed,
  onToggleCollapse,
  onOpenSettings,
  onNewChat,
  onOpenSession,
  onDeleteSession,
  formatTimeLabel,
}: SidebarProps) {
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
              onClick={onToggleCollapse}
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

      <div
        className="session-list session-list-collapse-zone"
        onClick={handleHistoryBlankClick}
        aria-label="历史会话列表，点击空白处收起侧边栏"
      >
        {sessionsLoading ? (
          <div className="sidebar-empty">正在加载历史记录…</div>
        ) : sessions.length === 0 ? (
          <div className="sidebar-empty">还没有历史会话</div>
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
        <button type="button" className="footer-chip">
          <Mic size={15} strokeWidth={2.1} />
          <span>语音</span>
        </button>
        <button type="button" className="footer-chip">
          <Sparkles size={15} strokeWidth={2.1} />
          <span>主动陪聊</span>
        </button>
        <button type="button" className="footer-chip">
          <History size={15} strokeWidth={2.1} />
          <span>历史</span>
        </button>
        <button type="button" className="footer-chip" onClick={onOpenSettings}>
          <Settings size={15} strokeWidth={2.1} />
          <span>设置</span>
        </button>
      </div>
    </aside>
  );
}
