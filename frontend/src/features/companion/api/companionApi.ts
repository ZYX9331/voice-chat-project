import { API_BASE } from "@shared/config";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { FRONTEND_ONLY } from "@shared/devMode";
import { mockRequestProactive } from "@shared/mockBackend";

export type ProactiveEventType = "idle_timeout" | "reopen_session";

export type ProactiveMessage = {
  id: string;
  role: "assistant";
  text: string;
  initiative?: boolean;
  topicType?: string;
  triggerReason?: string;
  createdAt?: string;
};

export type ProactiveResponse =
  | { shouldInitiate: false }
  | { shouldInitiate: true; message: ProactiveMessage };

let unauthorizedHandler: (() => void) | null = null;

export function setCompanionUnauthorizedHandler(handler: (() => void) | null) {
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

export async function requestProactive(
  sessionId: string,
  eventType: ProactiveEventType,
  idleSec?: number
) {
  if (FRONTEND_ONLY) {
    return mockRequestProactive(sessionId, eventType, idleSec) as Promise<ProactiveResponse>;
  }

  const payload: { sessionId: string; eventType: ProactiveEventType; idleSec?: number } =
    { sessionId, eventType };
  if (typeof idleSec === "number") {
    payload.idleSec = idleSec;
  }

  const res = await fetch(`${API_BASE}/companion/proactive`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Proactive companion request failed: ${res.status} ${txt}`);
  }

  return (await res.json()) as ProactiveResponse;
}
