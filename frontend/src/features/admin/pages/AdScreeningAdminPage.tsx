import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  deleteAdminAdPatient,
  deleteAdminAdSession,
  exportAdminAdAudioZip,
  exportAdminAdPatientZip,
  fetchAdminAdPatients,
  fetchAdminAdSessionDetail,
  fetchAdminAdSessionReport,
  fetchAdminAdSessions,
  overrideAdminAdStageScore,
  setAdminAdReportLock,
  setAdminUnauthorizedHandler,
  type AdminAdPatient,
  type AdminAdSessionDetail,
  type AdminAdSessionMeta,
} from "@features/admin/api/adminApi";
import {
  formatStageScore,
  getMocaStageDrawingUrl,
  getMocaStageEvaluation,
  getMocaStageManualOverride,
  getMocaStageReferenceImageUrl,
  getMocaStageScore,
  getStageAnswer,
  getStageList,
  getStageQuestionDisplay,
  getStageResult,
  groupAudioUploadsByStage,
  groupStageConversationTurns,
  isMocaBattery,
} from "@features/admin/utils/adScreeningAdmin";
import {
  buildHistoryComparisonRows,
  buildReferralPayload,
  buildReviewCaseCode,
  enqueueHospitalWorkflowAction,
  formatWorkflowClock,
  loadReviewDraftSnapshot,
  loadReviewManualScores,
  REVIEW_INTEGRATION_TARGET,
  REVIEW_PLATFORM_VERSION,
  saveReviewDraftSnapshot,
  saveReviewManualScores,
  type ReviewDraftSnapshot,
} from "@features/admin/utils/reviewWorkflow";
import { formatMocaScore, getMocaReportState } from "@features/admin/utils/mocaReportState";
import { formatTimeLabel, resolveAudioUrl } from "@features/chat/utils/chatUtils";
import type { AuthUser } from "@features/auth/api/authApi";
import MocaAdminDrawingOverlay from "@features/admin/components/MocaAdminDrawingOverlay";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import "./AdScreeningAdminPage.css";

type AdScreeningAdminPageProps = {
  currentUser: AuthUser | null;
  onLogout?: () => void;
};

type WorklistFilter = "active" | "completed" | "all";
type ReviewTab = "overview" | "review" | "report";

type AdminFinalReport = {
  riskLevel?: string | null;
  summary?: string;
  confidence?: number;
  flags?: string[];
  scale?: {
    mocaExact?: {
      domainScores?: Record<string, unknown>;
      total_30?: number | null;
      totalWithEducation_30?: number | null;
      educationBonusApplied?: number;
      isMoCAExact?: boolean;
      gradingPendingStages?: number[];
    };
    mocaLike?: {
      domainScores?: Record<string, unknown>;
      estimatedTotal_30?: number;
      estimatedTotalWithEducation_30?: number;
      educationBonusApplied?: number;
    };
    mocaPartial?: {
      domainScores?: Record<string, unknown>;
      observedVisuospatialExecutive_5?: number;
      observedVisuospatialExecutiveMax_5?: number;
    };
  };
  mocaCoverage?: {
    covered?: string[];
    missing_or_weak?: string[];
    question_bank_improvements?: string[];
  };
};

type DomainScoreRow = {
  key: string;
  label: string;
  score: number | null;
  maxScore: number;
  status: "complete" | "pending";
};

type ReportDraft = ReviewDraftSnapshot;

type StageReviewRow = {
  stage: number;
  title: string;
  scoreLabel: string;
  score: number;
  maxScore: number;
  answer: string;
  drawingUrl: string | null;
  referenceImageUrl: string | null;
  uploads: NonNullable<AdminAdSessionDetail["audioUploads"]>;
  turns: ReturnType<typeof groupStageConversationTurns> extends Map<number, infer T>
    ? T
    : never;
  evaluation: ReturnType<typeof getMocaStageEvaluation>;
  result: Record<string, unknown> | null;
  manualOverride: ReturnType<typeof getMocaStageManualOverride>;
  failedCriteriaCount: number;
};

type PatientWorklistGroup = {
  patientId: string;
  patient: AdminAdPatient | null;
  sessions: AdminAdSessionMeta[];
  latestTime: number;
};

type ReviewConfidenceTone = "low" | "medium" | "high";
type OverviewPreviewKind = "audio" | "image";

type OverviewFlagCard = {
  key: string;
  title: string;
  transcript: string;
  note: string;
  confidenceTone: ReviewConfidenceTone;
  confidenceLabel: string;
  stage?: number;
  audioUrl?: string;
  previewKind?: OverviewPreviewKind;
  previewLabel?: string;
  responseImageUrl?: string;
  referenceImageUrl?: string;
  reviewItems?: string[];
};

type ReferencePreviewState = {
  title: string;
  subtitle: string;
  imageUrl: string;
};

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function JsonBlock({ value }: { value: unknown }) {
  return <pre className="review-admin-json">{JSON.stringify(value ?? {}, null, 2)}</pre>;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

function getSessionId(item: AdminAdSessionMeta) {
  return item.sessionId || "";
}

function toTitle(value: string | undefined, fallback: string) {
  const trimmed = (value || "").trim();
  return trimmed || fallback;
}

function getPatientDisplayName(patient: AdminAdPatient | null, fallbackPatientId: string) {
  const metadata = asRecord(patient?.latestMetadata);
  const name = String(metadata?.patientName || "").trim();
  return name || fallbackPatientId;
}

function getCompactLabel(value: string) {
  return value.replace(/\s*\/\s*/g, "/");
}

function toPercent(score: number | null, maxScore: number) {
  if (score === null) return 0;
  if (maxScore <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((score / maxScore) * 100)));
}

function supportsBackendScoreOverride(stage: number) {
  return stage >= 9 && stage <= 11;
}

function clampStageScore(value: number, maxScore: number, fallback: number) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(maxScore, Math.round(value)));
}

function getScoreTone(percent: number) {
  if (percent >= 85) return "good";
  if (percent >= 70) return "mild";
  if (percent >= 50) return "moderate";
  return "severe";
}

function getGenderLabel(value: unknown) {
  const normalized = String(value || "").toLowerCase();
  if (normalized === "male") return "男";
  if (normalized === "female") return "女";
  return normalized ? String(value) : "-";
}

function getBatteryLabel(detail: AdminAdSessionDetail | null) {
  if (isMocaBattery(detail)) return "MoCA 8.3 Mandarin";
  return "AD 语音筛查";
}

function formatConfidence(value: number | undefined) {
  if (typeof value !== "number" || Number.isNaN(value)) return "-";
  return `${Math.round(value * 100)}%`;
}

function formatHeaderClock(value: Date) {
  const pad = (part: number) => String(part).padStart(2, "0");
  return [
    value.getFullYear(),
    pad(value.getMonth() + 1),
    pad(value.getDate()),
  ].join("-") +
    ` ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

function formatReportDate(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
}

function formatDateInputValue(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatTimeInputValue(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getRadarPolygons(levelCount: number, center: number, radius: number, axisCount: number) {
  return Array.from({ length: levelCount }, (_, levelIndex) => {
    const currentRadius = (radius / levelCount) * (levelIndex + 1);
    return Array.from({ length: axisCount }, (_, axisIndex) => {
      const angle = -Math.PI / 2 + (Math.PI * 2 * axisIndex) / axisCount;
      const x = center + Math.cos(angle) * currentRadius;
      const y = center + Math.sin(angle) * currentRadius;
      return `${x},${y}`;
    }).join(" ");
  });
}

function getRadarDataPolygon(rows: DomainScoreRow[], center: number, radius: number) {
  if (rows.length === 0) return "";
  return rows
    .map((row, index) => {
      const axisRadius = (toPercent(row.score, row.maxScore) / 100) * radius;
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / rows.length;
      const x = center + Math.cos(angle) * axisRadius;
      const y = center + Math.sin(angle) * axisRadius;
      return `${x},${y}`;
    })
    .join(" ");
}

function getRadarLabelPosition(
  index: number,
  axisCount: number,
  center: number,
  radius: number
): { x: number; y: number; anchor: "start" | "middle" | "end" } {
  const angle = -Math.PI / 2 + (Math.PI * 2 * index) / axisCount;
  const x = center + Math.cos(angle) * (radius + 24);
  const y = center + Math.sin(angle) * (radius + 24);
  const anchor: "start" | "middle" | "end" =
    Math.abs(x - center) < 12 ? "middle" : x > center ? "start" : "end";
  return {
    x,
    y,
    anchor,
  };
}

void getRadarLabelPosition;

function getReviewPriorityTone(row: StageReviewRow): ReviewConfidenceTone {
  if (row.scoreLabel.includes("未作答")) return "low";
  if (row.failedCriteriaCount >= 2) return "low";
  if (row.failedCriteriaCount === 1) return "medium";
  return "high";
}

function getReviewPriorityLabel(tone: ReviewConfidenceTone) {
  if (tone === "low") return "低置信";
  if (tone === "medium") return "中置信";
  return "高置信";
}

function getStagePrimaryTranscript(row: StageReviewRow) {
  const answer = row.answer.trim();
  if (answer) return answer;
  const turnText = row.turns
    .map((turn) => turn.userText.trim())
    .find((item) => item.length > 0);
  if (turnText) return turnText;
  const uploadTranscript = row.uploads
    .map((upload) => String(upload.transcript || "").trim())
    .find((item) => item.length > 0);
  return uploadTranscript || "未作答";
}

function getStagePrimaryAudioUrl(row: StageReviewRow) {
  const turnAudio = row.turns.find((turn) => turn.userAudioUrl)?.userAudioUrl;
  if (turnAudio) return turnAudio;
  const upload = row.uploads.find((item) => item.playbackUrl || item.publicUrl);
  return upload?.playbackUrl || upload?.publicUrl || "";
}

function getStageReviewNote(row: StageReviewRow) {
  const failedCriterion = row.evaluation?.criteria.find((item) => !item.passed);
  if (failedCriterion) {
    return failedCriterion.detail
      ? `${failedCriterion.label}：${failedCriterion.detail}`
      : failedCriterion.label;
  }
  if (row.evaluation?.summary) return row.evaluation.summary;
  return row.scoreLabel || "建议人工复核该条作答。";
}

function getStageReviewItems(row: StageReviewRow) {
  const failedItems =
    row.evaluation?.criteria.filter((item) => !item.passed).map((item) => item.label) || [];
  if (failedItems.length > 0) return failedItems;
  return row.evaluation?.criteria.map((item) => item.label) || [];
}

function getOverallInterpretation(score: number) {
  if (score >= 26) return "正常";
  if (score >= 22) return "轻度异常（MCI）";
  if (score >= 18) return "中度异常";
  return "重度异常（痴呆）";
}

function getOverallRiskSummary(score: number) {
  if (score >= 26) return "总体表现处于常模范围。";
  if (score >= 22) return "提示轻度认知异常倾向。";
  if (score >= 18) return "提示中度认知受损风险。";
  return "提示重度认知受损风险，建议尽快进一步评估。";
}

function buildDomainScoreRows(finalReport: AdminFinalReport | null): DomainScoreRow[] {
  const exact = asRecord(finalReport?.scale?.mocaExact?.domainScores);
  const like = asRecord(finalReport?.scale?.mocaLike?.domainScores);
  const partial = asRecord(finalReport?.scale?.mocaPartial?.domainScores);
  const reportState = getMocaReportState(finalReport);

  const exactConfig: Array<[string, string, number]> = [
    ["visuospatialExecutive_5", "视空间 / 执行", 5],
    ["naming_3", "命名", 3],
    ["attention_6", "注意 / 计算", 6],
    ["language_3", "语言", 3],
    ["abstraction_2", "抽象思维", 2],
    ["delayedRecall_5", "延迟回忆", 5],
    ["orientation_6", "定向力", 6],
  ];

  if (exact) {
    return exactConfig.map(([key, label, maxScore]) => ({
      key,
      label,
      score:
        reportState.isPending && key === "abstraction_2"
          ? null
          : typeof exact[key] === "number"
            ? exact[key]
            : 0,
      maxScore,
      status: reportState.isPending && key === "abstraction_2" ? "pending" : "complete",
    }));
  }

  if (like) {
    return exactConfig.map(([key, label, maxScore]) => ({
      key,
      label,
      score: Number(like[key] || 0),
      maxScore,
      status: "complete",
    }));
  }

  if (partial) {
    const partialConfig: Array<[string, string, number]> = [
      ["trail_making_1", "交替连线", 1],
      ["bed_copy_1", "复制床图", 1],
      ["clock_outline_1", "时钟轮廓", 1],
      ["clock_numbers_1", "时钟数字", 1],
      ["clock_hands_1", "时钟指针", 1],
    ];
    return partialConfig.map(([key, label, maxScore]) => ({
      key,
      label,
      score: Number(partial[key] || 0),
      maxScore,
      status: "complete",
    }));
  }

  return [];
}

function buildDefaultDraft(
  detail: AdminAdSessionDetail | null,
  finalReport: AdminFinalReport | null,
  domainRows: DomainScoreRow[]
): ReportDraft {
  const summary = (finalReport?.summary || "").trim();
  const flags = Array.isArray(finalReport?.flags) ? finalReport.flags : [];
  const domainSummary = domainRows
    .map((row) => `${row.label} ${row.score}/${row.maxScore}`)
    .join("；");
  const weakItems = flags.length > 0 ? flags.join("；") : "暂无自动标记重点。";
  return {
    findings: [
      summary || "本次筛查已生成自动评分结果。",
      domainSummary ? `分域概览：${domainSummary}。` : "",
      `重点关注：${weakItems}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    impression: summary || "建议结合临床症状、病史与量表原始作答综合判断。",
    recommendations:
      "1. 结合原始音频、转写与逐题评分做人工复核。\n2. 与病史、教育年限和临床主诉联合解读。\n3. 如有需要，安排复测或补充神经心理评估。",
    reviewer: detail?.operatorUserId || "",
    doctorSignature: "",
    departmentSeal: "",
    signedDate: "",
    signedTime: "",
  };
}

