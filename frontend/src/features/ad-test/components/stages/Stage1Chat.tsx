import BaseChatStage from "@features/ad-test/components/stages/BaseChatStage";
import type { ChatMsg } from "@features/chat/types/chat";

type Stage1ChatProps = {
  messages: ChatMsg[];
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: { shouldAdvanceStage?: boolean }) => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  disabled?: boolean;
};

export default function Stage1Chat(props: Stage1ChatProps) {
  return <BaseChatStage title="第一阶段 · 日常对话" {...props} />;
}
