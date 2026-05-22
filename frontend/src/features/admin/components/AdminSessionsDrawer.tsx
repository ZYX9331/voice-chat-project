import { useEffect, useMemo, useState } from "react";
import {
  fetchAdminSessionDetail,
  fetchAdminSessions,
  fetchAdminUsers,
  type AdminUser,
  type AdminSessionDetail,
  type AdminSessionMeta,
} from "@features/admin/api/adminApi";
import { formatTimeLabel } from "@features/chat/utils/chatUtils";

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

type AdminSessionsDrawerProps = {
  open: boolean;
  onClose: () => void;
};

export default function AdminSessionsDrawer({
  open,
  onClose,
}: AdminSessionsDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sessions, setSessions] = useState<AdminSessionMeta[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string>("");
  const [detail, setDetail] = useState<AdminSessionDetail | null>(null);

  const selected = useMemo(
    () => sessions.find((s) => s.id === selectedId) || null,
    [sessions, selectedId]
  );
  const userMap = useMemo(() => {
    const map = new Map<string, AdminUser>();
    users.forEach((u) => map.set(u.id, u));
    return map;
  }, [users]);

  const filteredSessions = useMemo(() => {
    if (!selectedUserId) return sessions;
    return sessions.filter((sess) => sess.userId === selectedUserId);
  }, [sessions, selectedUserId]);

  const selectedUser = useMemo(() => {
    if (!selectedUserId) return null;
    return userMap.get(selectedUserId) || null;
  }, [selectedUserId, userMap]);

  useEffect(() => {
    if (!open) return;
    setError("");
    setSelectedId("");
    setDetail(null);
    setSelectedUserId("");
    void refresh();
  }, [open]);

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const [sessionsData, usersData] = await Promise.all([
        fetchAdminSessions(),
        fetchAdminUsers(),
      ]);
      setSessions(sessionsData.items);
      setUsers(usersData.items);
    } catch (error: unknown) {
      setError(getErrorMessage(error, "Failed to load admin data."));
    } finally {
      setLoading(false);
    }
  }

  async function openDetail(sessionId: string) {
    setSelectedId(sessionId);
    setDetail(null);
    try {
      const data = await fetchAdminSessionDetail(sessionId);
      setDetail(data);
    } catch (error: unknown) {
      setError(getErrorMessage(error, "Failed to load session detail."));
    }
  }

  function handleSelectUser(userId: string) {
    setSelectedUserId(userId);
    setSelectedId("");
    setDetail(null);
  }

  if (!open) return null;

  return (
    <div className="admin-drawer-backdrop" role="dialog" aria-modal="true">
      <aside className="admin-drawer">
        <div className="admin-drawer-header">
          <div>
            <div className="admin-drawer-title">Admin Sessions</div>
            <div className="admin-drawer-subtitle">
              Browse every user's sessions and filter them by user.
            </div>
          </div>
          <button className="admin-drawer-close" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="admin-drawer-toolbar">
          <button className="secondary-btn" onClick={refresh} disabled={loading}>
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>

        {error ? <div className="admin-drawer-error">{error}</div> : null}

        <div className="admin-drawer-body">
          <div className="admin-user-list">
            <button
              className={`admin-user-item ${selectedUserId ? "" : "active"}`}
              onClick={() => handleSelectUser("")}
            >
              <div className="admin-user-name">All Users</div>
              <div className="admin-user-role">
                {users.length} accounts
              </div>
            </button>
            {users.map((user) => (
              <button
                key={user.id}
                className={`admin-user-item ${
                  selectedUserId === user.id ? "active" : ""
                }`}
                onClick={() => handleSelectUser(user.id)}
              >
                <div className="admin-user-name">{user.username}</div>
                <div className="admin-user-role">{user.role}</div>
              </button>
            ))}
          </div>
          <div className="admin-session-list">
            {filteredSessions.length === 0 && !loading ? (
              <div className="admin-empty">No sessions found.</div>
            ) : null}
            <div className="admin-session-group-title">
              {selectedUser
                ? `User: ${selectedUser.username} / ${selectedUser.role}`
                : "All Sessions"}
            </div>
            {filteredSessions.map((item) => (
              <button
                key={item.id}
                className={`admin-session-item ${
                  selectedId === item.id ? "active" : ""
                }`}
                onClick={() => openDetail(item.id)}
              >
                <div className="admin-session-title">{item.title || "New Chat"}</div>
                <div className="admin-session-meta">
                  <span>{formatTimeLabel(item.updatedAt)}</span>
                </div>
                {item.lastPreview ? (
                  <div className="admin-session-preview">{item.lastPreview}</div>
                ) : null}
              </button>
            ))}
          </div>

          <div className="admin-session-detail">
            {selected ? (
              <div className="admin-detail-header">
                <div className="admin-detail-title">{selected.title || "New Chat"}</div>
                <div className="admin-detail-meta">
                  userId: {selected.userId || "-"}
                </div>
              </div>
            ) : null}
            {detail ? (
              <div className="admin-detail-messages">
                {(detail.messages || []).map((msg, idx) => (
                  <div key={idx} className={`admin-detail-msg ${msg.role || ""}`}>
                    <div className="admin-detail-role">{msg.role}</div>
                    <div className="admin-detail-text">{msg.text || ""}</div>
                  </div>
                ))}
              </div>
            ) : selected ? (
              <div className="admin-empty">Loading session detail...</div>
            ) : (
              <div className="admin-empty">Choose a session to inspect.</div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}