function buildStructuredReportDraft(
  detail: AdminAdSessionDetail | null,
  finalReport: AdminFinalReport | null,
  domainRows: DomainScoreRow[]
): ReportDraft {
  const reportState = getMocaReportState(finalReport);
  if (reportState.isPending) {
    const signatureBaseTime = detail?.updatedAt || detail?.startedAt || new Date().toISOString();
    return {
      findings: "第 9 题抽象思维正在后台评分，MoCA 总分与教育加分后总分待定。",
      impression: "自动评分尚未完成，暂不生成认知风险结论。",
      recommendations: "待第 9 题评分完成后，再生成临床解读与转介建议。",
      reviewer: detail?.operatorUserId || "",
      doctorSignature: "",
      departmentSeal: "",
      signedDate: formatDateInputValue(signatureBaseTime),
      signedTime: formatTimeInputValue(signatureBaseTime),
    };
  }
  const summary = (finalReport?.summary || "").trim();
  const flags = Array.isArray(finalReport?.flags) ? finalReport.flags : [];
  const exact = finalReport?.scale?.mocaExact;
  const like = finalReport?.scale?.mocaLike;
  const autoScore =
    exact?.totalWithEducation_30 ??
    exact?.total_30 ??
    like?.estimatedTotalWithEducation_30 ??
    like?.estimatedTotal_30 ??
    0;
  const educationYears = Number(asRecord(detail?.metadata)?.educationYears || 0);
  const weakRows = [...domainRows]
    .sort(
      (left, right) =>
        (left.score ?? Number.POSITIVE_INFINITY) / left.maxScore -
        (right.score ?? Number.POSITIVE_INFINITY) / right.maxScore
    )
    .slice(0, 3);
  const weakSummary = weakRows
    .map((row) => `【${row.label}】${row.score}/${row.maxScore}分`)
    .join("，");
  const recommendationLines =
    autoScore >= 26
      ? [
          "1. 建议结合临床主诉与日常功能持续随访，必要时 6-12 个月后复测 MoCA。",
          "2. 若家属仍报告进行性遗忘或执行功能下降，建议补充神经心理评估。",
          "3. 建议继续进行运动、睡眠及心血管危险因素管理。",
        ]
      : autoScore >= 22
        ? [
            "1. 建议转诊记忆门诊或神经心理专科，完善 MMSE、CDR、ADL 等量表评估。",
            "2. 建议结合病史完善头颅 MRI 及可逆性认知减退相关实验室检查。",
            "3. 建议 3-6 个月内复测 MoCA，观察认知变化趋势。",
          ]
        : [
            "1. 建议尽快转诊记忆门诊/神经内科，完善系统性神经心理评估。",
            "2. 建议结合影像学与实验室检查排查阿尔茨海默病及其他器质性病因。",
            "3. 建议同步评估日常生活能力与照护需求，并安排较短间隔复诊复测。",
          ];
  const impression =
    summary ||
    `认知测评提示存在多认知域受损，其中以${
      weakRows[0]?.label || "记忆与执行功能"
    }表现相对较弱，整体分层为${getOverallInterpretation(autoScore)}。建议结合病史、功能状态及原始作答综合判断。`;
  const signatureBaseTime = detail?.updatedAt || detail?.startedAt || new Date().toISOString();

  return {
    findings: [
      `该患者 MoCA 总分 ${autoScore}/30，${educationYears > 0 && educationYears <= 12 ? "适用教育年限加分规则。" : "未触发教育年限加分规则。"}`,
      weakSummary ? `各认知域评分结果如下：${weakSummary}。` : "",
      `综合系统提示：${summary || getOverallRiskSummary(autoScore)}`,
      flags.length > 0 ? `AI 核查提示：${flags.join("；")}` : "AI 核查提示：暂无额外 AI 核查提醒。",
    ]
      .filter(Boolean)
      .join("\n\n"),
    impression,
    recommendations: recommendationLines.join("\n"),
    reviewer: detail?.operatorUserId || "",
    doctorSignature: "",
    departmentSeal: "",
    signedDate: formatDateInputValue(signatureBaseTime),
    signedTime: formatTimeInputValue(signatureBaseTime),
  };
}

void buildDefaultDraft;

