import { API_BASE } from "@shared/config";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { uid } from "@shared/uid";
import type { ChatMsg } from "@features/chat/types/chat";

export { uid };

export function formatTimeLabel(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const now = new Date();
  const sameDay =
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate();

  if (sameDay) {
    return date.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return date.toLocaleDateString("zh-CN", {
    month: "numeric",
    day: "numeric",
  });
}

export function cleanupAudioUrls(messages: ChatMsg[]) {
  messages.forEach((m) => {
    if (m.audioUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(m.audioUrl);
    }
  });
}

export function resolveAudioUrl(url?: string) {
  if (!url) return "";
  if (url.startsWith("blob:")) return url;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  const normalized = url.startsWith("/") ? `${API_BASE}${url}` : `${API_BASE}/${url.replace(/^\/+/, "")}`;
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (!token) return normalized;
  const needsToken =
    normalized.includes("/audio/") ||
    normalized.includes("/companion-audio/") ||
    normalized.includes("/ad-screening-audio/") ||
    normalized.includes("/download/");
  if (!needsToken || normalized.includes("token=")) return normalized;
  const sep = normalized.includes("?") ? "&" : "?";
  return `${normalized}${sep}token=${encodeURIComponent(token)}`;
}

