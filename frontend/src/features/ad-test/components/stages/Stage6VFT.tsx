import { useCallback, useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import type { ChatMsg } from "@features/chat/types/chat";

type Stage6VFTProps = {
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

const STAGE6_GUIDANCE_TEXT =
  "请您从现在开始，在一分钟内尽量多说动物的名字。想到一个说一个，重复的不算，不着急，直接开始就可以。";

export default function Stage6VFT({
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: Stage6VFTProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [stageStartIndex] = useState(() => messages.length);
  const visibleMessages = messages.slice(stageStartIndex);

  const handleRecordingStateChange = useCallback(
    (state: { isRecording: boolean; secondsLeft: number | null }) => {
      setIsRecording(state.isRecording);
      setSecondsLeft(state.secondsLeft ?? 60);
    },
    []
  );

  return (
    <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
      <header className="mb-5">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
          第6阶段 · 说动物
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          不看前面的内容，直接开始连续说出你想到的动物名称。
        </p>
      </header>

      <div className="mb-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base leading-7 text-slate-800 shadow-sm">
        {STAGE6_GUIDANCE_TEXT}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[1.75rem] border border-slate-200 bg-slate-50">
        <ChatMessageList
          messages={visibleMessages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          endRef={endRef}
        />
      </div>

      {isRecording ? (
        <div className="mt-6 rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 text-center shadow-sm">
          <div className="text-sm font-semibold tracking-[0.2em] text-slate-500">
            剩余时间
          </div>
          <div className="mt-3 text-6xl font-semibold tracking-tight text-slate-900">
            {secondsLeft}
          </div>
          <div className="text-base font-medium text-slate-500">秒</div>
        </div>
      ) : null}

      <div className="mt-6">
        <VoiceRecordButton
          onRecordingComplete={onAudioReady}
          maxSeconds={60}
          showCountdown
          hideInternalCountdown
          onRecordingStateChange={(state) => {
            handleRecordingStateChange(state);
            onRecordingStateChange?.(state);
          }}
          disabled={disabled}
        />
      </div>
    </section>
  );
}
