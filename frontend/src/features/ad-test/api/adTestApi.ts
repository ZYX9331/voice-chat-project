import type {
  ClickReportPayload,
  DrawingArtifactPayload,
  Stage3Responses,
  Stage3Snapshot,
  TestBattery,
  TestStage,
} from "@features/ad-test/types/adTest";
import { AUTH_TOKEN_KEY } from "@shared/storageKeys";
import { API_BASE } from "@shared/config";
import { FRONTEND_ONLY } from "@shared/devMode";
import { getStreamingHttpUrl } from "@shared/streamingOrigin";
import {
  trySaveAdTestResultOverWebSocket,
  warmAdTestResultTransport,
  type AdTestStageResultTransportPayload,
} from "@features/ad-test/api/adTestResultTransport";

function getAuthTokenOrThrow() {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (!token) {
    throw new Error("Not signed in. Please log in first.");
  }
  return token;
}

function getAuthHeaders() {
  const token = getAuthTokenOrThrow();
  return { Authorization: `Bearer ${token}` };
}

function ensureBackendAvailable() {
  if (FRONTEND_ONLY) {
    throw new Error("Ad test API is unavailable in frontend-only mode.");
  }
}

type StartAdTestSessionResponse = {
  sessionId?: string;
  session_id?: string;
  id?: string;
  title?: string;
};

export type StartAdTestSessionMetadata = {
  patientName?: string;
  age?: number;
  gender?: string;
  educationYears?: number;
  nativeLanguage?: string;
  testBattery?: string;
  hearingVisionNote?: string;
  testEnvironment?: string;
  orientationLocationName?: string;
  orientationLocationCity?: string;
  consentRecording?: boolean;
  notes?: string;
};

export type OperatorStartPrefill = Pick<
  StartAdTestSessionMetadata,
  "testEnvironment" | "orientationLocationName" | "orientationLocationCity"
>;

export async function getOperatorStartPrefill(): Promise<OperatorStartPrefill> {
  ensureBackendAvailable();

  const res = await fetch(`${API_BASE}/api/v1/ad-test/operator-start-prefill`, {
    method: "GET",
    headers: { ...getAuthHeaders() },
  });

  if (res.status === 401) {
    throw new Error("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to load ad test start prefill: ${res.status} ${text}`);
  }

  const data = (await res.json()) as { prefill?: OperatorStartPrefill };
  return data.prefill || {};
}

export async function startAdTestSession(
  userId: string,
  metadata: StartAdTestSessionMetadata = {}
): Promise<StartAdTestSessionResponse> {
  ensureBackendAvailable();

  const res = await fetch(`${API_BASE}/api/v1/ad-test/session/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ userId, ...metadata }),
  });

  if (res.status === 401) {
    throw new Error("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to start ad test session: ${res.status} ${text}`);
  }

  const text = await res.text();
  if (!text.trim()) {
    return {};
  }

  try {
    return JSON.parse(text) as StartAdTestSessionResponse;
  } catch {
    return {};
  }
}

export async function reportClick(
  payload: ClickReportPayload,
  signal?: AbortSignal
): Promise<void> {
  ensureBackendAvailable();

  const res = await fetch(`${API_BASE}/api/v1/ad-test/click`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(payload),
    signal,
  });

  if (res.status === 401) {
    throw new Error("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to report click: ${res.status} ${text}`);
  }
}

export async function fetchStage3Snapshot(sessionId?: string): Promise<{
  sessionId?: string;
  snapshot: Stage3Snapshot;
  responses?: Stage3Responses;
}> {
  ensureBackendAvailable();

  const query = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
  const res = await fetch(`${API_BASE}/api/v1/ad-test/stage3/snapshot${query}`, {
    method: "GET",
    headers: { ...getAuthHeaders() },
  });

  if (res.status === 401) {
    throw new Error("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to fetch stage3 snapshot: ${res.status} ${text}`);
  }

  return (await res.json()) as {
    sessionId?: string;
    snapshot: Stage3Snapshot;
    responses?: Stage3Responses;
  };
}

export async function completeAdTestStage(
  stage: TestStage,
  sessionId?: string
): Promise<void> {
  ensureBackendAvailable();

  const res = await fetch(`${API_BASE}/api/v1/ad-test/stage/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ stage, sessionId }),
  });

  if (res.status === 401) {
    throw new Error("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to complete ad test stage: ${res.status} ${text}`);
  }
}

