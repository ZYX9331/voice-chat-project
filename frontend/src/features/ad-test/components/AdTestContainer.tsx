import type { TestStage } from "@features/ad-test/types/adTest";
import type { TestBattery } from "@features/ad-test/types/adTest";
import Stage1Chat from "@features/ad-test/components/stages/Stage1Chat";
import Stage2Picture from "@features/ad-test/components/stages/Stage2Picture";
import Stage3Comprehension from "@features/ad-test/components/stages/Stage3Comprehension";
import Stage4Naming from "@features/ad-test/components/stages/Stage4Naming";
import Stage5Memory from "@features/ad-test/components/stages/Stage5Memory";
import Stage6VFT from "@features/ad-test/components/stages/Stage6VFT";
import Stage7Repetition from "@features/ad-test/components/stages/Stage7Repetition";
import MocaDrawingStage from "@features/ad-test/components/moca/MocaDrawingStage";
import MocaNamingStage from "@features/ad-test/components/moca/MocaNamingStage";
import MocaPlaceholderStage from "@features/ad-test/components/moca/MocaPlaceholderStage";
import MocaSimpleVoiceStage from "@features/ad-test/components/moca/MocaSimpleVoiceStage";
import {
  MOCA_PLACEHOLDER_STAGE_CONFIG,
  MOCA_SIMPLE_RECORD_STAGE_CONFIG,
} from "@features/ad-test/components/moca/mocaStageConfig";
import type { ChatMsg } from "@features/chat/types/chat";

type AdTestContainerProps = {
  battery: TestBattery;
  stage: TestStage;
  isActive: boolean;
  messages: ChatMsg[];
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: (blob: Blob, options?: { shouldAdvanceStage?: boolean }) => void;
  onStageComplete: () => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  stageSubmissionAck?: number;
  disabled?: boolean;
};

export default function AdTestContainer({
  battery,
  stage,
  isActive,
  messages,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onStageComplete,
  onRecordingStateChange,
  stageSubmissionAck = 0,
  disabled = false,
}: AdTestContainerProps) {
  if (!isActive) {
    return (
      <section className="mx-auto flex h-full w-full max-w-4xl items-center justify-center px-4 py-10">
        <p className="text-lg font-medium text-slate-600">测试已结束</p>
      </section>
    );
  }

  if (battery === "moca-8.3-mandarin" && stage <= 3) {
    return (
      <MocaDrawingStage
        key={`${battery}-${stage}`}
        stage={stage}
        battery={battery}
        onStageComplete={onStageComplete}
        disabled={disabled}
      />
    );
  }

  if (battery === "moca-8.3-mandarin" && stage === 4) {
    return (
      <MocaNamingStage
        battery={battery}
        stage={stage}
        messages={messages}
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={onAutoPlayHandled}
        onAudioReady={onAudioReady}
        onRecordingStateChange={onRecordingStateChange}
        submissionAck={stageSubmissionAck}
        disabled={disabled}
      />
    );
  }

  if (battery === "moca-8.3-mandarin" && MOCA_SIMPLE_RECORD_STAGE_CONFIG[stage]) {
    const config = MOCA_SIMPLE_RECORD_STAGE_CONFIG[stage];
    return (
      <MocaSimpleVoiceStage
        stage={stage}
        title={config.title}
        description={config.description}
        cards={config.cards}
        maxSeconds={config.maxSeconds}
        buttonLabel={config.buttonLabel}
        messages={messages}
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={onAutoPlayHandled}
        onAudioReady={onAudioReady}
        onRecordingStateChange={onRecordingStateChange}
        disabled={disabled}
      />
    );
  }

  if (battery === "moca-8.3-mandarin" && MOCA_PLACEHOLDER_STAGE_CONFIG[stage]) {
    const config = MOCA_PLACEHOLDER_STAGE_CONFIG[stage];
    return (
      <MocaPlaceholderStage
        stage={stage}
        title={config.title}
        description={config.description}
        cards={config.cards}
        onStageComplete={onStageComplete}
        disabled={disabled}
      />
    );
  }

  switch (stage) {
    case 1:
      return (
        <Stage1Chat
          messages={messages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled}
        />
      );
    case 2:
      return (
        <Stage2Picture
          messages={messages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled}
        />
      );
    case 3:
      return (
        <Stage3Comprehension
          onStageComplete={onStageComplete}
          disabled={disabled}
        />
      );
    case 4:
      return (
        <Stage4Naming
          messages={messages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          submissionAck={stageSubmissionAck}
          disabled={disabled}
        />
      );
    case 5:
      return (
        <Stage5Memory
          messages={messages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled}
        />
      );
    case 6:
      return (
        <Stage6VFT
          messages={messages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled}
        />
      );
    case 7:
      return (
        <Stage7Repetition
          messages={messages}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          submissionAck={stageSubmissionAck}
          disabled={disabled}
        />
      );
    default:
      return null;
  }
}
