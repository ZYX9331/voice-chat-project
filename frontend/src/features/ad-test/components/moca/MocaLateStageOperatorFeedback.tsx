import RecordingPopover from "@shared/audio/RecordingPopover";
import type { AsrStatus } from "@shared/asr/useStreamAsr";

type Props = {
  status: AsrStatus;
  inputLevel: number;
};

export default function MocaLateStageOperatorFeedback({
  status,
  inputLevel,
}: Props) {
  if (status !== "recording") return null;

  return (
    <div className="moca-late-stage-operator-feedback">
      <RecordingPopover inputLevel={inputLevel} message="再次点击，结束回答" />
    </div>
  );
}
