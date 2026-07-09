import { API_BASE } from "@shared/config";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { FRONTEND_ONLY } from "@shared/devMode";
import { getErrorMessage } from "@shared/errorUtils";
import {
  mockDeleteSession,
  mockFetchSessionDetail,
  mockFetchSessions,
  mockRequestFullTts,
  mockStreamSSE,
  mockUpdateSessionSettings,
} from "@shared/mockBackend";
import type {
  SessionDetail,
  SessionMeta,
  StreamEvent,
} from "@features/chat/types/chat";

let unauthorizedHandler: (() => void) | null = null;

function isCompanionSessionMeta(item: SessionMeta) {
  const title = (item.title || "").trim();
  if (item.promptMode && item.promptMode !== "companion") return false;
  if (item.patientId || item.adTest) return false;
  if (title.startsWith("AD \u7b5b\u67e5") || title.startsWith("AD筛查")) return false;
  return true;
}

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

function triggerUnauthorized(message: string): never {
  if (unauthorizedHandler) {
    unauthorizedHandler();
  }
  throw new Error(message);
}

function getAuthTokenOrThrow() {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (!token) {
    return triggerUnauthorized("Not signed in. Please log in first.");
  }
  return token;
}

function getAuthHeaders() {
  const token = getAuthTokenOrThrow();
  return { Authorization: `Bearer ${token}` };
}

export async function fetchSessions() {
  if (FRONTEND_ONLY) {
    return mockFetchSessions() as Promise<{ items: SessionMeta[] }>;
  }

  const res = await fetch(`${API_BASE}/sessions`, {
    headers: { ...getAuthHeaders() },
  });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (!res.ok) throw new Error("Failed to load sessions.");
  const data = (await res.json()) as { items: SessionMeta[] };
  return { items: (data.items || []).filter(isCompanionSessionMeta) };
}

export async function fetchSessionDetail(sessionId: string) {
  if (FRONTEND_ONLY) {
    return mockFetchSessionDetail(sessionId) as Promise<SessionDetail>;
  }

  const res = await fetch(`${API_BASE}/sessions/${sessionId}`, {
    headers: { ...getAuthHeaders() },
  });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (!res.ok) throw new Error("Failed to load session detail.");
  return (await res.json()) as SessionDetail;
}

export async function deleteSessionOnBackend(sessionId: string) {
  if (FRONTEND_ONLY) {
    await mockDeleteSession(sessionId);
    return;
  }

  const res = await fetch(`${API_BASE}/sessions/${sessionId}`, {
    method: "DELETE",
    headers: { ...getAuthHeaders() },
  });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (!res.ok) throw new Error("Failed to delete session.");
}

function extractFilename(contentDisposition: string | null) {
  if (!contentDisposition) return null;
  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const asciiMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  if (asciiMatch) return asciiMatch[1];
  return null;
}

export async function exportCompanionSessionPackage(sessionId: string) {
  if (!sessionId) throw new Error("No companion session selected.");
  const res = await fetch(`${API_BASE}/sessions/${sessionId}/package.zip`, {
    headers: { ...getAuthHeaders() },
  });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Export failed: ${res.status} ${txt}`);
  }
  const blob = await res.blob();
  const filename =
    extractFilename(res.headers.get("content-disposition")) ||
    `companion_session_${sessionId}.zip`;
  return { blob, filename };
}

export async function importCompanionSessionPackage(file: File) {
  const form = new FormData();
  form.append("package", file);
  const res = await fetch(`${API_BASE}/sessions/import-package`, {
    method: "POST",
    headers: { ...getAuthHeaders() },
    body: form,
  });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Import failed: ${res.status} ${txt}`);
  }
  return (await res.json()) as { ok: boolean; sessionId: string; title?: string };
}

export async function updateSessionSettings(
  sessionId: string,
  settings: {
    initiativeEnabled?: boolean;
    initiativeMuted?: boolean;
    unansweredInitiativeCount?: number;
  }
) {
  if (FRONTEND_ONLY) {
    await mockUpdateSessionSettings(sessionId, settings);
    return;
  }

  const res = await fetch(`${API_BASE}/sessions/${sessionId}/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(settings),
  });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Failed to update session settings: ${res.status} ${txt}`);
  }
}

export async function streamSSE(
  url: string,
  options: RequestInit,
  onEvent: (event: StreamEvent) => void
) {
  if (FRONTEND_ONLY) {
    await mockStreamSSE(url, options, onEvent);
    return;
  }

  const authHeaders = getAuthHeaders();
  const mergedHeaders = {
    ...(options.headers ?? {}),
    ...authHeaders,
  };
  const res = await fetch(url, { ...options, headers: mergedHeaders });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Backend error: ${res.status} ${txt}`);
  }
  if (!res.body) {
    throw new Error("Backend did not return a readable stream.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let finished = false;

  while (!finished) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    buffer = buffer.replace(/\r\n/g, "\n");

    let idx = buffer.indexOf("\n\n");
    while (idx !== -1) {
      const raw = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);

      if (raw) {
        const dataLines = raw
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.replace(/^data:\s?/, "").trim());

        if (dataLines.length > 0) {
          const dataStr = dataLines.join("\n");
          try {
            const payload = JSON.parse(dataStr) as StreamEvent;
            onEvent(payload);
            if (payload.type === "done" || payload.type === "error") {
              finished = true;
              try {
                await reader.cancel();
              } catch {
                // ignore
              }
              break;
            }
          } catch {
            // ignore parse errors
          }
        }
      }

      idx = buffer.indexOf("\n\n");
    }
  }
}

export async function requestFullTts(
  text: string,
  sessionId?: string,
  options?: { cacheKey?: string; messageId?: string }
) {
  const trimmed = text.trim();
  if (!trimmed) return null;

  try {
    if (FRONTEND_ONLY) {
      return mockRequestFullTts();
    }

    const payload: {
      text: string;
      sessionId?: string | null;
      cacheKey?: string;
      messageId?: string;
    } = {
      text: trimmed,
    };
    if (sessionId) payload.sessionId = sessionId;
    if (options?.cacheKey?.trim()) payload.cacheKey = options.cacheKey.trim();
    if (options?.messageId?.trim()) payload.messageId = options.messageId.trim();

    const res = await fetch(`${API_BASE}/tts/full`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify(payload),
    });
    if (res.status === 401) {
      triggerUnauthorized("Your session expired. Please log in again.");
    }

    if (!res.ok) {
      const txt = await res.text();
      console.error(`TTS full request failed: ${res.status} ${txt}`);
      return null;
    }

    const data = (await res.json()) as { audioUrl?: string };
    return data.audioUrl ?? null;
  } catch (error: unknown) {
    console.error(`TTS full request failed: ${getErrorMessage(error, "Unknown error")}`);
    return null;
  }
}
