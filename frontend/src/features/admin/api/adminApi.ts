import { API_BASE } from "@shared/config";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { FRONTEND_ONLY } from "@shared/devMode";
import {
  mockFetchAdminSessionDetail,
  mockFetchAdminSessions,
  mockFetchAdminUsers,
} from "@shared/mockBackend";

export type AdminSessionMeta = {
  id: string;
  userId?: string;
  title: string;
  createdAt?: string;
  updatedAt?: string;
  lastPreview?: string;
};

export type AdminSessionDetail = {
  id: string;
  userId?: string;
  title: string;
  createdAt?: string;
  updatedAt?: string;
  messages?: Array<{ role: string; text?: string; createdAt?: string }>;
};

export type AdminUser = {
  id: string;
  username: string;
  role: string;
};

export type AdminAdPatient = {
  patientId: string;
  createdAt?: string;
  updatedAt?: string;
  operatorUserIds?: string[];
  latestMetadata?: Record<string, unknown>;
  sessionCount: number;
  activeSessionCount: number;
};

export type AdminAdSessionMeta = {
  sessionId: string;
  screeningCode?: string;
  title?: string;
  patientId: string;
  operatorUserId?: string;
  startedAt?: string;
  updatedAt?: string;
  stage?: number;
  isActive?: boolean;
  clickReportCount?: number;
  audioUploadCount?: number;
  resultCount?: number;
};

export type AdminAdSessionDetail = AdminAdSessionMeta & {
  id?: string;
  metadata?: Record<string, unknown>;
  stage3Snapshot?: Record<string, unknown>;
  stage3Responses?: {
    digit_spans?: Array<Record<string, unknown>>;
    vigilance?: Record<string, unknown> | null;
    serial_sevens?: Record<string, unknown> | null;
  };
  messages?: Array<{
    id?: string;
    role: string;
    text?: string;
    audioUrl?: string;
    createdAt?: string;
  }>;
  clickReports?: Array<{ clicked?: string; stage?: number; createdAt?: string }>;
  audioUploads?: Array<{
    id?: string;
    messageId?: string;
    stage?: number;
    storedFilename?: string;
    publicUrl?: string;
    playbackUrl?: string;
    transcript?: string;
    submissionLabel?: string;
    submissionKind?: string;
    historicalTranscriptOnly?: boolean;
    assistantReply?: string;
    quality?: {
      status?: string;
      flags?: string[];
      sizeBytes?: number;
    };
    createdAt?: string;
    sizeBytes?: number;
  }>;
  results?: {
    trackA?: Record<string, unknown>;
    trackB?: Record<string, unknown>;
    finalReport?: unknown;
  };
};

export type AdminAdSessionReport = {
  ok?: boolean;
  sessionId: string;
  patientId: string;
  metadata?: Record<string, unknown>;
  report?: unknown;
  results?: AdminAdSessionDetail["results"];
};

let unauthorizedHandler: (() => void) | null = null;

export function setAdminUnauthorizedHandler(handler: (() => void) | null) {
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

function assertNotFrontendOnly(message: string) {
  if (FRONTEND_ONLY) {
    throw new Error(message);
  }
}

async function adminFetch(path: string, init?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...getAuthHeaders(),
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    triggerUnauthorized("Your session expired. Please log in again.");
  }
  if (res.status === 403) {
    throw new Error("admin required");
  }
  return res;
}

async function adminJsonRequest<T>(path: string, failureLabel: string, init?: RequestInit) {
  const res = await adminFetch(path, init);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Failed to ${failureLabel}: ${res.status} ${txt}`);
  }
  return (await res.json()) as T;
}

async function adminDeleteRequest(path: string, failureLabel: string) {
  const res = await adminFetch(path, { method: "DELETE" });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Failed to ${failureLabel}: ${res.status} ${txt}`);
  }
}

