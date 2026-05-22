import { useMemo, useState } from "react";
import {
  getAssessmentBankAssetUrl,
  saveDrawingStageResult,
} from "@features/ad-test/api/adTestApi";
import SketchCanvas from "@features/ad-test/components/moca/SketchCanvas";
import {
  getMocaDrawingTask,
  type MocaDrawingTaskConfig,
} from "@features/ad-test/components/moca/mocaTaskConfig";
import type {
  DrawingArtifactPayload,
  TestBattery,
  TestStage,
} from "@features/ad-test/types/adTest";

type MocaDrawingStageProps = {
  stage: TestStage;
  battery: TestBattery;
  onStageComplete: () => void;
  disabled?: boolean;
};

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function getVisibleTaskHeading(stage: TestStage) {
  return `第 ${stage} 题`;
}

function ExamplePanel({
  assetUrl,
  title,
}: {
  assetUrl: string;
  title: string;
}) {
  return (
    <aside className="moca-example-panel">
      <div className="moca-example-head">例图</div>
      <div className="moca-example-card">
        <img src={assetUrl} alt={title} />
      </div>
    </aside>
  );
}

export default function MocaDrawingStage({
  stage,
  battery,
  onStageComplete,
  disabled = false,
}: MocaDrawingStageProps) {
  const task = useMemo<MocaDrawingTaskConfig | null>(() => getMocaDrawingTask(stage), [stage]);
  const [artifact, setArtifact] = useState<DrawingArtifactPayload | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  if (!task) {
    return (
      <section className="moca-task-shell">
        <div className="moca-task-card">
          <p className="moca-task-error">当前 MoCA 题目配置缺失。</p>
        </div>
      </section>
    );
  }

  const resolvedTask = task;

  const assetUrl = resolvedTask.backgroundAssetPath
    ? getAssessmentBankAssetUrl(battery, resolvedTask.backgroundAssetPath)
    : "";

  async function handleSaveAndContinue() {
    if (!artifact || disabled || isSaving) return;
    setIsSaving(true);
    setErrorMessage("");
    try {
      await saveDrawingStageResult({
        stage,
        taskId: resolvedTask.taskId,
        taskName: resolvedTask.title,
        taskType: resolvedTask.taskType,
        battery,
        promptText: resolvedTask.promptText,
        drawing: artifact,
      });
      onStageComplete();
    } catch (error: unknown) {
      setErrorMessage(getErrorMessage(error, "保存作答失败，请稍后重试。"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="moca-task-shell">
      <div className="moca-task-card">
        <header className="moca-task-header">
          <div>
            <div className="moca-task-index">MoCA 8.3 · 第 {stage} 题</div>
            <h2>{getVisibleTaskHeading(stage)}</h2>
            <p>请听指导语后作答。</p>
          </div>
          <div className="moca-task-badge">
            <span>{stage}</span>
            <small>/ 3</small>
          </div>
        </header>

        <div
          className={`moca-task-body ${resolvedTask.backgroundMode === "example" ? "with-example" : ""}`}
        >
          {resolvedTask.backgroundMode === "example" && assetUrl ? (
            <ExamplePanel assetUrl={assetUrl} title={resolvedTask.title} />
          ) : null}

          <div className="moca-drawing-board">
            <SketchCanvas
              width={resolvedTask.canvasWidth}
              height={resolvedTask.canvasHeight}
              backgroundImageUrl={resolvedTask.backgroundMode === "overlay" ? assetUrl : undefined}
              overlayOpacity={resolvedTask.backgroundMode === "overlay" ? 0.92 : 1}
              backgroundContain
              disabled={disabled || isSaving}
              onChange={setArtifact}
            />
          </div>
        </div>

        {errorMessage ? <div className="moca-task-error">{errorMessage}</div> : null}

        <footer className="moca-task-footer">
          <div className="moca-task-hint">
            直接在画布上作答。系统会保存笔画轨迹和矢量图，供后续批改与复核使用。
          </div>
          <button
            type="button"
            className="moca-task-submit"
            onClick={() => void handleSaveAndContinue()}
            disabled={disabled || isSaving || !artifact}
          >
            {isSaving ? "保存中..." : stage === 3 ? "提交并完成本轮" : "保存并进入下一题"}
          </button>
        </footer>
      </div>
    </section>
  );
}
