import { useCallback, useState } from "react";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useSseDrivenMocaStage } from "@features/ad-test/hooks/useSseDrivenMocaStage";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import { AsrTranscriptPanel } from "@shared/asr/AsrTranscriptPanel";

type OrientationState = "DATE_OPEN" | "DATE_FOLLOWUP" | "LOCATION" | "DONE";
type OrientationScores = {
  year: number | null;
  month: number | null;
  day: number | null;
  weekday: number | null;
  place: number | null;
  city: number | null;
};
type FinalReport = {
  raw_total: number;
  education_bonus: number;
  final_total: number;
  is_normal: boolean;
};

type Props = {
  stage: TestStage;
  title: string;
  description: string;
  onAudioReady: (blob: Blob, options?: AdTestAudioReadyOptions) => void;
  onStageComplete?: () => void;
  onRecordingStateChange?: (s: { isRecording: boolean; secondsLeft: number | null }) => void;
  disabled?: boolean;
};

const DEFAULT_SCORES: OrientationScores = {
  year: null,
  month: null,
  day: null,
  weekday: null,
  place: null,
  city: null,
};

function readString(payload: Record<string, unknown>, key: string) {
  return typeof payload[key] === "string" ? String(payload[key]) : "";
}

function readState(payload: Record<string, unknown>): OrientationState | null {
  const state = readString(payload, "state");
  return state === "DATE_OPEN" || state === "DATE_FOLLOWUP" || state === "LOCATION" || state === "DONE"
    ? state
    : null;
}

function readScores(payload: Record<string, unknown>): OrientationScores {
  const scores = payload.scores && typeof payload.scores === "object"
    ? (payload.scores as Partial<OrientationScores>)
    : {};
  return {
    year: typeof scores.year === "number" ? scores.year : null,
    month: typeof scores.month === "number" ? scores.month : null,
    day: typeof scores.day === "number" ? scores.day : null,
    weekday: typeof scores.weekday === "number" ? scores.weekday : null,
    place: typeof scores.place === "number" ? scores.place : null,
    city: typeof scores.city === "number" ? scores.city : null,
  };
}

function readFinalReport(payload: Record<string, unknown>): FinalReport | null {
  if (!payload.final_report || typeof payload.final_report !== "object") return null;
  const report = payload.final_report as Partial<FinalReport>;
  if (
    typeof report.raw_total !== "number" ||
    typeof report.education_bonus !== "number" ||
    typeof report.final_total !== "number" ||
    typeof report.is_normal !== "boolean"
  ) {
    return null;
  }
  return {
    raw_total: report.raw_total,
    education_bonus: report.education_bonus,
    final_total: report.final_total,
    is_normal: report.is_normal,
  };
}