async function adminZipRequest(path: string, failureLabel: string, fallbackFilename: string) {
  const res = await adminFetch(path);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Failed to ${failureLabel}: ${res.status} ${txt}`);
  }
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/zip")) {
    throw new Error("Backend did not return a zip file.");
  }
  const disposition = res.headers.get("content-disposition") || "";
  const filenameMatch = disposition.match(/filename="?([^"]+)"?/i);
  return {
    blob: await res.blob(),
    filename: filenameMatch?.[1] || fallbackFilename,
  };
}

export async function fetchAdminSessions(userId?: string) {
  if (FRONTEND_ONLY) {
    return mockFetchAdminSessions(userId) as Promise<{ items: AdminSessionMeta[] }>;
  }

  const qs = userId ? `?user_id=${encodeURIComponent(userId)}` : "";
  return adminJsonRequest<{ items: AdminSessionMeta[] }>(
    `/admin/sessions${qs}`,
    "load admin sessions"
  );
}

export async function fetchAdminSessionDetail(sessionId: string) {
  if (FRONTEND_ONLY) {
    return mockFetchAdminSessionDetail(sessionId) as Promise<AdminSessionDetail>;
  }

  return adminJsonRequest<AdminSessionDetail>(
    `/admin/sessions/${sessionId}`,
    "load admin session detail"
  );
}

export async function fetchAdminUsers() {
  if (FRONTEND_ONLY) {
    return mockFetchAdminUsers() as Promise<{ items: AdminUser[] }>;
  }

  return adminJsonRequest<{ items: AdminUser[] }>("/admin/users", "load admin users");
}

export async function fetchAdminAdPatients() {
  if (FRONTEND_ONLY) {
    return { items: [] as AdminAdPatient[] };
  }

  return adminJsonRequest<{ ok?: boolean; items: AdminAdPatient[] }>(
    "/admin/ad-test/patients",
    "load AD patients"
  );
}

export async function fetchAdminAdSessions() {
  if (FRONTEND_ONLY) {
    return { items: [] as AdminAdSessionMeta[] };
  }

  return adminJsonRequest<{ ok?: boolean; items: AdminAdSessionMeta[] }>(
    "/admin/ad-test/sessions",
    "load AD sessions"
  );
}

export async function fetchAdminAdSessionDetail(sessionId: string) {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD screening records.");
  }
  return adminJsonRequest<{ ok?: boolean } & AdminAdSessionDetail>(
    `/admin/ad-test/sessions/${sessionId}`,
    "load AD session detail"
  );
}

export async function fetchAdminAdSessionReport(sessionId: string) {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD screening reports.");
  }
  return adminJsonRequest<AdminAdSessionReport>(
    `/admin/ad-test/sessions/${sessionId}/report`,
    "load AD session report"
  );
}

export async function overrideAdminAdStageScore(
  sessionId: string,
  stage: number,
  overrideScore: number,
  reason: string
) {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD screening records.");
  }
  return adminJsonRequest<{ ok?: boolean } & AdminAdSessionDetail>(
    `/admin/ad-test/sessions/${encodeURIComponent(sessionId)}/stages/${stage}/score-override`,
    "override AD stage score",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrideScore, reason }),
    }
  );
}

export async function setAdminAdReportLock(sessionId: string, locked: boolean, reason: string) {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD screening records.");
  }
  return adminJsonRequest<{ ok?: boolean } & AdminAdSessionDetail>(
    `/admin/ad-test/sessions/${encodeURIComponent(sessionId)}/report-lock`,
    locked ? "lock AD report" : "unlock AD report",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locked, reason }),
    }
  );
}

export async function exportAdminAdAudioZip() {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD screening audio export.");
  }
  return adminZipRequest(
    "/admin/ad-test/audio-export.zip",
    "export AD audio",
    "ad-audio-export.zip"
  );
}

export async function exportAdminAdSessionAudioZip(sessionId: string) {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD screening audio export.");
  }
  return adminZipRequest(
    `/admin/ad-test/sessions/${encodeURIComponent(sessionId)}/audio-export.zip`,
    "export AD session audio",
    `ad-screening-audio-${sessionId}.zip`
  );
}

export async function exportAdminAdPatientZip(patientId: string) {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD patient export.");
  }
  return adminZipRequest(
    `/admin/ad-test/patients/${encodeURIComponent(patientId)}/export.zip`,
    "export AD patient",
    `ad-patient-${patientId}.zip`
  );
}

export async function deleteAdminAdPatient(patientId: string) {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD patient deletion.");
  }
  return adminDeleteRequest(
    `/admin/ad-test/patients/${encodeURIComponent(patientId)}`,
    "delete AD patient"
  );
}

export async function deleteAdminAdSession(sessionId: string) {
  if (FRONTEND_ONLY) {
    assertNotFrontendOnly("Frontend-only mode has no AD session deletion.");
  }
  return adminDeleteRequest(
    `/admin/ad-test/sessions/${encodeURIComponent(sessionId)}`,
    "delete AD session"
  );
}
