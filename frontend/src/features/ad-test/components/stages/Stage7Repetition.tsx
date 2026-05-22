import { useEffect, useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import type { ChatMsg } from "@features/chat/types/chat";

type Stage7RepetitionProps = {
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

const TOTAL_SENTENCES = 3;
const STAGE7_GUIDANCE_TEXT =
  "接下来我会先说一句话，您听好，然后跟我说一遍同样的话。每次听完一句，再按下方按钮开始复述。";

export default function Stage7Repetition({
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  submissionAck = 0,
  disabled = false,
}: Stage7RepetitionProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const [currentSentence, setCurrentSentence] = useState(0);
  const [isComplete, setIsComplete] = useState(false);
  const [stageStartIndex] = useState(() => messages.length);
  const pendingMoveNextRef = useRef(false);
  const pendingCompleteRef = useRef(false);
  const lastAckRef = useRef(submissionAck);
  const visibleMessages = messages.slice(stageStartIndex);

  useEffect(() => {
    if (lastAckRef.current === submissionAck) return;
    lastAckRef.current = submissionAck;
    if (pendingCompleteRef.current) {
      pendingCompleteRef.current = false;
      window.setTimeout(() => {
        setIsComplete(true);
      }, 0);
      return;
    }
    if (pendingMoveNextRef.current) {
      pendingMoveNextRef.current = false;
      window.setTimeout(() => {
        setCurrentSentence((value) => Math.min(value + 1, TOTAL_SENTENCES - 1));
      }, 0);
    }
  }, [submissionAck]);

  const progressLabel = `${Math.min(currentSentence + 1, TOTAL_SENTENCES)} / ${TOTAL_SENTENCES}`;

  function handleRecordingComplete(audioBlob: Blob) {
    if (currentSentence >= TOTAL_SENTENCES - 1) {
      pendingCompleteRef.current = true;
      onAudioReady(audioBlob, { shouldAdvanceStage: true });
      return;
    }

    pendingMoveNextRef.current = true;
    onAudioReady(audioBlob, { shouldAdvanceStage: false });
  }

  return (
    <section className="mx-auto flex min-h-0 flex-1 w-full max-w-4xl flex-col px-4 py-6">
      <header className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            第7阶段 · 跟我说
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            不看前面的内容，只跟着当前这一句做复述。
          </p>
        </div>
        <div className="rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-600">
          {progressLabel}
        </div>
      </header>

      <div className="mb-4 rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 text-base leading-7 text-slate-800 shadow-sm">
        {STAGE7_GUIDANCE_TEXT}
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
          onRecordingComplete={handleRecordingComplete}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled || isComplete}
        />
      </div>
    </section>
  );
}
