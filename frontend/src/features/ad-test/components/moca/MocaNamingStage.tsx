import { useEffect, useMemo, useRef, useState } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import { getAssessmentBankAssetUrl } from "@features/ad-test/api/adTestApi";
import type { TestBattery, TestStage } from "@features/ad-test/types/adTest";
import type { ChatMsg } from "@features/chat/types/chat";
import ChatMessageList from "@features/chat/components/ChatMessageList";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import {
  MOCA_NAMING_ITEMS,
  MOCA_TOTAL_STAGES,
} from "@features/ad-test/components/moca/mocaStageConfig";

type MocaNamingStageProps = {
  battery: TestBattery;
  stage: TestStage;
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

export default function MocaNamingStage({
  battery,
  stage,
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onRecordingStateChange,
  submissionAck = 0,
  disabled = false,
}: MocaNamingStageProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const [stageStartIndex] = useState(() => messages.length);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isWaitingNext, setIsWaitingNext] = useState(false);
  const pendingMoveNextRef = useRef(false);
  const pendingCompleteRef = useRef(false);
  const lastAckRef = useRef(submissionAck);

  const visibleMessages = messages.slice(stageStartIndex);
  const currentItem = useMemo(() => MOCA_NAMING_ITEMS[currentIndex], [currentIndex]);
  const imageSrc = getAssessmentBankAssetUrl(battery, currentItem.assetPath);

  useEffect(() => {
    if (submissionAck === lastAckRef.current) return;
    lastAckRef.current = submissionAck;

    if (pendingCompleteRef.current) {
      pendingCompleteRef.current = false;
      setIsWaitingNext(false);
      return;
    }

    if (!pendingMoveNextRef.current) return;
    pendingMoveNextRef.current = false;
    setCurrentIndex((value) => Math.min(value + 1, MOCA_NAMING_ITEMS.length - 1));
    setIsWaitingNext(false);
  }, [submissionAck]);

  function handleRecordingComplete(audioBlob: Blob) {
    if (currentIndex >= MOCA_NAMING_ITEMS.length - 1) {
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
    <MocaStageFrame
      stage={stage}
      title="命名"
      totalStages={MOCA_TOTAL_STAGES}
      description="依次看 3 张动物图，说出对应名称。"
      footer={
        <VoiceRecordButton
          onRecordingComplete={handleRecordingComplete}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled || isWaitingNext}
        />
      }
    >
      <div className="grid gap-5 lg:grid-cols-[1.1fr_minmax(0,0.9fr)]">
        <div className="overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-sm">
          <div className="flex h-[42vh] min-h-[18rem] items-center justify-center p-5">
            <img src={imageSrc} alt={currentItem.label} className="h-full w-full object-contain" />
          </div>
          <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 text-sm font-medium text-slate-500">
            图片 {currentIndex + 1} / {MOCA_NAMING_ITEMS.length}
          </div>
        </div>

        <div className="flex min-h-0 flex-col overflow-hidden rounded-[1.75rem] border border-slate-200 bg-slate-50">
          <ChatMessageList
            messages={visibleMessages}
            autoPlayAudioUrl={autoPlayAudioUrl}
            onAutoPlayHandled={onAutoPlayHandled}
            endRef={endRef}
          />
        </div>
      </div>
    </MocaStageFrame>
  );
}