export default function MocaOrientationStage({
  stage,
  title,
  description,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: Props) {
  const [orientationState, setOrientationState] = useState<OrientationState>("DATE_OPEN");
  const [promptLabel, setPromptLabel] = useState("日期");
  const [scores, setScores] = useState<OrientationScores>(DEFAULT_SCORES);
  const [totalScore, setTotalScore] = useState<number | null>(null);
  const [finalReport, setFinalReport] = useState<FinalReport | null>(null);

  const updatePromptContext = useCallback((payload: Record<string, unknown>) => {
    const label = readString(payload, "label");
    const state = readState(payload);
    if (label) setPromptLabel(label);
    if (state) setOrientationState(state);
  }, []);

  const handleTaskComplete = useCallback(
    (payload: Record<string, unknown>) => {
      setOrientationState("DONE");
      setScores(readScores(payload));
      setTotalScore(typeof payload.total_score === "number" ? payload.total_score : 0);
      setFinalReport(readFinalReport(payload));
      onAudioReady(new Blob([], { type: "audio/webm" }), {
        shouldAdvanceStage: true,
        advanceImmediately: true,
        skipAudioUpload: true,
      });
    },
    [onAudioReady]
  );

  const runtime = useSseDrivenMocaStage({
    disabled,
    streamPath: "/api/v1/ad-test/orientation/stream",
    initPath: "/api/v1/ad-test/orientation/init",
    submitPath: "/api/v1/ad-test/orientation/respond",
    audioDonePath: "/api/v1/ad-test/orientation/audio-done",
    audioFileName: `stage${stage}-orientation.webm`,
    defaultTimeoutSeconds: 15,
    getAudioUrl: (file) => getAssessmentBankAssetUrl("moca-8.3-mandarin", `tts-audio/${file}`),
    onRecordingStateChange,
    uploadStatusText: "正在上传音频并识别...",
    emptyTranscriptText: "(timeout: no response)",
    transcriptUnavailableText: "(transcript unavailable)",
    onPlayAudio: updatePromptContext,
    onStartRecording: updatePromptContext,
    onTaskComplete: handleTaskComplete,
  });

  const phase = runtime.phase;
  const badgeText =
    phase === "booting"
      ? "准备中"
      : phase === "playing"
        ? "正在播放"
        : phase === "thinking"
          ? "识别处理中"
          : phase === "done"
            ? "完成"
            : orientationState === "DATE_OPEN"
              ? "日期"
              : orientationState === "DATE_FOLLOWUP"
                ? "日期补充"
                : "地点";

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        phase === "done" ? (
          <div className="space-y-2 text-center text-sm text-slate-400">
            <p>等待跳转...</p>
            {finalReport ? <p>MoCA 总分 {finalReport.final_total}/30</p> : null}
          </div>
        ) : (
          <MocaFamilyActionButton
            label={phase === "listening" ? "我说完了" : "认真听完指导语后作答"}
            onClick={phase === "listening" ? () => void runtime.submitCurrent() : undefined}
            disabled={disabled || phase !== "listening"}
            active={phase === "listening"}
          />
        )
      }
    >
      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="flex min-h-0 flex-col rounded-[1.75rem] border border-slate-200 bg-slate-50 p-6">
          <div className="rounded-[1.5rem] bg-white px-5 py-4 shadow-sm">
            <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">{badgeText}</div>
            <div className="mt-2 text-2xl font-semibold text-slate-900">{promptLabel}</div>
            {runtime.secondsLeft !== null ? (
              <div className="mt-2 text-sm text-slate-500">剩余 {runtime.secondsLeft} 秒</div>
            ) : null}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <ScoreCard title="年份" score={scores.year} />
            <ScoreCard title="月份" score={scores.month} />
            <ScoreCard title="日期" score={scores.day} />
            <ScoreCard title="星期" score={scores.weekday} />
            <ScoreCard title="地点" score={scores.place} />
            <ScoreCard title="城市" score={scores.city} />
          </div>

          <div className="mt-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">当前状态</div>
            <p className="mt-2 text-base leading-7 text-slate-700">
              {phase === "booting"
                ? "正在建立连接并准备题目。"
                : phase === "playing"
                  ? "正在播放提示音，请先听完。"
                  : phase === "listening"
                    ? "请直接口头作答，系统会在您结束后识别。"
                    : phase === "thinking"
                      ? "正在使用分段 ASR 识别本段录音。"
                      : `定向得分 ${totalScore ?? 0}/6，MoCA 总分 ${finalReport?.final_total ?? 0}/30。`}
            </p>
            {finalReport ? (
              <p className="mt-2 text-sm text-slate-500">
                原始分 {finalReport.raw_total}，教育年限加分 {finalReport.education_bonus}，
                最终分 {finalReport.final_total}，{finalReport.is_normal ? "达到 26 分阈值" : "低于 26 分阈值"}。
              </p>
            ) : null}
          </div>
        </div>

        <AsrTranscriptPanel
          status={runtime.transcriptStatus}
          transcript={runtime.latestTranscript}
          error={runtime.recorder.errorMessage || null}
          showDebug={false}
          debugTag="orientation-ui-2026-06-04-01"
          debug={{
            wsUrl: "",
            hasToken: false,
            inputSampleRate: 0,
            sentChunks: 0,
            inputRms: Number(runtime.recorder.inputLevel.toFixed(4)),
            serverReceivedChunks: 0,
          }}
          label="分段识别"
        />
      </div>
    </MocaStageFrame>
  );
}

function ScoreCard({ title, score }: { title: string; score: number | null }) {
  return (
    <div className="rounded-[1.5rem] border border-slate-200 bg-white px-4 py-4 shadow-sm">
      <div className="text-xs font-semibold tracking-[0.2em] text-slate-400">{title}</div>
      <div className="mt-2 text-2xl font-semibold text-slate-900">
        {score === null ? "-" : `${score}/1`}
      </div>
    </div>
  );
}
