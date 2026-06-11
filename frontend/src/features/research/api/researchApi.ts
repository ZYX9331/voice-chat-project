import { API_BASE } from "@shared/config";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { FRONTEND_ONLY } from "@shared/devMode";
import { mockExportResearchMaterialsZip } from "@shared/mockBackend";

let unauthorizedHandler: (() => void) | null = null;

export function setResearchUnauthorizedHandler(handler: (() => void) | null) {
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

export async function exportResearchMaterialsZip() {
  if (FRONTEND_ONLY) {
    return mockExportResearchMaterialsZip();
  }

  const res = await fetch(`${API_BASE}/research/export/materials.zip`, {
    headers: { ...getAuthHeaders() },
  });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (res.status === 403) {
    throw new Error("Only admins can export research materials.");
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Export failed: ${res.status} ${txt}`);
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const isZip =
    contentType.includes("application/zip") ||
    contentType.includes("application/octet-stream") ||
    contentType.includes("application/x-zip-compressed");
  if (!isZip) {
    const txt = await res.text();
    const trimmed = txt.trim().toLowerCase();
    const looksLikeHtml = trimmed.startsWith("<!doctype") || trimmed.startsWith("<html");
    const hint = looksLikeHtml
      ? "The response looks like frontend HTML. Check the Vite /research proxy."
      : "The response was not a zip file.";
    throw new Error(`Export failed: ${hint}`);
  }

  const blob = await res.blob();
  const filename =
    extractFilename(res.headers.get("content-disposition")) ||
    "research_materials_export.zip";
  return { blob, filename };
}
