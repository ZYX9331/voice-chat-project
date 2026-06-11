import { useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import type { ChatMsg } from "@features/chat/types/chat";

type Stage5MemoryProps = {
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

const STAGE5_GUIDANCE_TEXT =
  "请您回想一下，前面看过的图片里都有什么，刚才见过的那些物品都叫什么名字。想到什么就说什么，不着急，慢慢想。";

export default function Stage5Memory({
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: Stage5MemoryProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const [stageStartIndex] = useState(() => messages.length);
  const visibleMessages = messages.slice(stageStartIndex);

  return (
    <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
      <header className="mb-5">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
          第5阶段 · 回忆一下
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          不看前面的内容，直接回忆刚才出现过的图和物品名称。
        </p>
      </header>

      <div className="mb-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base leading-7 text-slate-800 shadow-sm">
        {STAGE5_GUIDANCE_TEXT}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[1.75rem] border border-slate-200 bg-slate-50">
        <ChatMessageList
          messages={visibleMessages}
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
