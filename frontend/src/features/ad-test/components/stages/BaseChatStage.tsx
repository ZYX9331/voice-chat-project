import { useRef } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import type { ChatMsg } from "@features/chat/types/chat";

type BaseChatStageProps = {
  title: string;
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

export default function BaseChatStage({
  title,
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: BaseChatStageProps) {
  const endRef = useRef<HTMLDivElement | null>(null);

  return (
    <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
      <header className="mb-5">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h2>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[1.75rem] border border-slate-200 bg-slate-50">
        <ChatMessageList
          messages={messages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          endRef={endRef}
        />
      </div>

      <div className="mt-6">
        <VoiceRecordButton
          onRecordingComplete={(audioBlob) => {
            onAudioReady(audioBlob);
          }}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled}
        />
      </div>
    </section>
  );
}
