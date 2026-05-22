import { useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import type { ChatMsg } from "@features/chat/types/chat";

type Stage2PictureProps = {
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

const COOKIE_THEFT_IMAGE_PATH = "/images/stage2/cookie-theft.svg";

export default function Stage2Picture({
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  disabled = false,
}: Stage2PictureProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
      <header className="mb-5">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
          第2阶段 · 看图说话
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          先说一说图里发生了什么，再补充你注意到的细节。
        </p>
      </header>

      <div className="mb-5 overflow-hidden rounded-[1.75rem] border border-slate-200 bg-slate-100">
        <div className="flex h-[40vh] min-h-[16rem] items-center justify-center p-4">
          {imageFailed ? (
            <div className="text-base font-medium text-slate-500">图片加载失败</div>
          ) : (
            <img
              src={COOKIE_THEFT_IMAGE_PATH}
              alt="Cookie Theft"
              className="h-full w-full object-contain"
              onError={() => setImageFailed(true)}
            />
          )}
        </div>
      </div>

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
