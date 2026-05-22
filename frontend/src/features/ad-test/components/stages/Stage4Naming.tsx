import { useEffect, useMemo, useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import type { ChatMsg } from "@features/chat/types/chat";

type Stage4NamingProps = {
  messages: ChatMsg[];
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: { shouldAdvanceStage?: boolean }) => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  submissionAck?: number;
  disabled?: boolean;
};

const NAMING_ITEMS = [
  { file: "01-watch", label: "手表", category: "工具/日用品", frequency: "高频" },
  { file: "02-pencil", label: "铅笔", category: "工具/文具", frequency: "高频" },
  { file: "03-glasses", label: "眼镜", category: "日用品", frequency: "高频" },
  { file: "04-scissors", label: "剪刀", category: "工具", frequency: "中频" },
  { file: "05-wrench", label: "扳手", category: "工具", frequency: "低频" },
  { file: "06-binoculars", label: "望远镜", category: "工具", frequency: "中频" },
  { file: "07-scale", label: "天平", category: "工具/科学", frequency: "低频" },
  { file: "08-rhino", label: "犀牛", category: "动物", frequency: "中频" },
  { file: "09-snail", label: "蜗牛", category: "动物", frequency: "中频" },
  { file: "10-palette", label: "调色板", category: "艺术/工具", frequency: "低频" },
] as const;

export default function Stage4Naming({
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  submissionAck = 0,
  disabled = false,
}: Stage4NamingProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [failedImageKey, setFailedImageKey] = useState<string | null>(null);
  const [isWaitingNext, setIsWaitingNext] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const pendingMoveNextRef = useRef(false);
  const pendingCompleteRef = useRef(false);
  const lastAckRef = useRef(submissionAck);

  const currentItem = useMemo(() => NAMING_ITEMS[currentIndex], [currentIndex]);
  const progressLabel = `${currentIndex + 1} / ${NAMING_ITEMS.length}`;
  const imageSrc = `/images/stage4/${currentItem.file}.svg`;
  const imageFailed = failedImageKey === currentItem.file;

  useEffect(() => {
    if (submissionAck === lastAckRef.current) return;
    lastAckRef.current = submissionAck;

    if (pendingCompleteRef.current) {
      pendingCompleteRef.current = false;
      window.setTimeout(() => {
        setIsComplete(true);
        setIsWaitingNext(false);
      }, 0);
      return;
    }

    if (!pendingMoveNextRef.current) return;
    pendingMoveNextRef.current = false;
    window.setTimeout(() => {
      setCurrentIndex((value) => Math.min(value + 1, NAMING_ITEMS.length - 1));
      setIsWaitingNext(false);
    }, 0);
  }, [submissionAck]);

  function handleRecordingComplete(audioBlob: Blob) {
    if (currentIndex >= NAMING_ITEMS.length - 1) {
      pendingCompleteRef.current = true;
      onAudioReady(audioBlob, { shouldAdvanceStage: true });
      setIsWaitingNext(true);
      return;
    }

    pendingMoveNextRef.current = true;
    onAudioReady(audioBlob, { shouldAdvanceStage: false });
    setIsWaitingNext(true);
  }

  return (
    <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
      <header className="mb-5 flex items-start justify-between gap-4">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
          第四阶段 · 这是什么
        </h2>
        <div className="rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-600">
          {progressLabel}
        </div>
      </header>

      <div className="mb-5 overflow-hidden rounded-[1.75rem] border border-slate-200 bg-slate-100">
        <div className="flex h-[36vh] min-h-[15rem] items-center justify-center p-4">
          {imageFailed ? (
            <div className="text-xl font-medium text-slate-600">{currentItem.label}</div>
          ) : (
            <img
              src={imageSrc}
              alt={currentItem.label}
              className="h-full w-full object-contain"
              onError={() => setFailedImageKey(currentItem.file)}
            />
          )}
        </div>
        <div className="border-t border-slate-200 bg-white/70 px-4 py-3 text-center text-sm font-semibold text-slate-500">
          {currentItem.category} · {currentItem.frequency}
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
          onRecordingComplete={handleRecordingComplete}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled || isWaitingNext || isComplete}
        />
      </div>
    </section>
  );
}
