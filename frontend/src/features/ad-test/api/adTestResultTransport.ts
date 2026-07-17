import { API_BASE } from "@shared/config";

export type AdTestStageResultTransportPayload = {
  stage: number;
  track?: "trackA" | "trackB";
  result: Record<string, unknown>;
  sessionId?: string;
};

type PendingSave = {
  resolve: () => void;
  reject: (error: Error) => void;
  timeoutId: number;
};

type ResultSocketMessage = {
  type?: string;
  requestId?: string;
  message?: string;
};

const CONNECT_TIMEOUT_MS = 10_000;
const SAVE_TIMEOUT_MS = 4_000;
const HEARTBEAT_INTERVAL_MS = 20_000;
const RESULT_WEBSOCKET_PATH = "/api/v1/ad-test/result/ws";

let socket: WebSocket | null = null;
let socketToken = "";
let socketReady = false;
let connectionPromise: Promise<void> | null = null;
let heartbeatId: number | null = null;
let pageHideListenerInstalled = false;
const pendingSaves = new Map<string, PendingSave>();

function createRequestId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function clearHeartbeat() {
  if (heartbeatId != null) {
    window.clearInterval(heartbeatId);
    heartbeatId = null;
  }
}

function rejectPendingSaves(error: Error) {
  for (const pending of pendingSaves.values()) {
    window.clearTimeout(pending.timeoutId);
    pending.reject(error);
  }
  pendingSaves.clear();
}

function resetSocket(error?: Error) {
  clearHeartbeat();
  socketReady = false;
  socket = null;
  connectionPromise = null;
  if (error) {
    rejectPendingSaves(error);
  }
}

function closeSocket() {
  const activeSocket = socket;
  resetSocket(new Error("AD test result WebSocket closed."));
  if (activeSocket) {
    activeSocket.onopen = null;
    activeSocket.onmessage = null;
    activeSocket.onerror = null;
    activeSocket.onclose = null;
  }
  if (
    activeSocket &&
    (activeSocket.readyState === WebSocket.OPEN ||
      activeSocket.readyState === WebSocket.CONNECTING)
  ) {
    activeSocket.close(1000, "page closed");
  }
}

function installPageHideListener() {
  if (pageHideListenerInstalled) return;
  pageHideListenerInstalled = true;
  window.addEventListener("pagehide", closeSocket, { once: true });
}

function getResultWebSocketUrl() {
  const configuredOrigin = import.meta.env.VITE_AD_TEST_RESULT_WS_ORIGIN?.trim();
  const baseOrigin =
    configuredOrigin && /^wss?:\/\//.test(configuredOrigin)
      ? configuredOrigin
      : window.location.origin;
  const url = new URL(`${API_BASE}${RESULT_WEBSOCKET_PATH}`, baseOrigin);
  url.protocol =
    url.protocol === "https:" ? "wss:" : url.protocol === "http:" ? "ws:" : url.protocol;
  return url;
}

function connect(token: string) {
  if (
    socketReady &&
    socketToken === token &&
    socket?.readyState === WebSocket.OPEN
  ) {
    return Promise.resolve();
  }
  if (connectionPromise && socketToken === token) {
    return connectionPromise;
  }

  closeSocket();
  socketToken = token;
  installPageHideListener();

  connectionPromise = new Promise<void>((resolve, reject) => {
    const nextSocket = new WebSocket(getResultWebSocketUrl());
    socket = nextSocket;
    let settled = false;
    const connectTimeoutId = window.setTimeout(() => {
      nextSocket.close();
      finish(new Error("AD test result WebSocket connection timed out."));
    }, CONNECT_TIMEOUT_MS);

    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      window.clearTimeout(connectTimeoutId);
      if (error) {
        if (socket === nextSocket) {
          resetSocket(error);
        }
        reject(error);
      } else {
        resolve();
      }
    }

    nextSocket.onopen = () => {
      nextSocket.send(JSON.stringify({ type: "start", token }));
    };

    nextSocket.onmessage = (event) => {
      let message: ResultSocketMessage;
      try {
        message = JSON.parse(String(event.data)) as ResultSocketMessage;
      } catch {
        return;
      }

      if (message.type === "ready") {
        if (socket !== nextSocket) return;
        socketReady = true;
        clearHeartbeat();
        heartbeatId = window.setInterval(() => {
          if (nextSocket.readyState === WebSocket.OPEN) {
            nextSocket.send(JSON.stringify({ type: "ping" }));
          }
        }, HEARTBEAT_INTERVAL_MS);
        finish();
        return;
      }

      const requestId = message.requestId || "";
      const pending = pendingSaves.get(requestId);
      if (!pending) return;

      window.clearTimeout(pending.timeoutId);
      pendingSaves.delete(requestId);
      if (message.type === "saved") {
        pending.resolve();
      } else if (message.type === "error") {
        pending.reject(new Error(message.message || "Failed to save AD test result."));
      }
    };

    nextSocket.onerror = () => {
      finish(new Error("AD test result WebSocket connection failed."));
    };

    nextSocket.onclose = (event) => {
      const error = new Error(
        `AD test result WebSocket closed (${event.code || "unknown"}).`
      );
      if (!settled) {
        finish(error);
      } else if (socket === nextSocket) {
        resetSocket(error);
      }
    };
  });

  return connectionPromise;
}

export function warmAdTestResultTransport(token: string) {
  if (!token) return;
  void connect(token).catch(() => {
    // HTTP remains the fallback when the warm connection is unavailable.
  });
}

export async function trySaveAdTestResultOverWebSocket(
  token: string,
  payload: AdTestStageResultTransportPayload
) {
  const activeSocket = socket;
  if (
    !socketReady ||
    socketToken !== token ||
    activeSocket?.readyState !== WebSocket.OPEN
  ) {
    warmAdTestResultTransport(token);
    return false;
  }

  const requestId = createRequestId();
  await new Promise<void>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      pendingSaves.delete(requestId);
      reject(new Error("AD test result WebSocket save timed out."));
    }, SAVE_TIMEOUT_MS);
    pendingSaves.set(requestId, { resolve, reject, timeoutId });
    try {
      activeSocket.send(JSON.stringify({ type: "save", requestId, payload }));
    } catch (error) {
      window.clearTimeout(timeoutId);
      pendingSaves.delete(requestId);
      reject(
        error instanceof Error
          ? error
          : new Error("Failed to send AD test result over WebSocket.")
      );
    }
  });
  return true;
}
