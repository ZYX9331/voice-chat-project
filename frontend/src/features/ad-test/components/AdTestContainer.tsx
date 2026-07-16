import type {
  AdTestAudioReadyHandler,
  TestBattery,
  TestStage,
} from "@features/ad-test/types/adTest";
import MocaDrawingStage from "@features/ad-test/components/moca/MocaDrawingStage";
import MocaNamingStage from "@features/ad-test/components/moca/MocaNamingStage";
import MocaPlaceholderStage from "@features/ad-test/components/moca/MocaPlaceholderStage";
import MocaMultiStepStage from "@features/ad-test/components/moca/MocaMultiStepStage";
import MocaSimpleVoiceStage from "@features/ad-test/components/moca/MocaSimpleVoiceStage";
import MocaFluencyStage from "@features/ad-test/components/moca/MocaFluencyStage";
import MocaAbstractionStage from "@features/ad-test/components/moca/MocaAbstractionStage";
import MocaRecallStage from "@features/ad-test/components/moca/MocaRecallStage";
import MocaOrientationStage from "@features/ad-test/components/moca/MocaOrientationStage";
import MocaLlmAssistStage from "@features/ad-test/components/moca/MocaLlmAssistStage";
import {
  MOCA_MULTI_STEP_STAGE_CONFIG,
  MOCA_SIMPLE_RECORD_STAGE_CONFIG,
  MOCA_STAGE_META,
} from "@features/ad-test/components/moca/mocaStageConfig";
import type { LlmDialogueEntryInput } from "@features/ad-test/types/llmDialogue";

function getStageTitle(stage: number) {
  return MOCA_STAGE_META.find((m) => m.stage === stage)?.title ?? `第 ${stage} 题`;
}

function getStageDescription(stage: number) {
  return MOCA_STAGE_META.find((m) => m.stage === stage)?.goal ?? "";
}

type AdTestContainerProps = {
  battery: TestBattery;
  stage: TestStage;
  isActive: boolean;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onAudioReady: AdTestAudioReadyHandler;
  onStageComplete: () => void;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    secondsLeft: number | null;
  }) => void;
  disabled?: boolean;
  serialSevensDirective?: {
    token: number;
    action: "replay_guidance" | "continue_listening" | "complete" | "give_up";
    heardNumbers: number[];
    transcript: string;
  } | null;
  onLlmDialogueEntry?: (entry: LlmDialogueEntryInput) => void;
};

export default function AdTestContainer({
  battery,
  stage,
  isActive,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onAudioReady,
  onStageComplete,
  onRecordingStateChange,
  disabled = false,
  serialSevensDirective,
  onLlmDialogueEntry,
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
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={onAutoPlayHandled}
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
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={onAutoPlayHandled}
        onAudioReady={onAudioReady}
        onRecordingStateChange={onRecordingStateChange}
        disabled={disabled}
      />
    );
  }

  if (battery === "moca-8.3-mandarin" && stage === 5) {
    return (
      <MocaPlaceholderStage
        key={`${battery}-${stage}`}
        battery={battery}
        stage={stage}
        title="记忆"
        description="完成即时学习与记忆提示阶段"
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={onAutoPlayHandled}
        onAudioReady={onAudioReady}
        onRecordingStateChange={onRecordingStateChange}
        onStageComplete={onStageComplete}
        twoTrials
        disabled={disabled}
      />
    );
  }

  if (battery === "moca-8.3-mandarin" && stage >= 9) {
    if (stage === 9) {
      return (
        <MocaAbstractionStage
          stage={stage}
          title={getStageTitle(stage)}
          description={getStageDescription(stage)}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          onStageComplete={onStageComplete}
          disabled={disabled}
          onLlmDialogueEntry={onLlmDialogueEntry}
        />
      );
    }
    if (stage === 10) {
      return (
        <MocaRecallStage
          stage={stage}
          title={getStageTitle(stage)}
          description={getStageDescription(stage)}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          onStageComplete={onStageComplete}
          disabled={disabled}
          onLlmDialogueEntry={onLlmDialogueEntry}
        />
      );
    }
    if (stage === 11) {
      return (
        <MocaOrientationStage
          stage={stage}
          title={getStageTitle(stage)}
          description={getStageDescription(stage)}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          onStageComplete={onStageComplete}
          disabled={disabled}
          onLlmDialogueEntry={onLlmDialogueEntry}
        />
      );
    }
    return (
      <MocaLlmAssistStage
        stage={stage}
        title={getStageTitle(stage)}
        description={getStageDescription(stage)}
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={onAutoPlayHandled}
        onAudioReady={onAudioReady}
        onRecordingStateChange={onRecordingStateChange}
        onStageComplete={onStageComplete}
        disabled={disabled}
      />
    );
  }

  if (battery === "moca-8.3-mandarin" && MOCA_MULTI_STEP_STAGE_CONFIG[stage]) {
    const steps = MOCA_MULTI_STEP_STAGE_CONFIG[stage];
    return (
      <MocaMultiStepStage
        key={`${battery}-${stage}`}
        battery={battery}
        stage={stage}
        title={getStageTitle(stage)}
        description={getStageDescription(stage)}
        steps={steps}
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={onAutoPlayHandled}
        onAudioReady={onAudioReady}
        onRecordingStateChange={onRecordingStateChange}
        disabled={disabled}
        serialSevensDirective={serialSevensDirective}
      />
    );
  }

  if (battery === "moca-8.3-mandarin" && MOCA_SIMPLE_RECORD_STAGE_CONFIG[stage]) {
    // Stage 8 uses its own fluency component with SSE + LLM vegetable recognition
    if (stage === 8) {
      const config = MOCA_SIMPLE_RECORD_STAGE_CONFIG[stage];
      return (
        <MocaFluencyStage
          stage={stage}
          title={config.title}
          description={config.description}
          autoPlayAudioUrl={autoPlayAudioUrl}
          onAutoPlayHandled={onAutoPlayHandled}
          onAudioReady={onAudioReady}
          onRecordingStateChange={onRecordingStateChange}
          disabled={disabled}
          onLlmDialogueEntry={onLlmDialogueEntry}
        />
      );
    }
    const config = MOCA_SIMPLE_RECORD_STAGE_CONFIG[stage];
    return (
      <MocaSimpleVoiceStage
        key={`${battery}-${stage}`}
        stage={stage}
        title={config.title}
        description={config.description}
        cards={config.cards}
        maxSeconds={config.maxSeconds}
        buttonLabel={config.buttonLabel}
        autoPlayAudioUrl={autoPlayAudioUrl}
        onAutoPlayHandled={onAutoPlayHandled}
        onAudioReady={onAudioReady}
        onRecordingStateChange={onRecordingStateChange}
        disabled={disabled}
        autoAdvanceOnRecording
      />
    );
  }

  return (
    <section className="mx-auto flex h-full w-full max-w-4xl items-center justify-center px-4 py-10">
      <p className="text-lg font-medium text-slate-600">该题库暂不支持此阶段</p>
    </section>
  );
}
