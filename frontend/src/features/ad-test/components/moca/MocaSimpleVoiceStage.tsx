import { useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import type { TestStage } from "@features/ad-test/types/adTest";
import type { ChatMsg } from "@features/chat/types/chat";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import { MOCA_TOTAL_STAGES } from "@features/ad-test/components/moca/mocaStageConfig";

type MocaSimpleVoiceStageProps = {
  stage: TestStage;
  title: string;
  description: string;
  messages: ChatMsg[];
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: { shouldAdvanceStage?: boolean }) => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  disabled?: boolean;
  cards?: string[];
  maxSeconds?: number;
  buttonLabel?: string;
};

export default function MocaSimpleVoiceStage({
  stage,
  title,
  description,
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
  cards = [],
  maxSeconds,
  buttonLabel,
}: MocaSimpleVoiceStageProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const [stageStartIndex] = useState(() => messages.length);
  const visibleMessages = messages.slice(stageStartIndex);

  return (
    <MocaStageFrame
      stage={stage}
      title={title}
      totalStages={MOCA_TOTAL_STAGES}
      description={description}
      footer={
        <div className="space-y-3">
          {buttonLabel ? (
            <div className="text-center text-sm font-medium text-slate-500">
              {buttonLabel}
            </div>
          ) : null}
          <VoiceRecordButton
            onRecordingComplete={(audioBlob) => {
              onAudioReady(audioBlob, { shouldAdvanceStage: true });
            }}
            maxSeconds={maxSeconds}
            showCountdown={typeof maxSeconds === "number" && maxSeconds > 0}
            onRecordingStateChange={onRecordingStateChange}
            disabled={disabled}
          />
        </div>
      }
    >
      {cards.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-3">
          {cards.map((card) => (
            <div
              key={card}
              className="rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base font-medium text-slate-700 shadow-sm"
            >
              {card}
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[1.75rem] border border-slate-200 bg-slate-50">
        <ChatMessageList
          messages={visibleMessages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          endRef={endRef}
        />
      </div>
    </MocaStageFrame>
  );
}