export async function saveAdTestStageResult(
  payload: AdTestStageResultTransportPayload
): Promise<void> {
  ensureBackendAvailable();
  const token = getAuthTokenOrThrow();

  try {
    if (await trySaveAdTestResultOverWebSocket(token, payload)) {
      return;
    }
  } catch (error) {
    console.warn("[adTestApi] WebSocket save failed; retrying over HTTP.", error);
  }

  const res = await fetch(`${API_BASE}/api/v1/ad-test/result`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    throw new Error("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to save ad test result: ${res.status} ${text}`);
  }
}

export function warmAdTestStageResultTransport() {
  if (FRONTEND_ONLY) return;
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (token) {
    warmAdTestResultTransport(token);
  }
}

export function getAssessmentBankAssetUrl(
  battery: TestBattery,
  assetPath: string
) {
  const cleanPath = assetPath.replace(/^\/+/, "");
  return `${API_BASE}/api/v1/ad-test/banks/${encodeURIComponent(battery)}/assets/${cleanPath}`;
}

export type SaveDrawingStageResultPayload = {
  stage: TestStage;
  taskId: string;
  taskName: string;
  taskType: "trail-making" | "copy-drawing" | "clock-drawing";
  drawing: DrawingArtifactPayload;
  battery: TestBattery;
  promptText: string;
};

export async function saveDrawingStageResult(
  payload: SaveDrawingStageResultPayload
): Promise<void> {
  return saveAdTestStageResult({
    stage: payload.stage,
    track: "trackA",
    result: {
      battery: payload.battery,
      taskId: payload.taskId,
      taskName: payload.taskName,
      taskType: payload.taskType,
      promptText: payload.promptText,
      responseKind: "drawing",
      drawingArtifact: payload.drawing,
    },
  });
}

export async function uploadAudio(
  audio: Blob,
  stage: TestStage,
  signal?: AbortSignal
): Promise<void> {
  ensureBackendAvailable();

  const formData = new FormData();
  formData.append("audio", audio);
  formData.append("stage", String(stage));

  const res = await fetch(`${API_BASE}/api/v1/ad-test/audio`, {
    method: "POST",
    headers: { ...getAuthHeaders() },
    body: formData,
    signal,
  });

  if (res.status === 401) {
    throw new Error("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to upload audio: ${res.status} ${text}`);
  }
}

export async function submitAdTestAudioInBackground(payload: {
  audio: Blob;
  stage: TestStage;
  sessionId?: string;
  promptMode?: "screening" | "companion";
  systemPromptOverride?: string;
  interactionMode?: "serial_sevens";
  transcriptText?: string;
  transcriptSource?: "sauc_realtime";
  submissionMeta?: Record<string, unknown>;
  signal?: AbortSignal;
  segmentMeta?: Array<{
    segmentIndex: number;
    segmentStartAt: number;
    segmentEndAt: number | null;
    stopReason: string;
    isSystemInterrupted: boolean;
  }>;
}): Promise<void> {
  ensureBackendAvailable();

  const formData = new FormData();
  formData.append("audio", payload.audio, "recording.webm");
  formData.append("deviceLabel", "browser");
  formData.append("promptMode", payload.promptMode || "screening");
  formData.append("systemPromptOverride", payload.systemPromptOverride || "");
  formData.append("stage", String(payload.stage));
  if (payload.interactionMode) {
    formData.append("interactionMode", payload.interactionMode);
  }
  if (payload.transcriptSource) {
    formData.append("transcriptText", payload.transcriptText || "");
  } else if (payload.transcriptText) {
    formData.append("transcriptText", payload.transcriptText);
  }
  if (payload.transcriptSource) {
    formData.append("transcriptSource", payload.transcriptSource);
  }
  if (payload.submissionMeta) {
    formData.append("submissionMeta", JSON.stringify(payload.submissionMeta));
  }
  if (payload.segmentMeta) {
    formData.append("segmentMeta", JSON.stringify(payload.segmentMeta));
  }
  if (payload.sessionId) {
    formData.append("sessionId", payload.sessionId);
  }

  const res = await fetch(
    getStreamingHttpUrl(`${API_BASE}/api/v1/ad-test/audio/stream`),
    {
    method: "POST",
    headers: { ...getAuthHeaders() },
    body: formData,
    signal: payload.signal,
    }
  );

  if (res.status === 401) {
    throw new Error("Your session expired. Please log in again.");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to submit ad test audio in background: ${res.status} ${text}`);
  }

  await res.text();
}
