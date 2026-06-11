import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";
import type { TestStage } from "@features/ad-test/types/adTest";

type MocaLlmAssistStageProps = {
  stage: TestStage;
  title: string;
  description: string;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: { shouldAdvanceStage?: boolean }) => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  onStageComplete: () => void;
  disabled?: boolean;
};

export default function MocaLlmAssistStage({
  stage,
  title,
  description,
  autoPlayAudioUrl: _autoPlayAudioUrl,
  onAutoPlayHandled: _onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  onStageComplete,
  disabled = false,
}: MocaLlmAssistStageProps) {
  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        <div className="space-y-4">
          <VoiceRecordButton
            onRecordingComplete={(audioBlob) => {
              onAudioReady(audioBlob, { shouldAdvanceStage: false });
            }}
            onRecordingStateChange={onRecordingStateChange}
            disabled={disabled}
            autoStopOnSilence={false}
            variant="wechatTap"
          />
          <button
            type="button"
            onClick={onStageComplete}
            className="mx-auto flex h-14 w-full max-w-2xl items-center justify-center rounded-full border border-slate-300 bg-white px-6 text-base font-semibold text-slate-700 shadow-sm hover:border-slate-400 hover:bg-slate-50"
            disabled={disabled}
          >
            完成本题，进入下一题
          </button>
        </div>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col rounded-[1.75rem] border border-slate-200 bg-slate-50 p-6">
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-md rounded-[1.75rem] bg-white px-6 py-5 shadow-sm">
            <div className="text-2xl font-semibold text-slate-800">指导语音</div>
            <p className="mt-2 text-base text-slate-500">认真倾听指导语后作答。</p>
          </div>
        </div>
      </div>
    </MocaStageFrame>
  );
}
