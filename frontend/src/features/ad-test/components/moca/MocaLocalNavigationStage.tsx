import { useEffect, useRef, useState, type ReactNode } from "react";
import VoiceRecordButton from "@features/ad-test/components/VoiceRecordButton";
import MocaStageFrame from "@features/ad-test/components/moca/MocaStageFrame";
import {
  createMocaClickAudioPlan,
  resolveMocaLocalUnitEntry,
  type MocaLocalNavigationUnit,
  type MocaLocalUnitEntry,
  type MocaLocalUnitState,
} from "@features/ad-test/components/moca/mocaLocalNavigation";
import {
  getAssessmentBankAssetUrl,
} from "@features/ad-test/api/adTestApi";
import { useMocaPromptFlowController } from "@features/ad-test/hooks/useMocaPromptFlowController";
import type { DrawingArtifactPayload } from "@features/ad-test/types/adTest";

type Props = {
  unit: MocaLocalNavigationUnit;
  entry: MocaLocalUnitEntry;
  state: MocaLocalUnitState;
  renderFirstDrawing?: () => ReactNode;
  onComplete: () => void;
  onUnitMounted?: (unitId: string) => void;
};

function CompletedUnit({
  unit,
  drawingArtifact,
}: {
  unit: MocaLocalNavigationUnit;
  drawingArtifact?: DrawingArtifactPayload;
}) {
  const drawingPreviewUrl = drawingArtifact?.svgContent.trim()
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
        drawingArtifact.svgContent
      )}`
    : "";
  const message =
    unit.kind === "voice"
      ? "录音已完成"
      : unit.kind === "click"
        ? "点击作答已完成"
        : drawingPreviewUrl
          ? "绘图已保存"
          : "本单元没有成功保存的绘图，当前为空完成态";

  return (
    <MocaStageFrame
      stage={unit.stage}
      title={unit.label}
      totalStages={11}
      description=""
      participantTitle={unit.label}
      compact
      footer={
        <button type="button" disabled className="moca-task-submit">
          {message}
        </button>
      }
    >
      <div className="flex min-h-[30vh] items-center justify-center rounded-3xl border border-slate-200 bg-slate-50 p-8 text-center text-lg font-semibold text-slate-600">
        {unit.kind === "drawing" && drawingPreviewUrl ? (
          <img
            src={drawingPreviewUrl}
            alt="已成功保存的绘图"
            className="max-h-[45vh] max-w-full"
          />
        ) : (
          message
        )}
      </div>
    </MocaStageFrame>
  );
}

function VoiceUnit({ unit, onComplete }: Pick<Props, "unit" | "onComplete">) {
  const [finishing, setFinishing] = useState(false);
  const { autoStartCount, isPromptBusy, startFlow, cancelFlow } =
    useMocaPromptFlowController();

  useEffect(() => {
    startFlow(
      unit.audioAssets.map((asset) => ({
        audioUrl: getAssessmentBankAssetUrl("moca-8.3-mandarin", asset),
      })),
      { autoStartRecordingOnEnd: true }
    );
    return cancelFlow;
  }, [cancelFlow, startFlow, unit.audioAssets]);

  const finish = () => {
    if (finishing) return;
    setFinishing(true);
    const completionItems = (unit.completionAudioAssets ?? []).map((asset) => ({
      audioUrl: getAssessmentBankAssetUrl("moca-8.3-mandarin", asset),
    }));
    if (completionItems.length === 0) {
      onComplete();
      return;
    }
    startFlow(completionItems, { onSequenceEnd: () => onComplete() });
  };

  return (
    <MocaStageFrame
      stage={unit.stage}
      title={unit.label}
      totalStages={11}
      description=""
      participantTitle={unit.label}
      compact
      footer={
        <VoiceRecordButton
          onRecordingComplete={finish}
          disabled={isPromptBusy || finishing}
          autoStopOnSilence={false}
          autoStart
          autoStartTrigger={autoStartCount}
          variant="wechatTap"
        />
      }
    >
      {unit.visualAssetPath ? (
        <div className="flex min-h-[30vh] items-center justify-center">
          <img
            src={getAssessmentBankAssetUrl(
              "moca-8.3-mandarin",
              unit.visualAssetPath
            )}
            alt=""
            className="max-h-[48vh] max-w-full object-contain"
          />
        </div>
      ) : (
        <div className="flex min-h-[30vh] items-center justify-center text-lg text-slate-500">
          请听完提示后作答
        </div>
      )}
    </MocaStageFrame>
  );
}

function ClickUnit({ unit, onComplete }: Pick<Props, "unit" | "onComplete">) {
  const [active, setActive] = useState(false);
  const [clickCount, setClickCount] = useState(0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const { startFlow, cancelFlow } = useMocaPromptFlowController();

  useEffect(() => {
    const plan = createMocaClickAudioPlan(unit);
    const toFlowItems = (assets: string[]) =>
      assets.map((asset) => ({
        audioUrl: getAssessmentBankAssetUrl("moca-8.3-mandarin", asset),
      }));
    const startActiveMaterial = () => {
      startFlow(toFlowItems(plan.activeAudioAssets), {
        onSequenceStart: () => setActive(true),
        onSequenceEnd: () => {
          setActive(false);
          onCompleteRef.current();
        },
        onSequenceError: () => setActive(false),
      });
    };
    startFlow(toFlowItems(plan.introAudioAssets), {
      onSequenceEnd: startActiveMaterial,
    });
    return cancelFlow;
  }, [cancelFlow, startFlow, unit]);

  return (
    <MocaStageFrame
      stage={unit.stage}
      title={unit.label}
      totalStages={11}
      description=""
      participantTitle={unit.label}
      compact
    >
      <button
        type="button"
        disabled={!active}
        onClick={() => setClickCount((count) => count + 1)}
        className="mx-auto flex h-52 w-full max-w-5xl items-center justify-center rounded-[2rem] bg-slate-900 text-xl font-semibold text-white disabled:bg-slate-200 disabled:text-slate-400"
      >
        {active ? `点击这里（已点击 ${clickCount} 次）` : "请等待警觉性素材开始"}
      </button>
    </MocaStageFrame>
  );
}

export default function MocaLocalNavigationStage(props: Props) {
  useEffect(() => {
    props.onUnitMounted?.(props.unit.id);
  }, [props.onUnitMounted, props.unit.id]);

  const entry = resolveMocaLocalUnitEntry(
    props.unit,
    props.entry,
    props.state
  );
  if (entry.resourcePolicy === "none") {
    return (
      <CompletedUnit
        unit={props.unit}
        drawingArtifact={props.state.drawingArtifact}
      />
    );
  }
  if (props.unit.kind === "drawing") {
    return props.renderFirstDrawing ? (
      props.renderFirstDrawing()
    ) : (
      <MocaStageFrame
        stage={props.unit.stage}
        title={props.unit.label}
        totalStages={11}
        description=""
        participantTitle={props.unit.label}
        compact
      >
        <div className="flex min-h-[30vh] items-center justify-center text-slate-500">
          本地绘图组件尚未接入
        </div>
      </MocaStageFrame>
    );
  }
  if (props.unit.kind === "click") {
    return <ClickUnit unit={props.unit} onComplete={props.onComplete} />;
  }
  return <VoiceUnit unit={props.unit} onComplete={props.onComplete} />;
}
