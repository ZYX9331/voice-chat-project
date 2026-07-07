import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import MocaFamilyActionButton from "@features/ad-test/components/moca/MocaFamilyActionButton";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import { useRealtimeAsrTask } from "@features/ad-test/hooks/useRealtimeAsrTask";
import type { AdTestAudioReadyOptions, TestStage } from "@features/ad-test/types/adTest";
import { AsrTranscriptPanel } from "@shared/asr/AsrTranscriptPanel";

type Props = {
  stage: TestStage;
  title: string;
  description: string;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: AdTestAudioReadyOptions) => void;
  onRecordingStateChange?: (s: { isRecording: boolean; secondsLeft: number | null }) => void;
  disabled?: boolean;
};

export default function MocaFluencyStage({
  stage,
  title,
  description,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: Props) {
  const runtime = useRealtimeAsrTask({
    stage,
    disabled,
    autoPlayAudioUrl,
    onAutoPlayHandled,
    onAudioReady,
    onRecordingStateChange,
  });

  const phase = runtime.phase;

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        phase === "finished" ? (
          <p className="text-center text-sm text-slate-400">
            {runtime.errorMessage ? "录音保存失败，请重试本题。" : "等待跳转..."}
          </p>
        ) : (
          <MocaFamilyActionButton
            label={
              phase === "counting"
                ? "我说完了"
                : phase === "submitting"
                  ? "处理中..."
                  : "开始 1 分钟作答"
            }
            onClick={
              phase === "ready" && !runtime.isPromptBusy && !disabled
                ? () => void runtime.startTest()
                : phase === "counting"
                  ? () => void runtime.submitEarly("manual_stop")
                  : undefined
            }
            disabled={disabled || runtime.isPromptBusy || phase === "submitting"}
            active={phase === "counting"}
          />
        )
      }
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <div className="rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base leading-7 text-slate-800 shadow-sm">
          请您从现在开始，在一分钟内尽量多说蔬菜的名字。想到一个说一个，重复的不算。
        </div>

        <div className="rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 text-center shadow-sm">
          <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">
            {phase === "ready" ? "准备开始" : phase === "counting" ? "最长剩余时间" : "完成"}
          </div>
          <div className="mt-3 text-6xl font-semibold tracking-tight text-slate-900">
            {runtime.secondsLeft}
          </div>
          <div className="text-base font-medium text-slate-500">秒</div>
        </div>

        <AsrTranscriptPanel
          status={runtime.asr.status}
          transcript={runtime.asr.transcript}
          error={runtime.asr.error}
          debug={runtime.asr.debug}
          label="实时转写"
          showDebug={false}
          debugTag="fluency-ui-2026-06-04-01"
        />

        {phase === "submitting" ? (
          <p className="text-center text-sm text-slate-500">正在结束作答并保存录音...</p>
        ) : null}

        {phase === "ready" && runtime.isPromptBusy ? (
          <p className="text-center text-sm text-slate-500">请先听完指导语</p>
        ) : null}

        {runtime.errorMessage ? (
          <p className="text-center text-sm text-rose-600">{runtime.errorMessage}</p>
        ) : null}
      </div>
    </MocaStageFrame>
  );
}
