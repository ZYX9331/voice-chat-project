import { useCallback, useState } from "react";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useSseDrivenMocaStage } from "@features/ad-test/hooks/useSseDrivenMocaStage";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import { AsrTranscriptPanel } from "@shared/asr/AsrTranscriptPanel";

type RecallPhase = "free_recall" | "cued_recall" | "done";
type RecallStep = "category" | "multiple_choice" | "free_recall";
type RecallSummary = {
  free_recalled: string[];
  category_cued: string[];
  mc_cued: string[];
  not_recalled: string[];
  free_score: number | null;
  mis_total: number | null;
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

const EMPTY_SUMMARY: RecallSummary = {
  free_recalled: [],
  category_cued: [],
  mc_cued: [],
  not_recalled: [],
  free_score: null,
  mis_total: null,
};

function readString(payload: Record<string, unknown>, key: string) {
  return typeof payload[key] === "string" ? String(payload[key]) : "";
}

function readStringArray(payload: Record<string, unknown>, key: string) {
  return Array.isArray(payload[key])
    ? payload[key].filter((item): item is string => typeof item === "string")
    : undefined;
}

function readRecallPhase(payload: Record<string, unknown>): RecallPhase | null {
  const phase = readString(payload, "phase");
  return phase === "free_recall" || phase === "cued_recall" || phase === "done" ? phase : null;
}

function readRecallStep(payload: Record<string, unknown>): RecallStep | null {
  const step = readString(payload, "step");
  return step === "category" || step === "multiple_choice" || step === "free_recall" ? step : null;
}

function mergeSummary(current: RecallSummary, payload: Record<string, unknown>): RecallSummary {
  return {
    free_recalled: readStringArray(payload, "free_recalled") ?? current.free_recalled,
    category_cued: readStringArray(payload, "category_cued") ?? current.category_cued,
    mc_cued: readStringArray(payload, "mc_cued") ?? current.mc_cued,
    not_recalled: readStringArray(payload, "not_recalled") ?? current.not_recalled,
    free_score: typeof payload.free_score === "number" ? payload.free_score : current.free_score,
    mis_total: typeof payload.mis_total === "number" ? payload.mis_total : current.mis_total,
  };
}

export default function MocaRecallStage({
  stage,
  title,
  description,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: Props) {
  const [recallPhase, setRecallPhase] = useState<RecallPhase>("free_recall");
  const [currentStep, setCurrentStep] = useState<RecallStep>("free_recall");
  const [promptLabel, setPromptLabel] = useState("自由回忆");
  const [showStopButton, setShowStopButton] = useState(false);
  const [summary, setSummary] = useState<RecallSummary>(EMPTY_SUMMARY);

  const updatePromptContext = useCallback((payload: Record<string, unknown>) => {
    const label = readString(payload, "label");
    const phase = readRecallPhase(payload);
    const step = readRecallStep(payload);
    if (label) setPromptLabel(label);
    if (phase) setRecallPhase(phase);
    if (step) setCurrentStep(step);
  }, []);

  const handleTaskComplete = useCallback(
    (payload: Record<string, unknown>) => {
      setRecallPhase("done");
      setShowStopButton(false);
      setSummary((current) => mergeSummary(current, payload));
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
    streamPath: "/api/v1/ad-test/recall/stream",
    initPath: "/api/v1/ad-test/recall/init",
    submitPath: "/api/v1/ad-test/recall/segment",
    stopPath: "/api/v1/ad-test/recall/stop",
    audioDonePath: "/api/v1/ad-test/recall/audio-done",
    audioFileName: `stage${stage}-recall.webm`,
    defaultTimeoutSeconds: 15,
    getAudioUrl: (file) => getAssessmentBankAssetUrl("moca-8.3-mandarin", `tts-audio/${file}`),
    onRecordingStateChange,
    uploadStatusText: "正在上传音频并识别...",
    emptyTranscriptText: "(no clear speech detected)",
    transcriptUnavailableText: "(transcript unavailable)",
    shouldUseFreeSilence: (payload) => readRecallPhase(payload) === "free_recall",
    onPlayAudio: updatePromptContext,
    onStartRecording: updatePromptContext,
    onTaskComplete: handleTaskComplete,
    customEvents: {
      show_stop_button: () => setShowStopButton(true),
      hide_stop_button: () => setShowStopButton(false),
      update_recalled: (payload) => {
        setSummary((current) => mergeSummary(current, payload));
      },
    },
    onDebugPause: () => {
      setShowStopButton(false);
    },
  });

  const phase = runtime.phase;
  const actionLabel =
    phase === "listening" && showStopButton ? "我说完了" : "认真听完指导语后作答";
  const badgeText =
    phase === "booting"
      ? "准备中"
      : phase === "playing"
        ? "正在播放"
        : phase === "thinking"
          ? "识别处理中"
          : phase === "done"
            ? "完成"
            : recallPhase === "free_recall"
              ? "自由回忆"
              : currentStep === "category"
                ? "类别提示"
                : "多选提示";

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        phase === "done" ? (
          <p className="text-center text-sm text-slate-400">等待跳转...</p>
        ) : (
          <MocaFamilyActionButton
            label={actionLabel}
            onClick={
              phase === "listening" && showStopButton
                ? () => void runtime.stopAfterCurrentRecording()
                : undefined
            }
            disabled={disabled || phase !== "listening" || !showStopButton}
            active={phase === "listening" && showStopButton}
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
            <SummaryCard title="自由回忆" words={summary.free_recalled} accent="text-slate-900" />
            <SummaryCard title="类别提示后" words={summary.category_cued} accent="text-emerald-700" />
            <SummaryCard title="多选提示后" words={summary.mc_cued} accent="text-amber-700" />
            <SummaryCard title="仍未回忆" words={summary.not_recalled} accent="text-rose-700" />
          </div>

          <div className="mt-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">当前状态</div>
            <p className="mt-2 text-base leading-7 text-slate-700">
              {phase === "booting"
                ? "正在建立连接并准备题目。"
                : phase === "playing"
                  ? "正在播放提示音，请先听完。"
                  : phase === "listening"
                    ? "请直接口头作答。自由回忆阶段可点击“我说完了”结束。"
                    : phase === "thinking"
                      ? "正在使用分段 ASR 识别本段录音。"
                      : `自由回忆得分 ${summary.free_score ?? 0}，MIS 总分 ${summary.mis_total ?? 0}。`}
            </p>
          </div>
        </div>

        <AsrTranscriptPanel
          status={runtime.transcriptStatus}
          transcript={runtime.latestTranscript}
          error={runtime.recorder.errorMessage || null}
          showDebug={false}
          debugTag="recall-ui-2026-06-04-01"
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

function SummaryCard({
  title,
  words,
  accent,
}: {
  title: string;
  words: string[];
  accent: string;
}) {
  return (
    <div className="rounded-[1.5rem] border border-slate-200 bg-white px-4 py-4 shadow-sm">
      <div className="text-xs font-semibold tracking-[0.2em] text-slate-400">{title}</div>
      <div className={`mt-2 min-h-7 text-base font-medium ${accent}`}>
        {words.length > 0 ? words.join("、") : "-"}
      </div>
    </div>
  );
}
