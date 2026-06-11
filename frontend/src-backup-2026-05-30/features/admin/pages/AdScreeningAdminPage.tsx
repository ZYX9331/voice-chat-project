import { useCallback, useEffect, useMemo, useState } from "react";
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
  setAdminUnauthorizedHandler,
  type AdminAdPatient,
  type AdminAdSessionDetail,
  type AdminAdSessionMeta,
} from "@features/admin/api/adminApi";
import {
  formatStageScore,
  getStageAnswer,
  getMocaStageDrawingUrl,
  getMocaStageEvaluation,
  getMocaStageScore,
  getStageList,
  getStageQuestion,
  getStageQuestionDisplay,
  getStage3Breakdown,
  getStage3SerialSevens,
  getStage3TrialDetails,
  getStage3Vigilance,
  getStageResult,
  isMocaBattery,
  groupAudioUploadsByStage,
  groupStageConversationTurns,
  groupStageChats,
} from "@features/admin/utils/adScreeningAdmin";
import { formatTimeLabel, resolveAudioUrl } from "@features/chat/utils/chatUtils";
import type { AuthUser } from "@features/auth/api/authApi";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import MocaAdminStageCard from "@features/admin/components/MocaAdminStageCard";
import AdminStageConversationSection from "@features/admin/components/AdminStageConversationSection";

