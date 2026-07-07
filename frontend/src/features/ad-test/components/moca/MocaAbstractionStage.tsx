import { useCallback, useState } from "react";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useSseDrivenMocaStage } from "@features/ad-test/hooks/useSseDrivenMocaStage";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import { AsrTranscriptPanel } from "@shared/asr/AsrTranscriptPanel";

type Scores = {
  pair1: number | null;
  pair2: number | null;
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

const AUDIO_BASE = "/api/v1/ad-test/banks/moca-8.3-mandarin/assets/tts-audio";
const DEFAULT_LABEL = "练习题：桔子和香蕉";
const DEFAULT_SCORES: Scores = { pair1: null, pair2: null };

function readLabel(payload: Record<string, unknown>) {
  return typeof payload.label === "string" ? payload.label : "";
}

function readScores(payload: Record<string, unknown>): Scores {
  const scores = payload.scores && typeof payload.scores === "object"
    ? (payload.scores as Partial<Scores>)
    : {};
  return {
    pair1: typeof scores.pair1 === "number" ? scores.pair1 : null,
    pair2: typeof scores.pair2 === "number" ? scores.pair2 : null,
  };
}

export default function MocaAbstractionStage({
  stage,
  title,
  description,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: Props) {
  const [promptLabel, setPromptLabel] = useState(DEFAULT_LABEL);
  const [scores, setScores] = useState<Scores>(DEFAULT_SCORES);

  const handleTaskComplete = useCallback(
    (payload: Record<string, unknown>) => {
      setScores(readScores(payload));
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
    streamPath: "/api/v1/ad-test/abstraction/stream",
    initPath: "/api/v1/ad-test/abstraction/init",
    submitPath: "/api/v1/ad-test/abstraction/respond",
    audioDonePath: "/api/v1/ad-test/abstraction/audio-done",
    audioFileName: `stage${stage}-abstraction.webm`,
    defaultTimeoutSeconds: 30,
    getAudioUrl: (file) => `${AUDIO_BASE}/${file}`,
    onRecordingStateChange,
    uploadStatusText: "正在上传音频并识别...",
    emptyTranscriptText: "(timeout: no response)",
    transcriptUnavailableText: "(transcript unavailable)",
    onPlayAudio: (payload) => {
      const label = readLabel(payload);
      if (label) setPromptLabel(label);
    },
    onStartRecording: (payload) => {
      const label = readLabel(payload);
      if (label) setPromptLabel(label);
    },
    onTaskComplete: handleTaskComplete,
    onDebugPause: () => {
      setScores(DEFAULT_SCORES);
    },
  });

  const phase = runtime.phase;
  const transcriptStatus = runtime.transcriptStatus;
  const scoreText = (score: number | null) => {
    if (score === null) return "-";
    return score === 1 ? "正确" : "未得分";
  };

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
            label={phase === "listening" ? "我说完了" : "认真听完指导语后作答"}
            onClick={phase === "listening" ? () => void runtime.submitCurrent() : undefined}
            disabled={disabled || phase !== "listening"}
            active={phase === "listening"}
          />
        )
      }
    >
      <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col px-4 py-6">
        <div className="mt-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base leading-7 text-slate-800 shadow-sm">
          我会告诉您两个词语。请告诉我，它们属于哪一类。
        </div>

        <div className="mt-6 rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 text-center shadow-sm">
          <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">
            {phase === "booting"
              ? "准备中"
              : phase === "playing"
                ? "正在播放"
                : phase === "listening"
                  ? "请作答"
                  : phase === "thinking"
                    ? "识别处理中"
                    : "完成"}
          </div>
          <div className="mt-3 text-lg font-semibold text-slate-700">{promptLabel}</div>
          {phase === "listening" && runtime.secondsLeft !== null ? (
            <div className="mt-2 text-sm text-slate-500">剩余 {runtime.secondsLeft} 秒</div>
          ) : null}
          <div className="mt-2 text-sm text-slate-500">
            题目 1：{scoreText(scores.pair1)} | 题目 2：{scoreText(scores.pair2)}
          </div>
        </div>

        <div className="mt-6">
          <AsrTranscriptPanel
            status={transcriptStatus}
            transcript={runtime.latestTranscript}
            error={runtime.recorder.errorMessage || null}
            showDebug={false}
            debugTag="abstraction-ui-2026-06-04-01"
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
      </div>
    </MocaStageFrame>
  );
}
