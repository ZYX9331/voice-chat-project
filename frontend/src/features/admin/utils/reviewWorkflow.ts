import type { AdminAdSessionDetail, AdminAdSessionMeta } from "@features/admin/api/adminApi";

export type ReviewDraftSnapshot = {
  findings: string;
  impression: string;
  recommendations: string;
  reviewer: string;
  doctorSignature: string;
  departmentSeal: string;
  signedDate: string;
  signedTime: string;
};

export type HospitalWorkflowActionType = "referral";

export type HospitalWorkflowQueueItem = {
  id: string;
  action: HospitalWorkflowActionType;
  integrationTarget: string;
  patientId: string;
  sessionId: string;
  createdAt: string;
  status: "queued";
  payload: Record<string, unknown>;
};

export type HistoryComparisonRow = {
  sessionId: string;
  title: string;
  startedAt?: string;
  updatedAt?: string;
  stage?: number;
  isActive?: boolean;
  audioUploadCount?: number;
  resultCount?: number;
};

export const REVIEW_PLATFORM_VERSION = "v2.1.0";
export const REVIEW_INTEGRATION_TARGET = "HIS/EMR Referral API";

const DRAFT_KEY_PREFIX = "screening-review-draft-";
const MANUAL_SCORE_KEY_PREFIX = "screening-review-manual-";
const HOSPITAL_QUEUE_KEY = "screening-review-hospital-queue";

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function createQueueId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `queue-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getReviewDraftStorageKey(sessionId: string) {
  return `${DRAFT_KEY_PREFIX}${sessionId}`;
}

export function getReviewManualScoreStorageKey(sessionId: string) {
  return `${MANUAL_SCORE_KEY_PREFIX}${sessionId}`;
}

export function loadReviewDraftSnapshot(sessionId: string) {
  const parsed = parseJson<Partial<ReviewDraftSnapshot> | { draft?: Partial<ReviewDraftSnapshot> }>(
    localStorage.getItem(getReviewDraftStorageKey(sessionId))
  );
  if (!parsed) return null;
  if ("draft" in parsed && parsed.draft) return parsed.draft;
  return parsed as Partial<ReviewDraftSnapshot>;
}

export function saveReviewDraftSnapshot(sessionId: string, draft: ReviewDraftSnapshot) {
  localStorage.setItem(getReviewDraftStorageKey(sessionId), JSON.stringify(draft));
}

export function loadReviewManualScores(sessionId: string) {
  const parsed = parseJson<Record<string, unknown>>(
    localStorage.getItem(getReviewManualScoreStorageKey(sessionId))
  );
  if (!parsed) return {};
  return Object.entries(parsed).reduce<Record<number, number>>((accumulator, [key, value]) => {
    const stage = Number(key);
    const score = Number(value);
    if (Number.isFinite(stage) && Number.isFinite(score)) {
      accumulator[stage] = score;
    }
    return accumulator;
  }, {});
}

export function saveReviewManualScores(sessionId: string, scores: Record<number, number>) {
  localStorage.setItem(getReviewManualScoreStorageKey(sessionId), JSON.stringify(scores));
}

export function formatWorkflowClock(value: Date) {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

export function buildReviewCaseCode(detail: AdminAdSessionDetail | null) {
  const explicitCode = String(detail?.screeningCode || "").trim();
  if (explicitCode) return explicitCode;
  if (!detail?.sessionId) return "-";
  const date = detail.startedAt ? new Date(detail.startedAt) : null;
  const validDate = date && !Number.isNaN(date.getTime()) ? date : null;
  const dateCode = validDate
    ? [
        validDate.getFullYear(),
        String(validDate.getMonth() + 1).padStart(2, "0"),
        String(validDate.getDate()).padStart(2, "0"),
      ].join("")
    : "00000000";
  const sessionSuffix = detail.sessionId.slice(-4).toUpperCase();
  return `MCA${dateCode}-${sessionSuffix}`;
}

export function buildReferralPayload(args: {
  detail: AdminAdSessionDetail;
  draft: ReviewDraftSnapshot;
  reviewerName: string;
  scoreSummary: string;
}) {
  const { detail, draft, reviewerName, scoreSummary } = args;
  return {
    caseCode: buildReviewCaseCode(detail),
    patientId: detail.patientId,
    sessionId: detail.sessionId,
    battery: detail.title || "MoCA 8.3 Mandarin",
    startedAt: detail.startedAt || null,
    reviewer: reviewerName || detail.operatorUserId || "",
    scoreSummary,
    findings: draft.findings,
    impression: draft.impression,
    recommendations: draft.recommendations,
    generatedAt: new Date().toISOString(),
  };
}

export function enqueueHospitalWorkflowAction(
  action: HospitalWorkflowActionType,
  detail: AdminAdSessionDetail,
  payload: Record<string, unknown>
) {
  const queue = parseJson<HospitalWorkflowQueueItem[]>(localStorage.getItem(HOSPITAL_QUEUE_KEY)) || [];
  const nextItem: HospitalWorkflowQueueItem = {
    id: createQueueId(),
    action,
    integrationTarget: REVIEW_INTEGRATION_TARGET,
    patientId: detail.patientId,
    sessionId: detail.sessionId,
    createdAt: new Date().toISOString(),
    status: "queued",
    payload,
  };
  queue.unshift(nextItem);
  localStorage.setItem(HOSPITAL_QUEUE_KEY, JSON.stringify(queue.slice(0, 50)));
  return nextItem;
}

export function buildHistoryComparisonRows(
  sessions: AdminAdSessionMeta[],
  patientId: string,
  currentSessionId: string
) {
  return sessions
    .filter((session) => session.patientId === patientId && session.sessionId !== currentSessionId)
    .sort((left, right) => {
      const leftTime = new Date(left.updatedAt || left.startedAt || 0).getTime();
      const rightTime = new Date(right.updatedAt || right.startedAt || 0).getTime();
      return rightTime - leftTime;
    })
    .map<HistoryComparisonRow>((session) => ({
      sessionId: session.sessionId,
      title: session.title || `筛查记录 ${session.sessionId}`,
      startedAt: session.startedAt,
      updatedAt: session.updatedAt,
      stage: session.stage,
      isActive: session.isActive,
      audioUploadCount: session.audioUploadCount,
      resultCount: session.resultCount,
    }));
}