type AdScreeningAdminPageProps = {
  currentUser: AuthUser | null;
  onLogout?: () => void;
};

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function JsonBlock({ value }: { value: unknown }) {
  return <pre className="ad-admin-json">{JSON.stringify(value ?? {}, null, 2)}</pre>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function NumberBadge({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="ad-admin-score-badge">
      <span>{label}</span>
      <strong>{value == null ? "-" : String(value)}</strong>
    </div>
  );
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
  const [manualStageScores, setManualStageScores] = useState<Record<number, number>>({});
  const [error, setError] = useState("");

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
      const firstPatientId = patientData.items?.[0]?.patientId || "";
      setSelectedPatientId((current) => current || firstPatientId);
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

  const selectedPatient = useMemo(
    () => patients.find((item) => item.patientId === selectedPatientId) || null,
    [patients, selectedPatientId]
  );

  const patientSessions = useMemo(() => {
    if (!selectedPatientId) return sessions;
    return sessions.filter((item) => item.patientId === selectedPatientId);
  }, [selectedPatientId, sessions]);

  const uploadsByStage = useMemo(() => groupAudioUploadsByStage(detail), [detail]);
  const stageChats = useMemo(() => groupStageChats(detail), [detail]);
  const stageConversationTurns = useMemo(() => groupStageConversationTurns(detail), [detail]);
  const isMocaSession = useMemo(() => isMocaBattery(detail), [detail]);
  const stageList = useMemo(() => getStageList(detail), [detail]);
  const stage3Breakdown = useMemo(() => getStage3Breakdown(detail), [detail]);
  const stage3DigitTrials = useMemo(() => getStage3TrialDetails(detail, "digit_span_trials"), [detail]);
  const stage3Vigilance = useMemo(() => getStage3Vigilance(detail), [detail]);
  const stage3SerialSevens = useMemo(() => getStage3SerialSevens(detail), [detail]);

  useEffect(() => {
    setManualStageScores({});
  }, [selectedSessionId]);

  const getStageScore = useCallback(
    (stage: number) =>
      formatStageScore(stage, detail, (uploadsByStage.get(stage) || []).length > 0),
    [detail, uploadsByStage]
  );

  const openSession = useCallback(async (sessionId: string) => {
    if (!sessionId) return;
    setSelectedSessionId(sessionId);
    setDetail(null);
    setDetailLoading(true);
    setError("");
    try {
      setDetail(await fetchAdminAdSessionDetail(sessionId));
    } catch (loadError: unknown) {
      setError(getErrorMessage(loadError, "筛查记录详情加载失败。"));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const selectPatient = useCallback((patientId: string) => {
    setSelectedPatientId(patientId);
    setSelectedSessionId("");
    setDetail(null);
  }, []);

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
    } catch (exportError: unknown) {
      setError(getErrorMessage(exportError, "音频数据导出失败。"));
    } finally {
      setAudioExporting(false);
    }
  }, [audioExporting]);

  const exportPatient = useCallback(async (patientId: string) => {
    setError("");
    try {
      const { blob, filename } = await exportAdminAdPatientZip(patientId);
      downloadBlob(blob, filename);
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
      if (!window.confirm(`确认删除受试者 ${patientId} 及其全部筛查记录？`)) return;
      setError("");
      try {
        await deleteAdminAdPatient(patientId);
        if (selectedPatientId === patientId) {
          setSelectedPatientId("");
          setSelectedSessionId("");
          setDetail(null);
        }
        await loadData();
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
      if (!window.confirm("确认删除这次筛查记录？")) return;
      setError("");
      try {
        await deleteAdminAdSession(sessionId);
        if (selectedSessionId === sessionId) {
          setSelectedSessionId("");
          setDetail(null);
        }
        await loadData();
      } catch (deleteError: unknown) {
        setError(getErrorMessage(deleteError, "筛查记录删除失败。"));
      } finally {
        setSessionMenuOpenFor("");
      }
    },
    [loadData, selectedSessionId]
  );

  const finalReport = detail?.results?.finalReport as
    | {
        scale?: {
          mocaExact?: {
            domainScores?: Record<string, unknown>;
            total_30?: number;
            totalWithEducation_30?: number;
            educationBonusApplied?: number;
            isMoCAExact?: boolean;
            note?: string;
          };
          mocaLike?: {
            domainScores?: Record<string, unknown>;
            observedTotal_23?: number;
            estimatedTotal_30?: number;
            estimatedTotalWithEducation_30?: number;
            educationBonusApplied?: number;
            isMoCAExact?: boolean;
            note?: string;
          };
          mocaPartial?: {
            domainScores?: Record<string, unknown>;
            observedVisuospatialExecutive_5?: number;
            observedVisuospatialExecutiveMax_5?: number;
            isPartialMoCA?: boolean;
            note?: string;
          };
        };
        mocaCoverage?: {
          covered?: string[];
          missing_or_weak?: string[];
          question_bank_improvements?: string[];
        };
      }
    | undefined;
  const mocaExact = finalReport?.scale?.mocaExact;
  const mocaLike = finalReport?.scale?.mocaLike;
  const mocaPartial = finalReport?.scale?.mocaPartial;
  const coverage = finalReport?.mocaCoverage;
  const conversationalStages = useMemo(
    () => stageList.filter((stage) => stage >= 4),
    [stageList]
  );
  const mocaManualTotal = useMemo(() => {
    if (!isMocaSession) return 0;
    return stageList.reduce((sum, stage) => {
      const base = getMocaStageScore(detail, stage);
      const override = manualStageScores[stage];
      return sum + (typeof override === "number" ? override : base.score);
    }, 0);
  }, [detail, isMocaSession, manualStageScores, stageList]);
  const mocaDrawingManualTotal = useMemo(() => {
    if (!isMocaSession) return 0;
    return [1, 2, 3].reduce((sum, stage) => {
      const base = getMocaStageScore(detail, stage);
      const override = manualStageScores[stage];
      return sum + (typeof override === "number" ? override : base.score);
    }, 0);
  }, [detail, isMocaSession, manualStageScores]);

  if (currentUser?.role !== "admin") {
    return (
      <main className="ad-admin-shell">
        <div className="ad-admin-denied">
          <h1>需要管理员权限</h1>
          <button onClick={() => navigate("/companion")}>返回伴聊</button>
        </div>
      </main>
    );
  }

  return (
    <main className="ad-admin-shell desktop-ui">
      <header className="ad-admin-topbar">
        <div>
          <p className="ad-admin-eyebrow">AD 语音筛查</p>
          <h1>筛查管理后台</h1>
        </div>
        <div className="ad-admin-actions">
          <button onClick={() => void exportAllAudio()} disabled={audioExporting}>
            {audioExporting ? "导出中..." : "导出全部录音"}
          </button>
          <button onClick={() => navigate("/ad-test")}>进入筛查</button>
          <button onClick={() => navigate("/companion")}>返回伴聊</button>
          {coarsePointer && isFullscreenSupported ? (
            <button
              onClick={() => {
                void toggleFullscreen();
              }}
            >
              {isFullscreen ? "退出全屏" : "进入全屏"}
            </button>
          ) : null}
          <button onClick={loadData} disabled={loading}>
            {loading ? "刷新中..." : "刷新"}
          </button>
          {onLogout ? <button onClick={onLogout}>退出</button> : null}
        </div>
      </header>

      {error ? <div className="ad-admin-error">{error}</div> : null}

      <section className="ad-admin-layout">
        <aside className="ad-admin-panel ad-admin-patient-panel">
          <div className="ad-admin-panel-head">
            <h2>受试者</h2>
            <span>{patients.length}</span>
          </div>
          <div className="ad-admin-list">
            {patients.map((patient) => (
              <div
                key={patient.patientId}
                className={`ad-admin-list-item ${selectedPatientId === patient.patientId ? "active" : ""}`}
                onClick={() => selectPatient(patient.patientId)}
                role="button"
                tabIndex={0}
              >
                <div className="ad-admin-list-row">
                  <strong>{patient.patientId}</strong>
                  <div className="ad-admin-menu-wrap">
                    <button
                      type="button"
                      className="ad-admin-menu-trigger"
                      onClick={(event) => {
                        event.stopPropagation();
                        setPatientMenuOpenFor((current) =>
                          current === patient.patientId ? "" : patient.patientId
                        );
                        setSessionMenuOpenFor("");
                      }}
                    >
                      ⋯
                    </button>
                    {patientMenuOpenFor === patient.patientId ? (
                      <div className="ad-admin-menu" onClick={(event) => event.stopPropagation()}>
                        <button type="button" onClick={() => void exportPatient(patient.patientId)}>
                          导出
                        </button>
                        <button
                          type="button"
                          className="danger"
                          onClick={() => void removePatient(patient.patientId)}
                        >
                          删除
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
                <span>
                  {patient.sessionCount} 次筛查 · 最近 {formatTimeLabel(patient.updatedAt)}
                </span>
              </div>
            ))}
            {patients.length === 0 && !loading ? (
              <div className="ad-admin-empty">暂无筛查受试者。</div>
            ) : null}
          </div>
        </aside>

        <section className="ad-admin-panel ad-admin-session-panel">
          <div className="ad-admin-panel-head">
            <h2>{selectedPatient ? `编号 ${selectedPatient.patientId}` : "筛查记录"}</h2>
            <span>{patientSessions.length}</span>
          </div>

          {selectedPatient ? (
            <div className="ad-admin-patient-summary">
              <div>
                <span>操作员</span>
                <strong>{(selectedPatient.operatorUserIds || []).join(", ") || "-"}</strong>
              </div>
              <div>
                <span>活跃筛查</span>
                <strong>{selectedPatient.activeSessionCount}</strong>
              </div>
              <div>
                <span>更新时间</span>
                <strong>{formatTimeLabel(selectedPatient.updatedAt) || "-"}</strong>
              </div>
            </div>
          ) : null}

          <div className="ad-admin-list">
            {patientSessions.map((session) => {
              const sessionId = getSessionId(session);
              return (
                <div
                  key={sessionId}
                  className={`ad-admin-session-item ${selectedSessionId === sessionId ? "active" : ""}`}
                  onClick={() => void openSession(sessionId)}
                  role="button"
                  tabIndex={0}
                >
                  <div className="ad-admin-list-row">
                    <strong>{session.title || sessionId}</strong>
                    <div className="ad-admin-session-actions">
                      <span>{formatTimeLabel(session.updatedAt)}</span>
                      <div className="ad-admin-menu-wrap">
                        <button
                          type="button"
                          className="ad-admin-menu-trigger"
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
                          <div className="ad-admin-menu" onClick={(event) => event.stopPropagation()}>
                            <button type="button" onClick={() => void exportSession(sessionId)}>
                              导出
                            </button>
                            <button
                              type="button"
                              className="danger"
                              onClick={() => void removeSession(sessionId)}
                            >
                              删除
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <div className="ad-admin-session-metrics">
                    <span>阶段 {session.stage || "-"}</span>
                    <span>音频 {session.audioUploadCount || 0}</span>
                    <span>结果 {session.resultCount || 0}</span>
                  </div>
                </div>
              );
            })}
            {patientSessions.length === 0 && !loading ? (
              <div className="ad-admin-empty">该受试者暂无筛查记录。</div>
            ) : null}
          </div>
        </section>

        <section className="ad-admin-panel ad-admin-detail-panel">
          <div className="ad-admin-panel-head">
            <h2>详情</h2>
            {detailLoading ? <span>加载中...</span> : null}
          </div>

          {!detail && !detailLoading ? (
            <div className="ad-admin-empty">选择一条筛查记录查看题目、作答和评分。</div>
          ) : null}

          {detail ? (
            <>
              <div className="ad-admin-detail-header">
                <h3>{detail.title || detail.sessionId}</h3>
                <div>
                  <span>受试者 {detail.patientId}</span>
                  <span>操作员 {detail.operatorUserId || "-"}</span>
                  <span>{detail.isActive ? "进行中" : "已结束"}</span>
                </div>
                <button
                  type="button"
                  className="ad-admin-report-button"
                  onClick={() => void downloadSelectedReport()}
                  disabled={reportDownloading}
                >
                  {reportDownloading ? "导出中..." : "导出报告 JSON"}
                </button>
              </div>

              {detail.metadata && Object.keys(detail.metadata).length > 0 ? (
                <details className="ad-admin-result ad-admin-metadata" open>
                  <summary>筛查元数据</summary>
                  <JsonBlock value={detail.metadata} />
                </details>
              ) : null}

              {mocaExact ? (
                <section className="ad-admin-scale-panel">
                  <h4>MoCA 8.3 自动评分</h4>
                  <div className="ad-admin-score-grid">
                    <NumberBadge label="Total /30" value={mocaExact.total_30} />
                    <NumberBadge
                      label="Edu-adjusted /30"
                      value={mocaExact.totalWithEducation_30}
                    />
                    <NumberBadge
                      label="Education Bonus"
                      value={mocaExact.educationBonusApplied}
                    />
                    <NumberBadge
                      label="Manual Total /30"
                      value={`${mocaManualTotal} / 30`}
                    />
                  </div>
                  <details className="ad-admin-result" open>
                    <summary>分域得分与覆盖分析</summary>
                    <JsonBlock
                      value={{
                        domainScores: mocaExact.domainScores || {},
                        isMoCAExact: mocaExact.isMoCAExact,
                        note: mocaExact.note,
                        coverage: coverage || {},
                      }}
                    />
                  </details>
                </section>
              ) : null}

              {mocaLike ? (
                <section className="ad-admin-scale-panel">
                  <h4>MoCA-like 自动评分（量表部分）</h4>
                  <div className="ad-admin-score-grid">
                    <NumberBadge label="Observed /23" value={mocaLike.observedTotal_23} />
                    <NumberBadge label="Estimated /30" value={mocaLike.estimatedTotal_30} />
                    <NumberBadge
                      label="Edu-adjusted /30"
                      value={mocaLike.estimatedTotalWithEducation_30}
                    />
                    <NumberBadge
                      label="Education Bonus"
                      value={mocaLike.educationBonusApplied}
                    />
                  </div>
                  <details className="ad-admin-result" open>
                    <summary>分域得分与覆盖分析</summary>
                    <JsonBlock
                      value={{
                        domainScores: mocaLike.domainScores || {},
                        isMoCAExact: mocaLike.isMoCAExact,
                        note: mocaLike.note,
                        coverage: coverage || {},
                      }}
                    />
                  </details>
                </section>
              ) : null}

              {mocaPartial ? (
                <section className="ad-admin-scale-panel">
                  <h4>MoCA 8.3 前三题自动评分</h4>
                  <div className="ad-admin-score-grid">
                    <NumberBadge
                      label="Total /5"
                      value={`${mocaDrawingManualTotal} / ${
                        mocaPartial.observedVisuospatialExecutiveMax_5 ?? 5
                      }`}
                    />
                    <NumberBadge
                      label="Auto /5"
                      value={`${mocaPartial.observedVisuospatialExecutive_5 ?? "-"} / ${
                        mocaPartial.observedVisuospatialExecutiveMax_5 ?? 5
                      }`}
                    />
                    <NumberBadge label="Partial" value={mocaPartial.isPartialMoCA ? "Yes" : "No"} />
                  </div>
                  <details className="ad-admin-result" open>
                    <summary>分项得分</summary>
                    <JsonBlock
                      value={{
                        domainScores: mocaPartial.domainScores || {},
                        note: mocaPartial.note,
                      }}
                    />
                  </details>
                </section>
              ) : null}

              {isMocaSession ? (
                <div className="moca-admin-stage-grid">
                  {stageList
                    .filter((stage) => stage <= 3)
                    .map((stage) => {
                    const stageScore = getMocaStageScore(detail, stage);
                    return (
                      <MocaAdminStageCard
                        key={`moca-stage-${stage}`}
                        stage={stage}
                        title={getStageQuestion(detail, stage)}
                        question={getStageQuestion(detail, stage)}
                        drawingUrl={getMocaStageDrawingUrl(detail, stage)}
                        score={
                          typeof manualStageScores[stage] === "number"
                            ? manualStageScores[stage]
                            : stageScore.score
                        }
                        maxScore={stageScore.maxScore}
                        onScoreChange={(nextScore) =>
                          setManualStageScores((current) => ({ ...current, [stage]: nextScore }))
                        }
                      />
                    );
                  })}
                </div>
              ) : null}

              {conversationalStages.length > 0 ? (
                <section className="ad-admin-conversation-page">
                  {conversationalStages.map((stage) => (
                    <AdminStageConversationSection
                      key={`conversation-stage-${stage}`}
                      stage={stage}
                      question={getStageQuestionDisplay(detail, stage)}
                      score={getStageScore(stage)}
                      turns={stageConversationTurns.get(stage) || []}
                    />
                  ))}
                </section>
              ) : null}

              <div className="ad-admin-stage-grid">
                {stageList.map((stage) => {
                  const uploads = uploadsByStage.get(stage) || [];
                  const trackA = detail.results?.trackA?.[String(stage)];
                  const trackB = detail.results?.trackB?.[String(stage)];
                  const stageResult = getStageResult(detail, stage);
                  const mocaScoring = isMocaSession ? asRecord(stageResult?.scoring) : null;
                  const mocaEvaluation = isMocaSession ? getMocaStageEvaluation(detail, stage) : null;
                  const isConversationStage = !isMocaSession && stage >= 4;
                  return (
                    <article
                      className={`ad-admin-stage-card ${
                        isMocaSession || isConversationStage ? "moca-hidden-raw-card" : ""
                      }`}
                      key={stage}
                    >
                      <header>
                        <h4>阶段 {stage}</h4>
                        <span>{uploads.length} 条录音</span>
                      </header>

                      <div className="ad-admin-clinical-qa">
                        <div className="ad-admin-clinical-row">
                          <strong>题目</strong>
                          <p>{getStageQuestion(detail, stage)}</p>
                        </div>
                        <div className="ad-admin-clinical-row">
                          <strong>作答</strong>
                          <p>{getStageAnswer(detail, uploadsByStage, stage)}</p>
                        </div>
                        <div className="ad-admin-clinical-row">
                          <strong>分数</strong>
                          <p>{getStageScore(stage)}</p>
                        </div>
                      </div>

                      {uploads.length > 0 ? (
                        <details className="ad-admin-result">
                          <summary>录音与转写明细</summary>
                          <div className="ad-admin-audio-list">
                            {uploads.map((upload) => (
                              <div className="ad-admin-audio-item" key={upload.id || upload.messageId}>
                                {upload.publicUrl ? (
                                  <audio controls src={resolveAudioUrl(upload.publicUrl)} />
                                ) : null}
                                <div className="ad-admin-transcript">
                                  <strong>转写</strong>
                                  <p>{upload.transcript || "暂无转写"}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </details>
                      ) : null}

                      {trackA || trackB ? (
                        <details className="ad-admin-result">
                          <summary>结构化结果</summary>
                          {!isMocaSession && stage === 3 && stageResult ? (
                            <div className="ad-admin-audio-list">
                              <div className="ad-admin-transcript">
                                <strong>子项得分</strong>
                                {stage3Breakdown.length > 0 ? (
                                  <ul>
                                    {stage3Breakdown.map((item) => (
                                      <li key={item.category}>
                                        {item.category}: {item.correct}/{item.total}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p>暂无 Stage3 得分明细</p>
                                )}
                              </div>
                              <div className="ad-admin-transcript">
                                <strong>数字广度逐题明细</strong>
                                {stage3DigitTrials.length > 0 ? (
                                  <ul>
                                    {stage3DigitTrials.map((item, idx) => (
                                      <li key={`digit-${idx}`}>
                                        {String(item.instruction || item.trialId || `试题 ${idx + 1}`)}：
                                        期望 {Array.isArray(item.expectedDigits) ? item.expectedDigits.join(" ") : "-"}；
                                        实际 {Array.isArray(item.selectedDigits) && item.selectedDigits.length > 0 ? item.selectedDigits.join(" ") : "-"}；
                                        {item.isCorrect ? "正确" : "错误"}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p>暂无数字广度明细</p>
                                )}
                              </div>
                              <div className="ad-admin-transcript">
                                <strong>警觉性结果</strong>
                                <p>
                                  命中 {String(stage3Vigilance?.hits ?? 0)}；
                                  漏点 {String(stage3Vigilance?.misses ?? 0)}；
                                  误点 {String(stage3Vigilance?.falsePositives ?? 0)}；
                                  总错误 {String(stage3Vigilance?.errorCount ?? 0)}
                                </p>
                                <p>
                                  目标数字 {String(stage3Vigilance?.targetDigit ?? "-")}；
                                  期望位置 {Array.isArray(stage3Vigilance?.expectedIndices) ? stage3Vigilance.expectedIndices.join(", ") : "-"}；
                                  实际点击 {Array.isArray(stage3Vigilance?.selectedIndices) && stage3Vigilance.selectedIndices.length > 0 ? stage3Vigilance.selectedIndices.join(", ") : "-"}
                                </p>
                              </div>
                              <div className="ad-admin-transcript">
                                <strong>连续减 7 结果</strong>
                                <p>
                                  正确 {String(stage3SerialSevens?.correctCount ?? 0)} / {Array.isArray(stage3SerialSevens?.expectedAnswers) ? stage3SerialSevens.expectedAnswers.length : 0}
                                </p>
                                <p>
                                  起始值 {String(stage3SerialSevens?.startNumber ?? "-")}；
                                  期望答案 {Array.isArray(stage3SerialSevens?.expectedAnswers) ? stage3SerialSevens.expectedAnswers.join(", ") : "-"}；
                                  实际答案 {Array.isArray(stage3SerialSevens?.answers) && stage3SerialSevens.answers.length > 0 ? stage3SerialSevens.answers.join(", ") : "-"}
                                </p>
                              </div>
                            </div>
                          ) : null}
                          {isMocaSession && stageResult ? (
                            <div className="ad-admin-audio-list">
                              <div className="ad-admin-transcript">
                                <strong>自动评分摘要</strong>
                                <p>{getStageScore(stage)}</p>
                              </div>
                              {mocaEvaluation ? (
                                <div className="ad-admin-transcript">
                                  <strong>评分解释</strong>
                                  <p>{mocaEvaluation.summary}</p>
                                  {mocaEvaluation.criteria.length > 0 ? (
                                    <ul>
                                      {mocaEvaluation.criteria.map((item) => (
                                        <li key={`${stage}-${item.label}`}>
                                          {item.passed ? "通过" : "未通过"} · {item.label}
                                          {item.detail ? `：${item.detail}` : ""}
                                        </li>
                                      ))}
                                    </ul>
                                  ) : null}
                                </div>
                              ) : null}
                              {stage === 1 ? (
                                <div className="ad-admin-transcript">
                                  <strong>连线顺序</strong>
                                  <p>
                                    {Array.isArray(mocaScoring?.sequence)
                                      ? (mocaScoring.sequence as unknown[])
                                          .map((item) => String(item))
                                          .join(" -> ")
                                      : "暂无"}
                                  </p>
                                </div>
                              ) : null}
                              {stage === 2 ? (
                                <div className="ad-admin-transcript">
                                  <strong>床图判定</strong>
                                  <p>
                                    {JSON.stringify(
                                      mocaScoring?.criteria || {},
                                      null,
                                      2
                                    )}
                                  </p>
                                </div>
                              ) : null}
                              {stage === 3 ? (
                                <div className="ad-admin-transcript">
                                  <strong>钟表判定</strong>
                                  <p>
                                    轮廓 {String(mocaScoring?.outlineScore ?? "-")}/1 ·
                                    数字 {String(mocaScoring?.numbersScore ?? "-")}/1 ·
                                    指针 {String(mocaScoring?.handsScore ?? "-")}/1
                                  </p>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                          <JsonBlock value={{ trackA, trackB }} />
                        </details>
                      ) : null}
                    </article>
                  );
                })}
              </div>

              <section className="ad-admin-stage-chats">
                <h4>分阶段聊天记录</h4>
                {stageList.map((stage) => {
                  const records = stageChats.get(stage) || [];
                  return (
                    <details className="ad-admin-result" key={`chat-stage-${stage}`}>
                      <summary>阶段 {stage} 对话记录（{records.length} 条）</summary>
                      {records.length === 0 ? (
                        <p className="ad-admin-empty">暂无聊天记录</p>
                      ) : (
                        <div className="ad-admin-chat-list">
                          {records.map((item, idx) => (
                            <div className={`ad-admin-chat-item ${item.role}`} key={`${stage}-${idx}`}>
                              <strong>{item.role === "assistant" ? "系统" : "受试者"}</strong>
                              <p>{item.text}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </details>
                  );
                })}
              </section>

              <details className="ad-admin-result final">
                <summary>最终报告 / 原始结果</summary>
                <JsonBlock value={detail.results || {}} />
              </details>
            </>
          ) : null}
        </section>
      </section>

    </main>
  );
}