export default function AdScreeningAdminPage({
  currentUser,
  onLogout,
}: AdScreeningAdminPageProps) {
  const navigate = useNavigate();
  const { coarsePointer, isFullscreen, isFullscreenSupported, toggleFullscreen } =
    useCompatibility();

  const [patients, setPatients] = useState<AdminAdPatient[]>([]);
  const [sessions, setSessions] = useState<AdminAdSessionMeta[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [detail, setDetail] = useState<AdminAdSessionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reportDownloading, setReportDownloading] = useState(false);
  const [audioExporting, setAudioExporting] = useState(false);
  const [patientMenuOpenFor, setPatientMenuOpenFor] = useState("");
  const [sessionMenuOpenFor, setSessionMenuOpenFor] = useState("");
  const [expandedPatientIds, setExpandedPatientIds] = useState<string[]>([]);
  const [manualStageScores, setManualStageScores] = useState<Record<number, number>>({});
  const [manualScoreReasons, setManualScoreReasons] = useState<Record<number, string>>({});
  const [savingManualScoreStage, setSavingManualScoreStage] = useState<number | null>(null);
  const [savingReportLock, setSavingReportLock] = useState(false);
  const [activeTab, setActiveTab] = useState<ReviewTab>("overview");
  const [worklistFilter, setWorklistFilter] = useState<WorklistFilter>("all");
  const [reportDraft, setReportDraft] = useState<ReportDraft>({
    findings: "",
    impression: "",
    recommendations: "",
    reviewer: "",
    doctorSignature: "",
    departmentSeal: "",
    signedDate: "",
    signedTime: "",
  });
  const [headerClock, setHeaderClock] = useState(() => new Date());
  const [historyCompareOpen, setHistoryCompareOpen] = useState(false);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<Date | null>(null);
  const [statusMessage, setStatusMessage] = useState("系统正常");
  const [error, setError] = useState("");
  const [expandedReferenceKey, setExpandedReferenceKey] = useState("");
  const [referencePreview, setReferencePreview] = useState<ReferencePreviewState | null>(null);
  const stageSectionRefs = useRef<Record<number, HTMLElement | null>>({});

  const closeMenus = useCallback(() => {
    setPatientMenuOpenFor("");
    setSessionMenuOpenFor("");
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [patientData, sessionData] = await Promise.all([
        fetchAdminAdPatients(),
        fetchAdminAdSessions(),
      ]);
      setPatients(patientData.items || []);
      setSessions(sessionData.items || []);
      const firstSessionId = sessionData.items?.[0]?.sessionId || "";
      const firstPatientId =
        sessionData.items?.[0]?.patientId || patientData.items?.[0]?.patientId || "";
      setSelectedPatientId((current) => current || firstPatientId);
      setSelectedSessionId((current) => current || firstSessionId);
    } catch (loadError: unknown) {
      setError(getErrorMessage(loadError, "筛查后台数据加载失败。"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (currentUser?.role !== "admin") return;
    void loadData();
  }, [currentUser?.role, loadData]);

  useEffect(() => {
    setAdminUnauthorizedHandler(() => {
      onLogout?.();
      navigate("/companion");
    });
    return () => setAdminUnauthorizedHandler(null);
  }, [navigate, onLogout]);

  useEffect(() => {
    window.addEventListener("click", closeMenus);
    return () => window.removeEventListener("click", closeMenus);
  }, [closeMenus]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setHeaderClock(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const sortedSessions = useMemo(() => {
    return [...sessions].sort((left, right) => {
      const leftTime = new Date(left.updatedAt || left.startedAt || 0).getTime();
      const rightTime = new Date(right.updatedAt || right.startedAt || 0).getTime();
      return rightTime - leftTime;
    });
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    if (worklistFilter === "all") return sortedSessions;
    if (worklistFilter === "active") {
      return sortedSessions.filter((item) => Boolean(item.isActive));
    }
    return sortedSessions.filter((item) => !item.isActive);
  }, [sortedSessions, worklistFilter]);

  const patientWorklistGroups = useMemo<PatientWorklistGroup[]>(() => {
    const groups = new Map<string, PatientWorklistGroup>();
    filteredSessions.forEach((session) => {
      const current = groups.get(session.patientId);
      const sessionTime = new Date(session.updatedAt || session.startedAt || 0).getTime();
      if (current) {
        current.sessions.push(session);
        current.latestTime = Math.max(current.latestTime, sessionTime);
        return;
      }
      groups.set(session.patientId, {
        patientId: session.patientId,
        patient: patients.find((item) => item.patientId === session.patientId) || null,
        sessions: [session],
        latestTime: sessionTime,
      });
    });
    return [...groups.values()].sort((left, right) => right.latestTime - left.latestTime);
  }, [filteredSessions, patients]);

  const selectedPatient = useMemo(() => {
    const patientId = detail?.patientId || selectedPatientId;
    return patients.find((item) => item.patientId === patientId) || null;
  }, [detail?.patientId, patients, selectedPatientId]);

  const uploadsByStage = useMemo(() => groupAudioUploadsByStage(detail), [detail]);
  const stageConversationTurns = useMemo(
    () => groupStageConversationTurns(detail),
    [detail]
  );
  const isMocaSession = useMemo(() => isMocaBattery(detail), [detail]);
  const stageList = useMemo(() => getStageList(detail), [detail]);
  const finalReport = (detail?.results?.finalReport || null) as AdminFinalReport | null;
  const mocaReportState = useMemo(() => getMocaReportState(finalReport), [finalReport]);
  const isMocaReportPending = mocaReportState.isPending;
  const domainRows = useMemo(() => buildDomainScoreRows(finalReport), [finalReport]);
  const metadataRecord = useMemo(() => asRecord(detail?.metadata), [detail?.metadata]);
  const reportLock = useMemo(
    () => asRecord(asRecord(detail?.results)?.reportLock),
    [detail?.results]
  );
  const isReportLocked = Boolean(reportLock?.locked);
  const localManualOverrideCount = useMemo(
    () =>
      Object.keys(manualStageScores).filter((key) => {
        return Number.isFinite(Number(key));
      }).length,
    [manualStageScores]
  );
  const backendManualOverrideCount = useMemo(
    () => stageList.filter((stage) => Boolean(getMocaStageManualOverride(detail, stage))).length,
    [detail, stageList]
  );
  const manualOverrideCount = localManualOverrideCount + backendManualOverrideCount;

  const automaticTotal = useMemo(() => {
    const exact = finalReport?.scale?.mocaExact;
    const like = finalReport?.scale?.mocaLike;
    const partial = finalReport?.scale?.mocaPartial;
    if (isMocaReportPending) return null;
    if (typeof exact?.totalWithEducation_30 === "number") {
      return { score: exact.totalWithEducation_30, maxScore: 30, label: "MoCA 总分" };
    }
    if (typeof exact?.total_30 === "number") {
      return { score: exact.total_30, maxScore: 30, label: "MoCA 总分" };
    }
    if (typeof like?.estimatedTotalWithEducation_30 === "number") {
      return {
        score: like.estimatedTotalWithEducation_30,
        maxScore: 30,
        label: "估算总分",
      };
    }
    if (typeof like?.estimatedTotal_30 === "number") {
      return { score: like.estimatedTotal_30, maxScore: 30, label: "估算总分" };
    }
    if (typeof partial?.observedVisuospatialExecutive_5 === "number") {
      return {
        score: partial.observedVisuospatialExecutive_5,
        maxScore: partial.observedVisuospatialExecutiveMax_5 || 5,
        label: "前三题得分",
      };
    }
    return null;
  }, [finalReport, isMocaReportPending]);

  const manualTotal = useMemo(() => {
    if (!isMocaSession) return 0;
    return stageList.reduce((sum, stage) => {
      const base = getMocaStageScore(detail, stage);
      return sum + (manualStageScores[stage] ?? base.score);
    }, 0);
  }, [detail, isMocaSession, manualStageScores, stageList]);

  const reportTotalScore = useMemo(() => {
    if (localManualOverrideCount > 0) return manualTotal;
    return automaticTotal?.score ?? null;
  }, [automaticTotal?.score, localManualOverrideCount, manualTotal]);

  const reportMaxScore = automaticTotal?.maxScore || 30;
  const reportInterpretation = useMemo(
    () =>
      reportTotalScore === null
        ? "待第 9 题评分完成"
        : getOverallInterpretation(reportTotalScore),
    [reportTotalScore]
  );
  const automaticTotalLabel = isMocaReportPending
    ? "待定"
    : automaticTotal
      ? `${automaticTotal.score} / ${automaticTotal.maxScore}`
      : "-";
  const reportTotalLabel =
    reportTotalScore === null ? "待定" : `${reportTotalScore} / ${reportMaxScore}`;
  const patientEducationLabel = useMemo(() => {
    const years = String(metadataRecord?.educationYears || "").trim();
    return years ? `${years}年` : "-";
  }, [metadataRecord?.educationYears]);
  const patientGenderAgeLabel = useMemo(() => {
    const gender = getGenderLabel(metadataRecord?.gender);
    const age = String(metadataRecord?.age || metadataRecord?.patientAge || "").trim();
    return age ? `${gender} / ${age}岁` : gender;
  }, [metadataRecord?.age, metadataRecord?.gender, metadataRecord?.patientAge]);
  const selectedSessionIndex = useMemo(
    () => sortedSessions.findIndex((item) => item.sessionId === selectedSessionId),
    [selectedSessionId, sortedSessions]
  );
  const previousSessionId =
    selectedSessionIndex >= 0 ? sortedSessions[selectedSessionIndex + 1]?.sessionId || "" : "";
  const nextSessionId =
    selectedSessionIndex > 0 ? sortedSessions[selectedSessionIndex - 1]?.sessionId || "" : "";

  const stageRows = useMemo<StageReviewRow[]>(() => {
    return stageList.map((stage) => {
      const uploads = uploadsByStage.get(stage) || [];
      const evaluation = getMocaStageEvaluation(detail, stage);
      const failedCriteriaCount = evaluation
        ? evaluation.criteria.filter((item) => !item.passed).length
        : 0;
      const baseScore = getMocaStageScore(detail, stage);
      return {
        stage,
        title: getStageQuestionDisplay(detail, stage),
        scoreLabel: formatStageScore(stage, detail, uploads.length > 0),
        score: baseScore.score,
        maxScore: baseScore.maxScore,
        answer: getStageAnswer(detail, uploadsByStage, stage),
        drawingUrl: getMocaStageDrawingUrl(detail, stage),
        referenceImageUrl: getMocaStageReferenceImageUrl(detail, stage),
        uploads,
        turns: stageConversationTurns.get(stage) || [],
        evaluation,
        result: getStageResult(detail, stage),
        manualOverride: getMocaStageManualOverride(detail, stage),
        failedCriteriaCount,
      };
    });
  }, [detail, stageConversationTurns, stageList, uploadsByStage]);

  const reviewFlags = useMemo(() => {
    const stageFlags = stageRows
      .filter((row) => row.failedCriteriaCount > 0 || row.scoreLabel.includes("未作答"))
      .map((row) => ({
        key: `stage-${row.stage}`,
        title: row.title,
        note:
          row.failedCriteriaCount > 0
            ? `有 ${row.failedCriteriaCount} 条自动判定条件未通过。`
            : row.scoreLabel,
      }));
    const reportFlags = (finalReport?.flags || []).map((item, index) => ({
      key: `report-${index}`,
      title: `自动提示 ${index + 1}`,
      note: item,
    }));
    return [...reportFlags, ...stageFlags].slice(0, 8);
  }, [finalReport?.flags, stageRows]);

  const weakestDomainRow = useMemo(() => {
    const scoredRows = domainRows.filter((row) => row.score !== null);
    if (scoredRows.length === 0) return null;
    return [...scoredRows].sort((left, right) => {
      if (left.score === null || right.score === null) return 0;
      return left.score / left.maxScore - right.score / right.maxScore;
    })[0] || null;
  }, [domainRows]);

  /*
  const overviewFlagCards = useMemo<OverviewFlagCard[]>(() => {
    const stageCards = stageRows
      .filter((row) => row.failedCriteriaCount > 0 || row.scoreLabel.includes("鏈綔绛?))
      .map((row) => {
        const confidenceTone = getReviewPriorityTone(row);
        return {
          key: `stage-card-${row.stage}`,
          title: `闃舵 ${row.stage} 路 ${toTitle(row.title, `闃舵 ${row.stage}`)}`,
          transcript: getStagePrimaryTranscript(row),
          note: getStageReviewNote(row),
          confidenceTone,
          confidenceLabel: getReviewPriorityLabel(confidenceTone),
          stage: row.stage,
          audioUrl: getStagePrimaryAudioUrl(row),
        };
      });
    const reportCards = (finalReport?.flags || []).map((item, index) => ({
      key: `report-card-${index}`,
      title: `AI 鑷姩鎻愮ず ${index + 1}`,
      transcript:
        finalReport?.summary ||
        reportDraft.findings ||
        "璇ョ敤渚嬪凡鐢熸垚鑷姩鎻愮ず锛岃缁撳悎鍘熷浣滅瓟鏍稿銆?,
      note: item,
      confidenceTone: "low" as const,
      confidenceLabel: "浣庣疆淇?,
    }));
    return [...stageCards, ...reportCards].slice(0, 6);
  }, [finalReport?.flags, finalReport?.summary, reportDraft.findings, stageRows]);

  const radarRows = useMemo(
    () => (isMocaReportPending ? [] : domainRows.slice(0, 7)),
    [domainRows, isMocaReportPending]
  );
  const radarPolygons = useMemo(
    () => getRadarPolygons(4, 150, 98, radarRows.length || 7),
    [radarRows.length]
  );
  const radarDataPolygon = useMemo(
    () => getRadarDataPolygon(radarRows, 150, 98),
    [radarRows]
  );
  const interpretationCopy = useMemo(() => {
    const weakRows = [...domainRows]
      .sort((left, right) => left.score / left.maxScore - right.score / right.maxScore)
      .slice(0, 2);
    const weakSummary = weakRows
      .map((row) => `${getCompactLabel(row.label)}锛?{row.score}/${row.maxScore}锛?`)
      .join("銆?);
    const educationYears = String(metadataRecord?.educationYears || "").trim();
    const educationText = educationYears ? `鍙楁暀鑲插勾闄?${educationYears} 骞?` : "鏁欒偛骞撮檺鏈褰?;
    if (finalReport?.summary) {
      return `${finalReport.summary}${weakSummary ? `鐩稿杈冨急鐨勮鐭ュ煙涓昏涓猴細${weakSummary}銆?` : ""}${educationText}锛屽綋鍓嶆€诲垎 ${reportTotalScore}/${reportMaxScore}锛屽綋鍓嶅垽璇讳负${reportInterpretation}銆?`;
    }
    return `${educationText}锛屽綋鍓嶆€诲垎 ${reportTotalScore}/${reportMaxScore}锛屽綋鍓嶅垽璇讳负${reportInterpretation}銆?${getOverallRiskSummary(reportTotalScore)}`;
  }, [
    domainRows,
    finalReport?.summary,
    metadataRecord?.educationYears,
    reportInterpretation,
    reportMaxScore,
    reportTotalScore,
  ]);

  void weakestDomainRow;
  void overviewFlagCards;
  void radarPolygons;
  void radarDataPolygon;
  void interpretationCopy;

  */
  const overviewFlagCards = useMemo<OverviewFlagCard[]>(() => {
    const stageCards = stageRows
      .filter((row) => row.failedCriteriaCount > 0 || row.scoreLabel.includes("未作答"))
      .map((row) => {
        const confidenceTone = getReviewPriorityTone(row);
        const responseImageUrl = row.drawingUrl || undefined;
        return {
          key: `stage-card-${row.stage}`,
          title: `Stage ${row.stage} · ${toTitle(row.title, `Stage ${row.stage}`)}`,
          transcript: getStagePrimaryTranscript(row),
          note: getStageReviewNote(row),
          confidenceTone,
          confidenceLabel: getReviewPriorityLabel(confidenceTone),
          stage: row.stage,
          audioUrl: getStagePrimaryAudioUrl(row),
          previewKind: responseImageUrl ? ("image" as const) : ("audio" as const),
          previewLabel: responseImageUrl ? "查看作答" : "播放原音",
          responseImageUrl,
          referenceImageUrl: getMocaStageReferenceImageUrl(detail, row.stage) || undefined,
          reviewItems: getStageReviewItems(row),
        };
      });
    const reportCards = (finalReport?.flags || []).map((item, index) => ({
      key: `report-card-${index}`,
      title: `AI 提示 ${index + 1}`,
      transcript:
        finalReport?.summary ||
        reportDraft.findings ||
        "系统已生成自动核查提示，请结合原始作答进行复核。",
      note: item,
      confidenceTone: "low" as const,
      confidenceLabel: "低置信",
    }));
    return [...stageCards, ...reportCards].slice(0, 6);
  }, [detail, finalReport?.flags, finalReport?.summary, reportDraft.findings, stageRows]);

  const radarRows = useMemo(() => domainRows.slice(0, 7), [domainRows]);
  const radarPolygons = useMemo(
    () => getRadarPolygons(4, 150, 98, radarRows.length || 7),
    [radarRows.length]
  );
  const radarDataPolygon = useMemo(
    () => getRadarDataPolygon(radarRows, 150, 98),
    [radarRows]
  );
  const interpretationCopy = useMemo(() => {
    if (reportTotalScore === null) {
      return "第 9 题抽象思维正在后台评分，总分与风险解读待定。";
    }
    const weakRows = [...domainRows]
      .filter((row) => row.score !== null)
      .sort(
        (left, right) =>
          (left.score ?? Number.POSITIVE_INFINITY) / left.maxScore -
          (right.score ?? Number.POSITIVE_INFINITY) / right.maxScore
      )
      .slice(0, 2);
    const weakSummary = weakRows
      .map((row) => `${getCompactLabel(row.label)} ${row.score}/${row.maxScore}`)
      .join("、");
    const educationYears = String(metadataRecord?.educationYears || "").trim();
    const educationText = educationYears
      ? `受教育年限 ${educationYears} 年。`
      : "受教育年限缺失。";
    if (finalReport?.summary) {
      return `${finalReport.summary}${weakSummary ? ` 薄弱分域：${weakSummary}。` : " "}${educationText}当前得分 ${reportTotalScore}/${reportMaxScore}，判定为${reportInterpretation}。`;
    }
    return `${educationText}当前得分 ${reportTotalScore}/${reportMaxScore}，判定为${reportInterpretation}。${getOverallRiskSummary(reportTotalScore)}`;
  }, [
    domainRows,
    finalReport?.summary,
    metadataRecord?.educationYears,
    reportInterpretation,
    reportMaxScore,
    reportTotalScore,
  ]);

  const pendingStageRow = useMemo(
    () =>
      stageRows.find((row) => {
        return row.failedCriteriaCount > 0 || row.scoreLabel.includes("鏈綔绛?");
      }) || null,
    [stageRows]
  );

  const historyComparisonRows = useMemo(
    () =>
      buildHistoryComparisonRows(
        sessions,
        detail?.patientId || selectedPatientId,
        detail?.sessionId || selectedSessionId
      ),
    [detail?.patientId, detail?.sessionId, selectedPatientId, selectedSessionId, sessions]
  );

  useEffect(() => {
    setManualStageScores({});
    setManualScoreReasons({});
  }, [selectedSessionId]);

  useEffect(() => {
    setExpandedReferenceKey("");
    setReferencePreview(null);
  }, [selectedSessionId]);

  useEffect(() => {
    if (!detail) return;
    const saved = loadReviewDraftSnapshot(detail.sessionId);
    if (saved) {
      setReportDraft({
        findings: saved.findings || "",
        impression: saved.impression || "",
        recommendations: saved.recommendations || "",
        reviewer: saved.reviewer || detail.operatorUserId || "",
        doctorSignature: saved.doctorSignature || "",
        departmentSeal: saved.departmentSeal || "",
        signedDate:
          saved.signedDate ||
          formatDateInputValue(detail.updatedAt || detail.startedAt || new Date().toISOString()),
        signedTime:
          saved.signedTime ||
          formatTimeInputValue(detail.updatedAt || detail.startedAt || new Date().toISOString()),
      });
      return;
    }
    setReportDraft(buildStructuredReportDraft(detail, finalReport, domainRows));
  }, [detail, detail?.operatorUserId, detail?.sessionId, domainRows, finalReport]);

  useEffect(() => {
    if (!detail?.sessionId) return;
    setManualStageScores(loadReviewManualScores(detail.sessionId));
  }, [detail?.sessionId]);

  const openSession = useCallback(async (sessionId: string) => {
    if (!sessionId) return;
    const targetSession = sessions.find((item) => item.sessionId === sessionId);
    if (targetSession?.patientId) {
      setSelectedPatientId(targetSession.patientId);
    }
    setSelectedSessionId(sessionId);
    setDetail(null);
    setDetailLoading(true);
    setError("");
    try {
      setDetail(await fetchAdminAdSessionDetail(sessionId));
      setStatusMessage("已加载筛查详情");
    } catch (loadError: unknown) {
      setError(getErrorMessage(loadError, "筛查记录详情加载失败。"));
    } finally {
      setDetailLoading(false);
    }
  }, [sessions]);

  useEffect(() => {
    if (selectedSessionId || sortedSessions.length === 0) return;
    void openSession(sortedSessions[0].sessionId);
  }, [openSession, selectedSessionId, sortedSessions]);

  useEffect(() => {
    const activePatientId = detail?.patientId || selectedPatientId;
    if (!activePatientId) return;
    setExpandedPatientIds((current) =>
      current.includes(activePatientId) ? current : [activePatientId, ...current]
    );
  }, [detail?.patientId, selectedPatientId]);

  const downloadSelectedReport = useCallback(async () => {
    if (!selectedSessionId || reportDownloading) return;
    setReportDownloading(true);
    setError("");
    try {
      const report = await fetchAdminAdSessionReport(selectedSessionId);
      const filename = `ad-screening-report-${report.patientId || "unknown"}-${selectedSessionId}.json`;
      downloadBlob(
        new Blob([JSON.stringify(report, null, 2)], {
          type: "application/json;charset=utf-8",
        }),
        filename
      );
      setStatusMessage("已导出当前报告");
    } catch (downloadError: unknown) {
      setError(getErrorMessage(downloadError, "筛查报告导出失败。"));
    } finally {
      setReportDownloading(false);
    }
  }, [reportDownloading, selectedSessionId]);

  const exportAllAudio = useCallback(async () => {
    if (audioExporting) return;
    setAudioExporting(true);
    setError("");
    try {
      const { blob, filename } = await exportAdminAdAudioZip();
      downloadBlob(blob, filename);
      setStatusMessage("已导出全部录音");
    } catch (exportError: unknown) {
      setError(getErrorMessage(exportError, "录音数据导出失败。"));
    } finally {
      setAudioExporting(false);
    }
  }, [audioExporting]);

  const exportPatient = useCallback(async (patientId: string) => {
    if (!patientId) return;
    setError("");
    try {
      const { blob, filename } = await exportAdminAdPatientZip(patientId);
      downloadBlob(blob, filename);
      setStatusMessage(`已导出患者 ${patientId}`);
    } catch (exportError: unknown) {
      setError(getErrorMessage(exportError, "患者导出失败。"));
    } finally {
      setPatientMenuOpenFor("");
    }
  }, []);

  const exportSession = useCallback(
    async (sessionId: string) => {
      setError("");
      try {
        const report = await fetchAdminAdSessionReport(sessionId);
        const filename = `ad-screening-report-${detail?.patientId || "unknown"}-${sessionId}.json`;
        downloadBlob(
          new Blob([JSON.stringify(report, null, 2)], {
            type: "application/json;charset=utf-8",
          }),
          filename
        );
        setStatusMessage(`已导出记录 ${sessionId}`);
      } catch (exportError: unknown) {
        setError(getErrorMessage(exportError, "筛查记录导出失败。"));
      } finally {
        setSessionMenuOpenFor("");
      }
    },
    [detail?.patientId]
  );

  const removePatient = useCallback(
    async (patientId: string) => {
      if (!patientId) return;
      if (!window.confirm(`确认删除患者 ${patientId} 及其全部筛查记录？`)) return;
      setError("");
      try {
        await deleteAdminAdPatient(patientId);
        if (selectedPatientId === patientId) {
          setSelectedPatientId("");
          setSelectedSessionId("");
          setDetail(null);
        }
        await loadData();
        setStatusMessage(`已删除患者 ${patientId}`);
      } catch (deleteError: unknown) {
        setError(getErrorMessage(deleteError, "患者删除失败。"));
      } finally {
        setPatientMenuOpenFor("");
      }
    },
    [loadData, selectedPatientId]
  );

  const removeSession = useCallback(
    async (sessionId: string) => {
      if (!sessionId) return;
      if (!window.confirm("确认删除这次筛查记录？")) return;
      setError("");
      try {
        await deleteAdminAdSession(sessionId);
        if (selectedSessionId === sessionId) {
          setSelectedSessionId("");
          setDetail(null);
        }
        await loadData();
        setStatusMessage(`已删除记录 ${sessionId}`);
      } catch (deleteError: unknown) {
        setError(getErrorMessage(deleteError, "筛查记录删除失败。"));
      } finally {
        setSessionMenuOpenFor("");
      }
    },
    [loadData, selectedSessionId]
  );

  const persistReviewWorkspace = useCallback(
    (mode: "manual" | "auto") => {
      if (!detail?.sessionId) return false;
      saveReviewDraftSnapshot(detail.sessionId, reportDraft);
      saveReviewManualScores(detail.sessionId, manualStageScores);
      const savedAt = new Date();
      setLastAutoSavedAt(savedAt);
      if (mode === "manual") {
        setStatusMessage(`已保存进度 ${formatWorkflowClock(savedAt)}`);
      }
      return true;
    },
    [detail?.sessionId, manualStageScores, reportDraft]
  );

  const saveDraft = useCallback(() => {
    if (persistReviewWorkspace("manual")) return;
    setStatusMessage(`草稿已保存 ${formatTimeLabel(new Date().toISOString())}`);
  }, [persistReviewWorkspace]);

  const printReport = useCallback(() => {
    if (!detail) return;
    setActiveTab("report");
    setStatusMessage("已打开浏览器打印窗口");
    window.setTimeout(() => {
      window.print();
    }, 80);
  }, [detail]);

  const queueReferral = useCallback(() => {
    if (!detail) return;
    if (isMocaReportPending) {
      setError("第 9 题正在评分，暂不能生成风险结论或转介任务。");
      return;
    }
    persistReviewWorkspace("manual");
    const scoreSummary =
      manualOverrideCount > 0
        ? `${manualTotal} / ${automaticTotal?.maxScore || 30}`
        : automaticTotal
          ? `${automaticTotal.score} / ${automaticTotal.maxScore}`
          : "-";
    const queueItem = enqueueHospitalWorkflowAction(
      "referral",
      detail,
      buildReferralPayload({
        detail,
        draft: reportDraft,
        reviewerName: currentUser?.username || reportDraft.reviewer || detail.operatorUserId || "",
        scoreSummary,
      })
    );
    setStatusMessage(
      `已生成转介发送任务 ${queueItem.id.slice(0, 8)}，当前为医院系统占位接口`
    );
  }, [
    automaticTotal,
    currentUser?.username,
    detail,
    isMocaReportPending,
    manualOverrideCount,
    manualTotal,
    persistReviewWorkspace,
    reportDraft,
  ]);

  const openHistoryCompare = useCallback(() => {
    if (!detail?.patientId && !selectedPatientId) return;
    setHistoryCompareOpen(true);
    setStatusMessage("已打开历史记录对比面板");
  }, [detail?.patientId, selectedPatientId]);

  /*
  const openStageReview = useCallback((stage: number) => {
    setActiveTab("review");
    window.setTimeout(() => {
      stageSectionRefs.current[stage]?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 80);
    setStatusMessage(`宸茶烦杞埌闃舵 ${stage} 杩涜浜哄伐鏍稿`);
  }, []);

  const openStageAudio = useCallback((audioUrl?: string) => {
    if (!audioUrl) {
      setStatusMessage("褰撳墠鏉＄洰鏆傛棤鍙挱鏀惧師濮嬪綍闊?);
      return;
    }
    window.open(resolveAudioUrl(audioUrl), "_blank", "noopener,noreferrer");
    setStatusMessage("宸叉墦寮€鍘熷褰曢煶");
  }, []);

  */
  const openStageReview = useCallback((stage: number) => {
    setActiveTab("review");
    window.setTimeout(() => {
      stageSectionRefs.current[stage]?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 80);
    setStatusMessage(`已跳转到阶段 ${stage}，可继续人工核查`);
  }, []);

  const openStageAudio = useCallback((audioUrl?: string) => {
    if (!audioUrl) {
      setStatusMessage("当前条目暂无可播放的原始录音");
      return;
    }
    window.open(resolveAudioUrl(audioUrl), "_blank", "noopener,noreferrer");
    setStatusMessage("已打开原始录音");
  }, []);

  const openReferenceImageLightbox = useCallback(
    (title: string, subtitle: string, imageUrl?: string) => {
      if (!imageUrl) return;
      setReferencePreview({ title, subtitle, imageUrl });
      setStatusMessage(`已打开${subtitle}预览`);
    },
    []
  );

  const saveManualScoreOverride = useCallback(
    async (stage: number, score: number, reason: string) => {
      if (!detail?.sessionId) return;
      if (isReportLocked) {
        setError("报告已锁定，请先解锁后再修改覆盖分。");
        return;
      }
      const trimmedReason = reason.trim();
      if (!trimmedReason) {
        setError("请填写人工覆盖理由。");
        return;
      }
      setSavingManualScoreStage(stage);
      setError("");
      try {
        const updated = await overrideAdminAdStageScore(
          detail.sessionId,
          stage,
          score,
          trimmedReason
        );
        setDetail(updated);
        setManualStageScores((current) => {
          const next = { ...current };
          delete next[stage];
          return next;
        });
        setManualScoreReasons((current) => {
          const next = { ...current };
          delete next[stage];
          return next;
        });
        setSessions((current) =>
          current.map((item) =>
            item.sessionId === updated.sessionId
              ? {
                  ...item,
                  updatedAt: updated.updatedAt,
                  stage: updated.stage,
                  isActive: updated.isActive,
                  resultCount: updated.resultCount,
                }
              : item
          )
        );
        setStatusMessage(`已保存 Stage ${stage} 人工覆盖分。`);
      } catch (saveError: unknown) {
        setError(getErrorMessage(saveError, "人工覆盖分保存失败。"));
      } finally {
        setSavingManualScoreStage(null);
      }
    },
    [detail?.sessionId, isReportLocked]
  );

  const toggleReportLock = useCallback(async () => {
    if (!detail?.sessionId) return;
    const nextLocked = !isReportLocked;
    const defaultReason = nextLocked ? "复核完成，锁定报告" : "需要继续复核修订";
    const reason = window.prompt(nextLocked ? "请输入锁定原因" : "请输入解锁原因", defaultReason);
    const trimmedReason = (reason || "").trim();
    if (!trimmedReason) return;

    setSavingReportLock(true);
    setError("");
    try {
      const updated = await setAdminAdReportLock(detail.sessionId, nextLocked, trimmedReason);
      setDetail(updated);
      setSessions((current) =>
        current.map((item) =>
          item.sessionId === updated.sessionId
            ? {
                ...item,
                updatedAt: updated.updatedAt,
                stage: updated.stage,
                isActive: updated.isActive,
                resultCount: updated.resultCount,
              }
            : item
        )
      );
      setStatusMessage(nextLocked ? "报告已锁定。" : "报告已解锁，可继续复核。");
    } catch (lockError: unknown) {
      setError(getErrorMessage(lockError, nextLocked ? "报告锁定失败。" : "报告解锁失败。"));
    } finally {
      setSavingReportLock(false);
    }
  }, [detail?.sessionId, isReportLocked]);

  const openStageReference = useCallback(
    (flag: OverviewFlagCard) => {
      if (flag.previewKind !== "image") {
        openStageAudio(flag.audioUrl);
        return;
      }
      setExpandedReferenceKey((current) => (current === flag.key ? "" : flag.key));
    },
    [openStageAudio]
  );

  void openStageReview;
  void openStageAudio;

  const jumpToPendingReviewItem = useCallback(() => {
    setActiveTab("review");
    if (!pendingStageRow) {
      setStatusMessage("当前没有待核查条目");
      return;
    }
    window.setTimeout(() => {
      stageSectionRefs.current[pendingStageRow.stage]?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 80);
    setStatusMessage(`已跳转到阶段 ${pendingStageRow.stage} 待核查条目`);
  }, [pendingStageRow]);

  const confirmReportIssuance = useCallback(() => {
    if (!detail) return;
    const currentTimestamp = new Date();
    setReportDraft((current) => ({
      ...current,
      doctorSignature: current.doctorSignature || current.reviewer || currentUser?.username || "审核医生",
      departmentSeal: current.departmentSeal || "认知筛查审核专用章",
      signedDate: current.signedDate || formatDateInputValue(currentTimestamp.toISOString()),
      signedTime: current.signedTime || formatTimeInputValue(currentTimestamp.toISOString()),
    }));
    window.setTimeout(() => {
      persistReviewWorkspace("manual");
    }, 0);
    setStatusMessage("已确认签发报告");
  }, [currentUser?.username, detail, persistReviewWorkspace]);

  useEffect(() => {
    if (!detail?.sessionId) return;
    const timer = window.setTimeout(() => {
      persistReviewWorkspace("auto");
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [detail?.sessionId, manualStageScores, persistReviewWorkspace, reportDraft]);

  if (currentUser?.role !== "admin") {
    return (
      <main className="review-admin-shell">
        <div className="review-admin-denied">
          <h1>需要管理员权限</h1>
          <button onClick={() => navigate("/companion")}>返回陪聊</button>
        </div>
      </main>
    );
  }

  return (
    <main className="review-admin-shell">
      <header className="review-admin-header">
        <div className="review-admin-header-logo">
          <div className="review-admin-header-mark" aria-hidden="true">
            <img src="/logo.svg" alt="" />
          </div>
          <div className="review-admin-header-brand">
            <strong>认知筛查审核平台</strong>
            <span>{getBatteryLabel(detail)}</span>
          </div>
        </div>
        <div className="review-admin-header-meta">
          <span>审核员：{currentUser?.username || "-"}</span>
          <span>待审 {sortedSessions.filter((item) => item.isActive).length}</span>
          <span>{formatHeaderClock(headerClock)}</span>
        </div>
        <div className="review-admin-header-actions">
          <button onClick={() => void exportAllAudio()} disabled={audioExporting}>
            {audioExporting ? "导出中..." : "导出录音"}
          </button>
          <button onClick={() => void loadData()} disabled={loading}>
            {loading ? "刷新中..." : "刷新"}
          </button>
          <button onClick={() => navigate("/ad-test")}>进入筛查</button>
          {coarsePointer && isFullscreenSupported ? (
            <button
              onClick={() => {
                void toggleFullscreen();
              }}
            >
              {isFullscreen ? "退出全屏" : "全屏"}
            </button>
          ) : null}
          {onLogout ? <button onClick={onLogout}>退出</button> : null}
        </div>
      </header>

      <div className="review-admin-workflowbar">
        <button type="button" className="primary" onClick={saveDraft} disabled={!detail}>
          保存进度
        </button>
        <button type="button" onClick={printReport} disabled={!detail}>
          打印报告
        </button>
        <button type="button" onClick={queueReferral} disabled={!detail || isMocaReportPending}>
          发送给转介医生
        </button>
        <button
          type="button"
          onClick={openHistoryCompare}
          disabled={!detail}
        >
          对比历史记录
        </button>
        <span className="review-admin-workflowbar-spacer" />
        <span className="review-admin-workflowbar-hint">
          {pendingStageRow ? `${reviewFlags.length}项待核查` : "当前无待核查条目"}
        </span>
        <button
          type="button"
          className="danger"
          onClick={jumpToPendingReviewItem}
          disabled={!detail}
        >
          跳转至待核查条目
        </button>
      </div>

      <div className="review-admin-systembar sbar">
        <span className="ok-dot sdot sd-ok" />
        <span>系统正常</span>
        <span>|</span>
        <span>MoCA 筛查平台 {REVIEW_PLATFORM_VERSION}</span>
        <span>|</span>
        <span>审核医生: {currentUser?.username || "-"}</span>
        <span>|</span>
        <span>接口目标: {REVIEW_INTEGRATION_TARGET}</span>
        <span>|</span>
        <span>当前案例: {buildReviewCaseCode(detail)}</span>
        <span>|</span>
        <span>待核查 {reviewFlags.length} 项</span>
        <span className="review-admin-systembar-right">
          ● {lastAutoSavedAt ? `已自动保存 ${formatWorkflowClock(lastAutoSavedAt)}` : statusMessage}
        </span>
      </div>

      {error ? <div className="review-admin-error">{error}</div> : null}

      <div className="review-admin-main">
        <aside className="review-admin-sidebar">
          <div className="review-admin-sidebar-head">
            <div>
              <h2>待审核队列</h2>
              <p>
                共 {sortedSessions.length} 条 · 进行中 {sortedSessions.filter((item) => item.isActive).length} 条
              </p>
            </div>
          </div>

          <div className="review-admin-sidebar-tabs">
            <button
              className={worklistFilter === "active" ? "active" : ""}
              onClick={() => setWorklistFilter("active")}
            >
              进行中
            </button>
            <button
              className={worklistFilter === "completed" ? "active" : ""}
              onClick={() => setWorklistFilter("completed")}
            >
              已结束
            </button>
            <button
              className={worklistFilter === "all" ? "active" : ""}
              onClick={() => setWorklistFilter("all")}
            >
              全部
            </button>
          </div>

          <div className="review-admin-worklist">
            {patientWorklistGroups.map((group) => {
              const isExpanded = expandedPatientIds.includes(group.patientId);
              const isPatientSelected =
                (detail?.patientId || selectedPatientId) === group.patientId;
              const latestSession = group.sessions[0] || null;
              return (
                <div
                  key={`patient-${group.patientId}`}
                  className={`review-admin-patient-node ${isPatientSelected ? "selected" : ""}`}
                >
                  <button
                    type="button"
                    className="review-admin-patient-toggle"
                    onClick={() => {
                      setSelectedPatientId(group.patientId);
                      setExpandedPatientIds((current) =>
                        current.includes(group.patientId)
                          ? current.filter((item) => item !== group.patientId)
                          : [...current, group.patientId]
                      );
                    }}
                  >
                    <div className="review-admin-patient-toggle-main">
                      <div className="review-admin-patient-toggle-top">
                        <strong>{getPatientDisplayName(group.patient, group.patientId)}</strong>
                        <span className="review-admin-patient-count">
                          {group.sessions.length} 次筛查
                        </span>
                      </div>
                      <div className="review-admin-patient-toggle-meta">
                        <span>编号 {group.patientId}</span>
                        <span>
                          {formatTimeLabel(latestSession?.updatedAt || latestSession?.startedAt) ||
                            "-"}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`review-admin-patient-chevron ${isExpanded ? "expanded" : ""}`}
                    >
                      ▾
                    </span>
                  </button>

                  {isExpanded ? (
                    <div className="review-admin-session-tree">
                      {group.sessions.map((session) => {
                        const sessionId = getSessionId(session);
                        const isSelected = selectedSessionId === sessionId;
                        const statusClass = session.isActive ? "running" : "done";
                        return (
                          <div
                            key={`tree-${sessionId}`}
                            className={`review-admin-workitem review-admin-session-item ${
                              isSelected ? "selected" : ""
                            }`}
                            onClick={() => void openSession(sessionId)}
                            role="button"
                            tabIndex={0}
                          >
                            <div className="review-admin-workitem-row">
                              <strong>{toTitle(session.title, `筛查记录 ${sessionId}`)}</strong>
                              <span className={`review-admin-status ${statusClass}`}>
                                {session.isActive ? "进行中" : "已结束"}
                              </span>
                            </div>
                            <div className="review-admin-workitem-meta">
                              <span>阶段 {session.stage || "-"}</span>
                              <span>
                                {formatTimeLabel(session.updatedAt || session.startedAt) || "-"}
                              </span>
                            </div>
                            <div className="review-admin-workitem-bottom">
                              <span className="review-admin-pill">
                                音频 {session.audioUploadCount || 0}
                              </span>
                              <span className="review-admin-pill">
                                结果 {session.resultCount || 0}
                              </span>
                              <div className="review-admin-menu-wrap">
                                <button
                                  type="button"
                                  className="review-admin-menu-trigger"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setSessionMenuOpenFor((current) =>
                                      current === sessionId ? "" : sessionId
                                    );
                                    setPatientMenuOpenFor("");
                                  }}
                                >
                                  ⋯
                                </button>
                                {sessionMenuOpenFor === sessionId ? (
                                  <div
                                    className="review-admin-menu"
                                    onClick={(event) => event.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => void exportSession(sessionId)}
                                    >
                                      导出记录
                                    </button>
                                    <button
                                      type="button"
                                      className="danger"
                                      onClick={() => void removeSession(sessionId)}
                                    >
                                      删除记录
                                    </button>
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
            {filteredSessions.map((session) => {
              const sessionId = getSessionId(session);
              const isSelected = selectedSessionId === sessionId;
              const statusClass = session.isActive ? "running" : "done";
              return (
                <div
                  key={sessionId}
                  className={`review-admin-workitem ${isSelected ? "selected" : ""}`}
                  onClick={() => void openSession(sessionId)}
                  role="button"
                  tabIndex={0}
                >
                  <div className="review-admin-workitem-row">
                    <strong>{session.patientId}</strong>
                    <span className={`review-admin-status ${statusClass}`}>
                      {session.isActive ? "进行中" : "已结束"}
                    </span>
                  </div>
                  <div className="review-admin-workitem-title">
                    {toTitle(session.title, `筛查记录 ${sessionId}`)}
                  </div>
                  <div className="review-admin-workitem-meta">
                    <span>阶段 {session.stage || "-"}</span>
                    <span>{formatTimeLabel(session.updatedAt || session.startedAt) || "-"}</span>
                  </div>
                  <div className="review-admin-workitem-bottom">
                    <span className="review-admin-pill">音频 {session.audioUploadCount || 0}</span>
                    <span className="review-admin-pill">结果 {session.resultCount || 0}</span>
                    <div className="review-admin-menu-wrap">
                      <button
                        type="button"
                        className="review-admin-menu-trigger"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSessionMenuOpenFor((current) =>
                            current === sessionId ? "" : sessionId
                          );
                          setPatientMenuOpenFor("");
                        }}
                      >
                        ⋯
                      </button>
                      {sessionMenuOpenFor === sessionId ? (
                        <div
                          className="review-admin-menu"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <button type="button" onClick={() => void exportSession(sessionId)}>
                            导出记录
                          </button>
                          <button
                            type="button"
                            className="danger"
                            onClick={() => void removeSession(sessionId)}
                          >
                            删除记录
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
            {filteredSessions.length === 0 && !loading ? (
              <div className="review-admin-empty">当前筛选下暂无记录。</div>
            ) : null}
          </div>
        </aside>

        <section className="review-admin-content">
          <div className="review-admin-patient-bar">
            <div className="review-admin-patient-top">
              <div className="review-admin-patient-main">
                <h1>{String(metadataRecord?.patientName || detail?.patientId || selectedPatientId || "未选择")}</h1>
                <span className="review-admin-gender-tag">
                  {getGenderLabel(metadataRecord?.gender)}
                </span>
                <div className="review-admin-patient-facts">
                  <span>患者编号 {detail?.patientId || selectedPatientId || "-"}</span>
                  <span>教育年限 {String(metadataRecord?.educationYears || "-")}</span>
                  <span>操作员 {detail?.operatorUserId || "-"}</span>
                  <span>筛查时间 {formatTimeLabel(detail?.startedAt) || "-"}</span>
                </div>
              </div>

              <div className="review-admin-score-hero">
                <div className="review-admin-score-hero-main">
                  <span className="review-admin-score-label">
                    {isMocaReportPending && manualOverrideCount === 0
                      ? "评分状态"
                      : manualOverrideCount > 0
                        ? "人工总分"
                        : automaticTotal?.label || "筛查结果"}
                  </span>
                  <div className="review-admin-score-hero-value">
                    <strong>
                      {isMocaReportPending && manualOverrideCount === 0
                        ? "待定"
                        : manualOverrideCount > 0
                        ? manualTotal
                        : automaticTotal
                          ? automaticTotal.score
                          : "-"}
                    </strong>
                    <span>
                      {isMocaReportPending && manualOverrideCount === 0
                        ? ""
                        : `/${
                            manualOverrideCount > 0
                              ? automaticTotal?.maxScore || 30
                              : automaticTotal?.maxScore || "-"
                          }`}
                    </span>
                  </div>
                </div>
                <div className="review-admin-score-hero-copy">
                  <div className="review-admin-score-hero-title">
                    {finalReport?.summary || "等待选择筛查记录"}
                  </div>
                  <div className="review-admin-score-hero-subtitle">
                    置信度 {formatConfidence(finalReport?.confidence)} ·
                    量表 {getBatteryLabel(detail)}
                  </div>
                </div>
              </div>
            </div>

            <div className="review-admin-patient-bottom">
              <span>录音同意：{metadataRecord?.consentRecording ? "已同意" : "未记录"}</span>
              <span>患者总记录：{selectedPatient?.sessionCount ?? "-"}</span>
              <span>活跃筛查：{selectedPatient?.activeSessionCount ?? "-"}</span>
              <div className="review-admin-inline-actions">
                {selectedPatient ? (
                  <div className="review-admin-menu-wrap">
                    <button
                      type="button"
                      className="review-admin-mini-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setPatientMenuOpenFor((current) =>
                          current === selectedPatient.patientId ? "" : selectedPatient.patientId
                        );
                        setSessionMenuOpenFor("");
                      }}
                    >
                      患者操作
                    </button>
                    {patientMenuOpenFor === selectedPatient.patientId ? (
                      <div
                        className="review-admin-menu"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => void exportPatient(selectedPatient.patientId)}
                        >
                          导出患者
                        </button>
                        <button
                          type="button"
                          className="danger"
                          onClick={() => void removePatient(selectedPatient.patientId)}
                        >
                          删除患者
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <button
                  type="button"
                  className="review-admin-mini-button"
                  onClick={() => void downloadSelectedReport()}
                  disabled={!detail || reportDownloading}
                >
                  {reportDownloading ? "导出中..." : "导出 JSON"}
                </button>
              </div>
            </div>
          </div>

          <div className="review-admin-tabbar">
            <div className="review-admin-tabbar-tabs">
            <button
              className={activeTab === "overview" ? "active" : ""}
              onClick={() => setActiveTab("overview")}
            >
              概览
            </button>
            <button
              className={activeTab === "review" ? "active" : ""}
              onClick={() => setActiveTab("review")}
            >
              逐项复核
              {reviewFlags.length > 0 ? (
                <span className="review-admin-tab-badge">{reviewFlags.length}</span>
              ) : null}
            </button>
            <button
              className={activeTab === "report" ? "active" : ""}
              onClick={() => setActiveTab("report")}
            >
              报告
            </button>
            </div>
            <div className="review-admin-tabbar-nav">
              <span className="review-admin-tabbar-nav-label">
                {selectedSessionIndex >= 0 ? `${selectedSessionIndex + 1}/${sortedSessions.length}` : ""}
              </span>
              <button
                type="button"
                onClick={() => previousSessionId && void openSession(previousSessionId)}
                disabled={!previousSessionId}
              >
                ← 上一例
              </button>
              <button
                type="button"
                onClick={() => nextSessionId && void openSession(nextSessionId)}
                disabled={!nextSessionId}
              >
                下一例 →
              </button>
            </div>
          </div>

          <div className="review-admin-tabcontent">
            {!detail && !detailLoading ? (
              <div className="review-admin-empty large">选择左侧记录后查看审核内容。</div>
            ) : null}

            {detailLoading ? <div className="review-admin-empty large">加载中...</div> : null}

            {detail && activeTab === "overview" ? (
              <div className="review-admin-overview-shell">
                <div className="review-admin-overview-left">
                  <section className="review-admin-proto-card">
                    <div className="review-admin-proto-head">
                      <span className="review-admin-proto-dot" />
                      各认知域得分雷达图
                    </div>
                    <div className="review-admin-proto-body review-admin-radar-card-body">
                      {radarRows.length > 0 ? (
                        <div className="review-admin-radar-wrap">
                          <svg viewBox="0 0 300 300" role="img" aria-label="MoCA 各认知域得分雷达图">
                            {radarPolygons.map((points, index) => (
                              <polygon
                                key={`radar-level-${index}`}
                                points={points}
                                fill={index === 0 ? "#eef2f7" : "none"}
                                fillOpacity={index === 0 ? 0.82 : undefined}
                                stroke="#cbd5e1"
                                strokeWidth="0.9"
                              />
                            ))}
                            {radarRows.map((row, index) => {
                              const angle = -Math.PI / 2 + (Math.PI * 2 * index) / radarRows.length;
                              const axisX = 150 + Math.cos(angle) * 98;
                              const axisY = 150 + Math.sin(angle) * 98;
                              const labelPosition = getRadarLabelPosition(index, radarRows.length, 150, 98);
                              return (
                                <g key={`radar-axis-${row.key}`}>
                                  <line
                                    x1="150"
                                    y1="150"
                                    x2={axisX}
                                    y2={axisY}
                                    stroke="#d5dfeb"
                                    strokeWidth="0.9"
                                  />
                                  <text
                                    x={labelPosition.x}
                                    y={labelPosition.y}
                                    textAnchor={labelPosition.anchor}
                                    className="review-admin-radar-label"
                                  >
                                    {getCompactLabel(row.label)}
                                  </text>
                                  <text
                                    x={labelPosition.x}
                                    y={labelPosition.y + 12}
                                    textAnchor={labelPosition.anchor}
                                    className={`review-admin-radar-score ${row.key.includes("delayedRecall") ? "alert" : ""}`}
                                  >
                                    {row.score}/{row.maxScore}
                                  </text>
                                </g>
                              );
                            })}
                            {radarDataPolygon ? (
                              <polygon
                                points={radarDataPolygon}
                                fill="rgba(239, 68, 68, 0.18)"
                                stroke="#ef4444"
                                strokeWidth="2"
                                strokeLinejoin="round"
                              />
                            ) : null}
                            {radarRows.map((row, index) => {
                              const ratio = toPercent(row.score, row.maxScore) / 100;
                              const angle = -Math.PI / 2 + (Math.PI * 2 * index) / radarRows.length;
                              const pointX = 150 + Math.cos(angle) * 98 * ratio;
                              const pointY = 150 + Math.sin(angle) * 98 * ratio;
                              return (
                                <circle
                                  key={`radar-point-${row.key}`}
                                  cx={pointX}
                                  cy={pointY}
                                  r="4"
                                  fill="#ef4444"
                                />
                              );
                            })}
                            <circle cx="150" cy="150" r="3" fill="#94a3b8" />
                          </svg>
                        </div>
                      ) : (
                        <div className="review-admin-empty">暂无可展示的分域评分。</div>
                      )}
                    </div>
                  </section>

                  <section className="review-admin-proto-card">
                    <div className="review-admin-proto-head">
                      <span className="review-admin-proto-dot" />
                      各认知域得分明细
                    </div>
                    <div className="review-admin-proto-body">
                      <div className="review-admin-proto-domain-list">
                        {domainRows.map((row) => {
                          const percent = toPercent(row.score, row.maxScore);
                          return (
                            <div className="review-admin-proto-domain-row" key={`domain-${row.key}`}>
                              <div className={`review-admin-proto-domain-label ${row.key.includes("delayedRecall") ? "alert" : ""}`}>
                                {getCompactLabel(row.label)}
                                {row.key.includes("delayedRecall") ? " ↓" : ""}
                              </div>
                              <div className="review-admin-proto-domain-track">
                                {row.status === "complete" ? (
                                  <div
                                    className={`review-admin-proto-domain-fill ${getScoreTone(percent)}`}
                                    style={{ width: `${percent}%` }}
                                  />
                                ) : null}
                              </div>
                              <div className={`review-admin-proto-domain-score ${row.key.includes("delayedRecall") ? "alert" : ""}`}>
                                {formatMocaScore(row.score, row.maxScore)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                </div>

                <div className="review-admin-overview-right">
                  <section className="review-admin-proto-card">
                    <div className="review-admin-proto-head">
                      <span className="review-admin-proto-dot" />
                      评分摘要
                    </div>
                    <div className="review-admin-proto-body">
                      <div className="review-admin-summary-grid">
                        <div className="review-admin-summary-card">
                          <div className="review-admin-summary-number danger">
                            {reportTotalScore ?? "待定"}
                          </div>
                          <div className="review-admin-summary-label">AI总分 / {reportMaxScore}</div>
                          <div className="review-admin-summary-sub danger">{reportInterpretation}</div>
                        </div>
                        <div className="review-admin-summary-card">
                          <div className="review-admin-summary-number">{overviewFlagCards.length}</div>
                          <div className="review-admin-summary-label">低置信度条目</div>
                          <div className="review-admin-summary-sub warn">需人工核查</div>
                        </div>
                        <div className="review-admin-summary-card">
                          <div className="review-admin-summary-number success">
                            {weakestDomainRow?.score ?? "-"}
                          </div>
                          <div className="review-admin-summary-label">
                            最弱域：{weakestDomainRow ? getCompactLabel(weakestDomainRow.label) : "-"}
                          </div>
                          <div className="review-admin-summary-sub danger">
                            {weakestDomainRow
                              ? `${toPercent(weakestDomainRow.score, weakestDomainRow.maxScore)}% 得分率`
                              : "暂无数据"}
                          </div>
                        </div>
                      </div>

                      <div className="review-admin-overview-interpretation">
                        <div className="review-admin-overview-interpretation-head">AI 初步解读</div>
                        <div className="review-admin-overview-interpretation-body">
                          {interpretationCopy}
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="review-admin-proto-card">
                    <div className="review-admin-proto-head warning">
                      <span className="review-admin-proto-dot warning" />
                      <span>待核查条目（AI 置信度较低）</span>
                      <span className="review-admin-proto-head-hint">
                        共 {overviewFlagCards.length} 项 · 点击后跳转原题核查
                      </span>
                    </div>
                    <div className="review-admin-proto-body">
                      <div className="review-admin-proto-flag-list">
                        {overviewFlagCards.map((flag) => (
                          <div className="review-admin-proto-flag-card" key={flag.key}>
                            <div className="review-admin-proto-flag-top">
                              <span className="review-admin-proto-flag-icon">⚠</span>
                              <span className="review-admin-proto-flag-title">{flag.title}</span>
                              <span className={`review-admin-proto-badge ${flag.confidenceTone}`}>
                                {flag.confidenceLabel}
                              </span>
                            </div>
                            <div className="review-admin-proto-flag-transcript">{flag.transcript}</div>
                            <div className="review-admin-proto-flag-note">{flag.note}</div>
                            <div className="review-admin-proto-flag-actions">
                              {flag.previewLabel ? (
                                <button
                                  type="button"
                                  className="play"
                                  onClick={() => openStageReference(flag)}
                                >
                                  {flag.previewKind === "image"
                                    ? expandedReferenceKey === flag.key
                                      ? "收起作答"
                                      : flag.previewLabel
                                    : flag.previewLabel}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="override"
                                onClick={() =>
                                  typeof flag.stage === "number"
                                    ? openStageReview(flag.stage)
                                    : setActiveTab("report")
                                }
                              >
                                ✎ 人工修改分数
                              </button>
                            </div>
                            {expandedReferenceKey === flag.key && flag.previewKind === "image" ? (
                              <div className="review-admin-proto-flag-preview">
                                <div className="review-admin-proto-preview-grid">
                                  {flag.responseImageUrl ? (
                                    <button
                                      type="button"
                                      className="review-admin-proto-preview-card primary"
                                      onClick={() =>
                                        openReferenceImageLightbox(
                                          flag.title,
                                          "患者作答",
                                          flag.responseImageUrl
                                        )
                                      }
                                    >
                                      <span>患者作答</span>
                                      <img src={flag.responseImageUrl} alt={`${flag.title} 患者作答`} />
                                    </button>
                                  ) : null}
                                  {flag.referenceImageUrl ? (
                                    <button
                                      type="button"
                                      className="review-admin-proto-preview-card secondary"
                                      onClick={() =>
                                        openReferenceImageLightbox(
                                          flag.title,
                                          "参考原题图",
                                          flag.referenceImageUrl
                                        )
                                      }
                                    >
                                      <span>参考原题图</span>
                                      <img src={flag.referenceImageUrl} alt={`${flag.title} 参考原题图`} />
                                    </button>
                                  ) : null}
                                </div>
                                {flag.reviewItems?.length ? (
                                  <section className="review-admin-reference-panel">
                                    <h4>存疑项</h4>
                                    <ul className="review-admin-reference-list">
                                      {flag.reviewItems.map((item) => (
                                        <li key={item}>{item}</li>
                                      ))}
                                    </ul>
                                  </section>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        ))}
                        {overviewFlagCards.length === 0 ? (
                          <div className="review-admin-empty">当前没有需要人工核查的条目。</div>
                        ) : null}
                      </div>
                    </div>
                  </section>
                </div>
              </div>
            ) : null}

            {detail && activeTab === "overview" ? (
              <div className="review-admin-overview-grid">
                <div className="review-admin-card">
                  <div className="review-admin-card-head">评分概览</div>
                  <div className="review-admin-card-body">
                    <div className="review-admin-metrics-grid">
                      <div className="review-admin-metric">
                        <strong>
                          {manualOverrideCount > 0
                            ? `${manualTotal}/${automaticTotal?.maxScore || 30}`
                            : automaticTotalLabel}
                        </strong>
                        <span>当前总分</span>
                      </div>
                      <div className="review-admin-metric">
                        <strong>{domainRows.length}</strong>
                        <span>分域统计</span>
                      </div>
                      <div className="review-admin-metric">
                        <strong>{reviewFlags.length}</strong>
                        <span>待复核点</span>
                      </div>
                    </div>

                    <div className="review-admin-domain-list">
                      {domainRows.map((row) => {
                        const percent = toPercent(row.score, row.maxScore);
                        return (
                          <div className="review-admin-domain-row" key={row.key}>
                            <div className="review-admin-domain-label">{row.label}</div>
                            <div className="review-admin-domain-track">
                              <div
                                className={`review-admin-domain-fill ${getScoreTone(percent)}`}
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                            <div className="review-admin-domain-score">
                              {row.score}/{row.maxScore}
                            </div>
                          </div>
                        );
                      })}
                      {domainRows.length === 0 ? (
                        <div className="review-admin-empty">暂无可展示的分域得分。</div>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="review-admin-card">
                  <div className="review-admin-card-head">重点提示</div>
                  <div className="review-admin-card-body">
                    <div className="review-admin-flag-list">
                      {reviewFlags.map((flag) => (
                        <div className="review-admin-flag-item" key={flag.key}>
                          <div className="review-admin-flag-title">{flag.title}</div>
                          <p>{flag.note}</p>
                          <button
                            type="button"
                            onClick={() => setActiveTab("review")}
                          >
                            跳转复核
                          </button>
                        </div>
                      ))}
                      {reviewFlags.length === 0 ? (
                        <div className="review-admin-empty">当前无自动标记重点。</div>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="review-admin-card full">
                  <div className="review-admin-card-head">自动结论</div>
                  <div className="review-admin-card-body">
                    <div className="review-admin-interpretation">
                      <strong>{finalReport?.summary || "暂无自动结论"}</strong>
                      <p>
                        {finalReport?.mocaCoverage?.missing_or_weak?.length
                          ? `覆盖薄弱点：${finalReport?.mocaCoverage?.missing_or_weak?.join("、") || ""}`
                          : "当前覆盖信息完整。"}
                      </p>
                      <p>
                        {finalReport?.mocaCoverage?.question_bank_improvements?.length
                          ? `题库改进建议：${finalReport?.mocaCoverage?.question_bank_improvements?.join("；") || ""}`
                          : "暂无题库改进建议。"}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {detail && activeTab === "review" ? (
              <div className="review-admin-review-list">
                {stageRows.map((row) => {
                  const manualScore =
                    typeof manualStageScores[row.stage] === "number"
                      ? manualStageScores[row.stage]
                      : row.score;
                  const canPersistOverride =
                    isMocaSession && supportsBackendScoreOverride(row.stage);
                  const canEditOverride = canPersistOverride && !isReportLocked;
                  const overrideReason =
                    manualScoreReasons[row.stage] ?? row.manualOverride?.reason ?? "";
                  const isSavingOverride = savingManualScoreStage === row.stage;
                  const recordingCount = row.uploads.filter(
                    (upload) => Boolean(upload.playbackUrl || upload.publicUrl)
                  ).length;
                  return (
                    <section
                      className="review-admin-stage-section"
                      key={`stage-${row.stage}`}
                      ref={(node) => {
                        stageSectionRefs.current[row.stage] = node;
                      }}
                    >
                      <header className="review-admin-stage-head">
                        <div>
                          <h3>阶段 {row.stage}</h3>
                          <p>{row.title}</p>
                        </div>
                        <div className="review-admin-stage-score">
                          {isMocaSession ? (
                            <>
                              <input
                                type="number"
                                min={0}
                                max={row.maxScore}
                                value={manualScore}
                                disabled={!canEditOverride}
                                onChange={(event) => {
                                  const next = Number(event.target.value);
                                  setManualStageScores((current) => ({
                                    ...current,
                                    [row.stage]: clampStageScore(next, row.maxScore, row.score),
                                  }));
                                }}
                              />
                              <span>/ {row.maxScore}</span>
                              {canPersistOverride ? (
                                <button
                                  type="button"
                                  disabled={
                                    !canEditOverride || isSavingOverride || !overrideReason.trim()
                                  }
                                  onClick={() =>
                                    void saveManualScoreOverride(
                                      row.stage,
                                      manualScore,
                                      overrideReason
                                    )
                                  }
                                >
                                  {isSavingOverride ? "保存中..." : "保存覆盖"}
                                </button>
                              ) : null}
                            </>
                          ) : (
                            <strong>{row.scoreLabel}</strong>
                          )}
                        </div>
                      </header>

                      <div className="review-admin-stage-body">
                        <div className="review-admin-stage-copy">
                          <div className="review-admin-stage-meta">
                            <span>{row.scoreLabel}</span>
                            <span>录音 {recordingCount}</span>
                            {row.failedCriteriaCount > 0 ? (
                              <span className="review-admin-stage-flag">
                                待复核 {row.failedCriteriaCount}
                              </span>
                            ) : null}
                          </div>
                          {canPersistOverride ? (
                            <div className="review-admin-manual-override-panel">
                              {isReportLocked ? (
                                <div className="review-admin-manual-override-summary">
                                  报告已锁定，解锁后才能修改覆盖分。
                                </div>
                              ) : null}
                              <div className="review-admin-manual-override-summary">
                                {row.manualOverride ? (
                                  <span>
                                    已覆盖：原分 {row.manualOverride.originalScore}，当前{" "}
                                    {row.manualOverride.overrideScore}；操作者{" "}
                                    {row.manualOverride.operatorUsername ||
                                      row.manualOverride.operatorUserId ||
                                      "-"}
                                    ，时间 {formatTimeLabel(row.manualOverride.updatedAt) || "-"}
                                  </span>
                                ) : (
                                  <span>尚未保存人工覆盖分。</span>
                                )}
                              </div>
                              <label className="review-admin-manual-override-reason">
                                <span>覆盖理由</span>
                                <textarea
                                  rows={2}
                                  value={overrideReason}
                                  placeholder="例如：复听录音后确认答案应给分 / 自动 ASR 识别有误"
                                  onChange={(event) =>
                                    setManualScoreReasons((current) => ({
                                      ...current,
                                      [row.stage]: event.target.value,
                                    }))
                                  }
                                />
                              </label>
                            </div>
                          ) : null}
                          <div className="review-admin-stage-answer">
                            <strong>作答摘要</strong>
                            <p>{row.answer}</p>
                          </div>

                          {row.turns.length > 0 || row.uploads.length > 0 ? (
                            row.stage >= 9 ? (
                              <details className="review-admin-conversation-details">
                                <summary>
                                  查看患者作答记录（{row.turns.length || row.uploads.length} 条）
                                </summary>
                                {row.turns.length > 0 ? (
                                  <div className="review-admin-turn-list">
                                    {row.turns.map((turn, index) => (
                                      <div className="review-admin-turn-item" key={`turn-${row.stage}-${index}`}>
                                        <div>
                                          <strong>{turn.userLabel || `患者第 ${index + 1} 次作答`}</strong>
                                          <p>{turn.userText || "（空白）"}</p>
                                          {turn.userAudioUrl ? (
                                            <audio controls src={resolveAudioUrl(turn.userAudioUrl)} />
                                          ) : turn.historicalTranscriptOnly ? (
                                            <p className="review-admin-history-note">
                                              历史作答仅保留转写，原始录音当时未留存。
                                            </p>
                                          ) : null}
                                        </div>
                                        {turn.assistantText ? (
                                          <div>
                                            <strong>系统</strong>
                                            <p>{turn.assistantText}</p>
                                          </div>
                                        ) : null}
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="review-admin-upload-list">
                                    {row.uploads.map((upload, index) => (
                                      <div className="review-admin-upload-item" key={upload.id || `${row.stage}-${index}`}>
                                        {upload.playbackUrl || upload.publicUrl ? (
                                          <audio
                                            controls
                                            src={resolveAudioUrl(upload.playbackUrl || upload.publicUrl)}
                                          />
                                        ) : null}
                                        <p>{upload.transcript || "暂无转写"}</p>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </details>
                            ) : row.turns.length > 0 ? (
                              <div className="review-admin-turn-list">
                                {row.turns.map((turn, index) => (
                                  <div className="review-admin-turn-item" key={`turn-${row.stage}-${index}`}>
                                    <div>
                                      <strong>患者</strong>
                                      <p>{turn.userText || "（空白）"}</p>
                                      {turn.userAudioUrl ? (
                                        <audio controls src={resolveAudioUrl(turn.userAudioUrl)} />
                                      ) : null}
                                    </div>
                                    {turn.assistantText ? (
                                      <div>
                                        <strong>系统</strong>
                                        <p>{turn.assistantText}</p>
                                      </div>
                                    ) : null}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="review-admin-upload-list">
                                {row.uploads.map((upload, index) => (
                                  <div className="review-admin-upload-item" key={upload.id || `${row.stage}-${index}`}>
                                    {upload.playbackUrl || upload.publicUrl ? (
                                      <audio
                                        controls
                                        src={resolveAudioUrl(upload.playbackUrl || upload.publicUrl)}
                                      />
                                    ) : null}
                                    <p>{upload.transcript || "暂无转写"}</p>
                                  </div>
                                ))}
                              </div>
                            )
                          ) : null}

                          {row.evaluation ? (
                            <div className="review-admin-criteria-list">
                              {row.evaluation.criteria.map((criterion, index) => (
                                <div
                                  className={`review-admin-criteria-item ${
                                    criterion.passed ? "passed" : "failed"
                                  }${criterion.tone ? ` tone-${criterion.tone}` : ""}`}
                                  key={`${row.stage}-criterion-${index}`}
                                >
                                  <strong>{criterion.label}</strong>
                                  {criterion.detail ? <p>{criterion.detail}</p> : null}
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>

                        <MocaAdminDrawingOverlay
                          stage={row.stage}
                          title={row.title}
                          referenceImageUrl={row.referenceImageUrl}
                          drawingUrl={row.drawingUrl}
                          drawingArtifact={row.result?.drawingArtifact}
                        />
                      </div>

                      <details className="review-admin-raw-details">
                        <summary>结构化结果</summary>
                        <JsonBlock value={row.result || {}} />
                      </details>
                    </section>
                  );
                })}
              </div>
            ) : null}

            {detail && activeTab === "report" ? (
              <div className="review-admin-report-grid">
                <div className="review-admin-report-shell">
                  <div className="review-admin-report-main">
                    <div className="review-admin-report-nav">
                      <span className="review-admin-report-nav-label">
                        {selectedSessionIndex >= 0
                          ? `${selectedSessionIndex + 1}/${sortedSessions.length}`
                          : "-/-"}
                      </span>
                      <button
                        type="button"
                        onClick={() => previousSessionId && void openSession(previousSessionId)}
                        disabled={!previousSessionId}
                      >
                        上一例
                      </button>
                      <button
                        type="button"
                        onClick={() => nextSessionId && void openSession(nextSessionId)}
                        disabled={!nextSessionId}
                      >
                        下一例
                      </button>
                      {isMocaSession ? (
                        <div
                          className={`review-admin-report-lock ${
                            isReportLocked ? "locked" : ""
                          }`}
                        >
                          <span>
                            {isReportLocked ? "报告已锁定" : "报告未锁定"}
                            {reportLock?.updatedAt
                              ? ` · ${formatTimeLabel(String(reportLock.updatedAt))}`
                              : ""}
                          </span>
                          <button
                            type="button"
                            onClick={() => void toggleReportLock()}
                            disabled={savingReportLock}
                          >
                            {savingReportLock
                              ? "处理中..."
                              : isReportLocked
                                ? "解锁报告"
                                : "锁定报告"}
                          </button>
                        </div>
                      ) : null}
                    </div>

                    <div className="review-admin-card">
                      <div className="review-admin-card-head">认知筛查报告 — 结构化模板</div>
                      <div className="review-admin-card-body">
                        <div className="review-admin-report-group-title">患者基本信息</div>
                        <div className="review-admin-form-grid three">
                          <label>
                            <span>姓名</span>
                            <input
                              value={String(metadataRecord?.patientName || detail.patientId)}
                              readOnly
                            />
                          </label>
                          <label>
                            <span>性别 / 年龄</span>
                            <input value={patientGenderAgeLabel || "-"} readOnly />
                          </label>
                          <label>
                            <span>受教育年限</span>
                            <input value={patientEducationLabel} readOnly />
                          </label>
                        </div>

                        <div className="review-admin-form-grid two">
                          <label>
                            <span>筛查编号</span>
                            <input value={buildReviewCaseCode(detail)} readOnly />
                          </label>
                          <label>
                            <span>筛查日期</span>
                            <input value={formatReportDate(detail.startedAt) || "-"} readOnly />
                          </label>
                        </div>

                        <div className="review-admin-report-group-title with-top-gap">评分结果</div>
                        <div className="review-admin-form-grid two review-admin-score-grid">
                          <label>
                            <span>MoCA 总分（AI）</span>
                            <input
                              className="review-admin-score-input ai"
                              value={automaticTotalLabel}
                              readOnly
                            />
                          </label>
                          <label>
                            <span>医生核查后总分</span>
                            <input
                              className="review-admin-score-input doctor"
                              value={reportTotalLabel}
                              readOnly
                            />
                          </label>
                        </div>

                        <div className="review-admin-report-group-title">临床描述</div>
                        <label className="review-admin-field">
                          <span>主要发现（各域描述）</span>
                          <textarea
                            rows={7}
                            value={reportDraft.findings}
                            onChange={(event) =>
                              setReportDraft((current) => ({
                                ...current,
                                findings: event.target.value,
                              }))
                            }
                          />
                        </label>
                        <label className="review-admin-field">
                          <span>印象与诊断意见</span>
                          <textarea
                            rows={4}
                            value={reportDraft.impression}
                            onChange={(event) =>
                              setReportDraft((current) => ({
                                ...current,
                                impression: event.target.value,
                              }))
                            }
                          />
                        </label>
                        <label className="review-admin-field">
                          <span>建议</span>
                          <textarea
                            rows={4}
                            value={reportDraft.recommendations}
                            onChange={(event) =>
                              setReportDraft((current) => ({
                                ...current,
                                recommendations: event.target.value,
                              }))
                            }
                          />
                        </label>
                        <label className="review-admin-field">
                          <span>AI 核查说明（可选）</span>
                          <textarea
                            rows={3}
                            value={
                              finalReport?.flags?.length
                                ? finalReport.flags.join("\n")
                                : "当前无额外低置信度条目。"
                            }
                            readOnly
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="review-admin-report-sidebar review-admin-report-signoff">
                    <div className="review-admin-card">
                      <div className="review-admin-card-head">评分速览</div>
                      <div className="review-admin-card-body compact">
                        {domainRows.map((row) => {
                          const percent = toPercent(row.score, row.maxScore);
                          const isWeakest =
                            row.score !== null && row.score / row.maxScore <= 0.45;
                          return (
                            <div
                              className={`review-admin-report-score-row ${isWeakest ? "alert" : ""}`}
                              key={`report-shell-${row.key}`}
                            >
                              <span>{row.label}</span>
                              <div className="review-admin-report-score-bar">
                                {row.status === "complete" ? (
                                  <div
                                    className={`review-admin-report-score-fill ${getScoreTone(percent)}`}
                                    style={{ width: `${percent}%` }}
                                  />
                                ) : null}
                              </div>
                              <strong>
                                {formatMocaScore(row.score, row.maxScore)}
                              </strong>
                            </div>
                          );
                        })}
                        <div className="review-admin-report-total-card">
                          <div className="review-admin-report-total-score">
                            {reportTotalLabel}
                          </div>
                          <div className="review-admin-report-total-label">{reportInterpretation}</div>
                        </div>
                      </div>
                    </div>

                    <div className="review-admin-card">
                      <div className="review-admin-card-head">MoCA 评分参考</div>
                      <div className="review-admin-card-body compact">
                        <table className="review-admin-reference-table">
                          <thead>
                            <tr>
                              <th>总分区间</th>
                              <th>解读</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              <td>26 - 30</td>
                              <td>正常</td>
                            </tr>
                            <tr>
                              <td>22 - 25</td>
                              <td>轻度异常（MCI）</td>
                            </tr>
                            <tr>
                              <td>18 - 21</td>
                              <td>中度异常</td>
                            </tr>
                            <tr>
                              <td>&lt;= 17</td>
                              <td>重度异常（痴呆）</td>
                            </tr>
                          </tbody>
                        </table>
                        <div className="review-admin-reference-note">
                          * 受教育年限小于等于 12 年时可加 1 分修正
                        </div>
                      </div>
                    </div>

                    <div className="review-admin-card">
                      <div className="review-admin-card-head">审核签名</div>
                      <div className="review-admin-card-body compact">
                        <div className="review-admin-signoff-stack">
                          <label className="review-admin-field">
                            <span>审核医生</span>
                            <input
                              value={reportDraft.reviewer}
                              onChange={(event) =>
                                setReportDraft((current) => ({
                                  ...current,
                                  reviewer: event.target.value,
                                }))
                              }
                            />
                          </label>
                          <div className="review-admin-sign-field">
                            <span>医生签名</span>
                            <button
                              type="button"
                              className="review-admin-sign-placeholder"
                              onClick={() =>
                                setReportDraft((current) => ({
                                  ...current,
                                  doctorSignature:
                                    current.doctorSignature ||
                                    current.reviewer ||
                                    currentUser?.username ||
                                    "审核医生签名",
                                }))
                              }
                            >
                              {reportDraft.doctorSignature || "点击此处手写签名"}
                            </button>
                          </div>
                          <div className="review-admin-sign-field">
                            <span>科室公章</span>
                            <button
                              type="button"
                              className="review-admin-sign-placeholder seal"
                              onClick={() =>
                                setReportDraft((current) => ({
                                  ...current,
                                  departmentSeal: current.departmentSeal || "认知筛查审核专用章",
                                }))
                              }
                            >
                              {reportDraft.departmentSeal || "点击添加电子印章"}
                            </button>
                          </div>
                          <div className="review-admin-form-grid two">
                            <label>
                              <span>审核日期</span>
                              <input
                                type="date"
                                value={reportDraft.signedDate}
                                onChange={(event) =>
                                  setReportDraft((current) => ({
                                    ...current,
                                    signedDate: event.target.value,
                                  }))
                                }
                              />
                            </label>
                            <label>
                              <span>审核时间</span>
                              <input
                                value={reportDraft.signedTime}
                                onChange={(event) =>
                                  setReportDraft((current) => ({
                                    ...current,
                                    signedTime: event.target.value,
                                  }))
                                }
                              />
                            </label>
                          </div>
                          <button
                            type="button"
                            className="review-admin-confirm-button"
                            onClick={confirmReportIssuance}
                          >
                            确认签发报告
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="review-admin-card">
                  <div className="review-admin-card-head">筛查报告</div>
                  <div className="review-admin-card-body">
                    <div className="review-admin-form-grid three">
                      <label>
                        <span>姓名</span>
                        <input value={String(metadataRecord?.patientName || "")} readOnly />
                      </label>
                      <label>
                        <span>性别</span>
                        <input value={getGenderLabel(metadataRecord?.gender)} readOnly />
                      </label>
                      <label>
                        <span>教育年限</span>
                        <input value={String(metadataRecord?.educationYears || "-")} readOnly />
                      </label>
                    </div>
                    <div className="review-admin-form-grid two">
                      <label>
                        <span>患者编号</span>
                        <input value={detail.patientId} readOnly />
                      </label>
                      <label>
                        <span>筛查时间</span>
                        <input value={formatTimeLabel(detail.startedAt) || "-"} readOnly />
                      </label>
                    </div>

                    <div className="review-admin-form-grid two">
                      <label>
                        <span>自动总分</span>
                        <input
                          value={
                            automaticTotalLabel
                          }
                          readOnly
                        />
                      </label>
                      <label>
                        <span>人工总分</span>
                        <input
                          value={
                            manualOverrideCount > 0
                              ? `${manualTotal} / ${automaticTotal?.maxScore || 30}`
                              : "未人工改分"
                          }
                          readOnly
                        />
                      </label>
                    </div>

                    <label className="review-admin-field">
                      <span>主要发现</span>
                      <textarea
                        rows={7}
                        value={reportDraft.findings}
                        onChange={(event) =>
                          setReportDraft((current) => ({
                            ...current,
                            findings: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="review-admin-field">
                      <span>印象与解读</span>
                      <textarea
                        rows={4}
                        value={reportDraft.impression}
                        onChange={(event) =>
                          setReportDraft((current) => ({
                            ...current,
                            impression: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="review-admin-field">
                      <span>建议</span>
                      <textarea
                        rows={4}
                        value={reportDraft.recommendations}
                        onChange={(event) =>
                          setReportDraft((current) => ({
                            ...current,
                            recommendations: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="review-admin-field">
                      <span>审核人</span>
                      <input
                        value={reportDraft.reviewer}
                        onChange={(event) =>
                          setReportDraft((current) => ({
                            ...current,
                            reviewer: event.target.value,
                          }))
                        }
                      />
                    </label>
                  </div>
                </div>

                <div className="review-admin-report-sidebar">
                  <div className="review-admin-card">
                    <div className="review-admin-card-head">分域速览</div>
                    <div className="review-admin-card-body compact">
                      {domainRows.map((row) => {
                        const percent = toPercent(row.score, row.maxScore);
                        return (
                          <div className="review-admin-report-score-row" key={`report-${row.key}`}>
                            <span>{row.label}</span>
                            <div className="review-admin-report-score-bar">
                              <div
                                className={`review-admin-report-score-fill ${getScoreTone(percent)}`}
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                            <strong>
                              {row.score}/{row.maxScore}
                            </strong>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="review-admin-card">
                    <div className="review-admin-card-head">审核状态</div>
                    <div className="review-admin-card-body compact">
                      <div className="review-admin-sign-box">
                        <span>当前草稿仅保存在本地浏览器。</span>
                        <button type="button" onClick={saveDraft}>
                          保存草稿
                        </button>
                        <button type="button" onClick={() => void downloadSelectedReport()}>
                          导出报告 JSON
                        </button>
                      </div>
                    </div>
                  </div>

                  <details className="review-admin-card review-admin-raw-card">
                    <summary className="review-admin-card-head">原始结果</summary>
                    <div className="review-admin-card-body compact">
                      <JsonBlock value={detail.results || {}} />
                    </div>
                  </details>
                </div>
              </div>
            ) : null}
          </div>

          <div className="review-admin-actionbar">
            <button onClick={saveDraft} disabled={!detail}>
              保存草稿
            </button>
            <button onClick={() => void downloadSelectedReport()} disabled={!detail || reportDownloading}>
              {reportDownloading ? "导出中..." : "导出报告"}
            </button>
            <button onClick={() => void loadData()} disabled={loading}>
              {loading ? "刷新中..." : "刷新数据"}
            </button>
            {selectedPatient ? (
              <button onClick={() => void exportPatient(selectedPatient.patientId)}>导出患者</button>
            ) : null}
            {detail ? (
              <button className="danger" onClick={() => void removeSession(detail.sessionId)}>
                删除当前记录
              </button>
            ) : null}
          </div>
        </section>
      </div>

      <footer className="review-admin-statusbar">
        <span className="ok-dot" />
        <span>{statusMessage}</span>
        <span>|</span>
        <span>量表 {getBatteryLabel(detail)}</span>
        <span>|</span>
        <span>当前记录 {detail?.sessionId || "-"}</span>
        <span>|</span>
        <span>待复核 {reviewFlags.length} 项</span>
      </footer>
      {referencePreview ? (
        <div className="review-admin-modal-backdrop" onClick={() => setReferencePreview(null)}>
          <div
            className="review-admin-modal review-admin-reference-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="review-admin-modal-head">
              <div>
                <h3>{referencePreview.title}</h3>
                <p>{referencePreview.subtitle}</p>
              </div>
              <button type="button" onClick={() => setReferencePreview(null)}>
                关闭
              </button>
            </div>
            <div className="review-admin-modal-body review-admin-reference-body">
              <div className="review-admin-reference-image-wrap">
                <img
                  className="review-admin-reference-image"
                  src={referencePreview.imageUrl}
                  alt={referencePreview.title}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {historyCompareOpen ? (
        <div
          className="review-admin-modal-backdrop"
          onClick={() => setHistoryCompareOpen(false)}
        >
          <div
            className="review-admin-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="review-admin-modal-head">
              <div>
                <h3>历史记录对比</h3>
                <p>当前患者既往筛查记录。可点击“打开”切换到对应报告继续复核。</p>
              </div>
              <button type="button" onClick={() => setHistoryCompareOpen(false)}>
                关闭
              </button>
            </div>
            <div className="review-admin-modal-body">
              {historyComparisonRows.length > 0 ? (
                historyComparisonRows.map((row) => (
                  <div className="review-admin-history-row" key={row.sessionId}>
                    <div>
                      <strong>{toTitle(row.title, `筛查记录 ${row.sessionId}`)}</strong>
                      <p>
                        {formatTimeLabel(row.updatedAt || row.startedAt) || "-"} · 阶段{" "}
                        {row.stage || "-"} · 音频 {row.audioUploadCount || 0} · 结果{" "}
                        {row.resultCount || 0}
                      </p>
                    </div>
                    <div className="review-admin-history-actions">
                      <span className={`review-admin-status ${row.isActive ? "running" : "done"}`}>
                        {row.isActive ? "进行中" : "已结束"}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryCompareOpen(false);
                          void openSession(row.sessionId);
                        }}
                      >
                        打开
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="review-admin-empty">该患者暂无其他历史筛查记录。</div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
