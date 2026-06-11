import { useEffect, useMemo, useRef, useState } from "react";
import {
  getAssessmentBankAssetUrl,
  saveDrawingStageResult,
} from "@features/ad-test/api/adTestApi";
import SketchCanvas from "@features/ad-test/components/moca/SketchCanvas";
import {
  projectSourcePointToCanvas,
  resolveBackgroundPlacement,
  type DrawingViewportContract,
} from "@features/ad-test/components/moca/drawingViewport";
import {
  getMocaDrawingTask,
  type MocaDrawingTaskConfig,
} from "@features/ad-test/components/moca/mocaTaskConfig";
import type {
  DrawingArtifactPayload,
  TestBattery,
  TestStage,
} from "@features/ad-test/types/adTest";
import { playExclusiveAudioUrl } from "@shared/audio/exclusiveAudio";
import { useCompatibility } from "@shared/runtime/useCompatibility";
import { getErrorMessage } from "@shared/errorUtils";

type MocaDrawingStageProps = {
  stage: TestStage;
  battery: TestBattery;
  autoPlayAudioUrl: string;
  onAutoPlayHandled: () => void;
  onStageComplete: () => void;
  onPrevStage?: () => void;
  disabled?: boolean;
};

function getVisibleTaskHeading(stage: TestStage) {
  return `第 ${stage} 题`;
}

const TRAIL_FLASH_TIMELINE = [
  { id: "digit-one", startMs: 11000, durationMs: 2000, cx: 92, cy: 24, r: 18 },
  { id: "hanzi-five", startMs: 18000, durationMs: 2000, cx: 92, cy: 254, r: 18 },
] as const;

function readBlobAsDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read blob as data URL."));
    reader.readAsDataURL(blob);
  });
}

function ExamplePanel({
  assetUrl,
  title,
  flash = false,
}: {
  assetUrl: string;
  title: string;
  flash?: boolean;
}) {
  return (
    <aside className="moca-example-panel">
      <div className="moca-example-head">例图</div>
      <div className={`moca-example-card ${flash ? "flash" : ""}`}>
        <img src={assetUrl} alt={title} />
      </div>
    </aside>
  );
}

export default function MocaDrawingStage({
  stage,
  battery,
  autoPlayAudioUrl,
  onAutoPlayHandled,
  onStageComplete,
  onPrevStage,
  disabled = false,
}: MocaDrawingStageProps) {
  const task = useMemo<MocaDrawingTaskConfig | null>(() => getMocaDrawingTask(stage), [stage]);
  const [artifact, setArtifact] = useState<DrawingArtifactPayload | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [activeTrailCueId, setActiveTrailCueId] = useState<string | null>(null);
  const [showExampleFlash, setShowExampleFlash] = useState(false);
  const [exportBackgroundImageUrl, setExportBackgroundImageUrl] = useState("");
  const [isPreparingExportBackground, setIsPreparingExportBackground] = useState(false);
  const lastAutoPlayRef = useRef("");
  const lastPromptAudioUrlRef = useRef("");
  const cueTimersRef = useRef<number[]>([]);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const {
    unlockAudio,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
  } = useCompatibility();

  function resetPromptCues() {
    cueTimersRef.current.forEach((id) => window.clearTimeout(id));
    cueTimersRef.current = [];
    setActiveTrailCueId(null);
    setShowExampleFlash(false);
  }

  function schedulePromptCues() {
    if (stage === 1) {
      cueTimersRef.current = TRAIL_FLASH_TIMELINE.flatMap((cue) => {
        const startId = window.setTimeout(() => {
          setActiveTrailCueId(cue.id);
        }, cue.startMs);
        const stopId = window.setTimeout(() => {
          setActiveTrailCueId((current) => (current === cue.id ? null : current));
        }, cue.startMs + cue.durationMs);
        return [startId, stopId];
      });
    }
    if (stage === 2) {
      const flashId = window.setTimeout(() => {
        setShowExampleFlash(true);
      }, 600);
      const stopId = window.setTimeout(() => {
        setShowExampleFlash(false);
      }, 2600);
      cueTimersRef.current.push(flashId, stopId);
    }
  }

  function startPromptPlayback(target: string, clearAutoPlay = false) {
    resetPromptCues();
    return playExclusiveAudioUrl(target, {
      unlockAudio,
      stopOnDispose: false,
      onStarted: () => {
        schedulePromptCues();
        dismissAudioAutoplayBlocked();
        retryCountRef.current = 0;
        if (retryTimerRef.current != null) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        if (clearAutoPlay) {
          onAutoPlayHandled();
        }
      },
      onError: () => {
        notifyAudioAutoplayBlocked();
        if (retryCountRef.current < 2) {
          retryCountRef.current += 1;
          if (retryTimerRef.current != null) {
            window.clearTimeout(retryTimerRef.current);
          }
          retryTimerRef.current = window.setTimeout(() => {
            const latest = lastPromptAudioUrlRef.current.trim();
            if (!latest) return;
            void startPromptPlayback(latest, clearAutoPlay);
          }, 350);
          return;
        }
        if (clearAutoPlay) {
          onAutoPlayHandled();
        }
      },
    });
  }

  useEffect(() => {
    const target = (autoPlayAudioUrl || "").trim();
    if (!target || target === lastAutoPlayRef.current) return;
    lastAutoPlayRef.current = target;
    lastPromptAudioUrlRef.current = target;
    retryCountRef.current = 0;
    if (retryTimerRef.current != null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    return startPromptPlayback(target, true);
  }, [
    autoPlayAudioUrl,
    dismissAudioAutoplayBlocked,
    notifyAudioAutoplayBlocked,
    onAutoPlayHandled,
    stage,
    unlockAudio,
  ]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current != null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      resetPromptCues();
    };
  }, []);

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
  const needsEmbeddedBackground = resolvedTask.backgroundMode === "overlay" && !!assetUrl;
  const backgroundPlacement = useMemo(() => {
    if (
      resolvedTask.backgroundMode !== "overlay" ||
      !assetUrl ||
      !resolvedTask.backgroundSourceWidth ||
      !resolvedTask.backgroundSourceHeight
    ) {
      return undefined;
    }
    return resolveBackgroundPlacement(
      resolvedTask.canvasWidth,
      resolvedTask.canvasHeight,
      resolvedTask.backgroundSourceWidth,
      resolvedTask.backgroundSourceHeight,
      resolvedTask.backgroundFit || "contain"
    );
  }, [
    assetUrl,
    resolvedTask,
    resolvedTask.canvasHeight,
    resolvedTask.canvasWidth,
  ]);
  const viewportContract = useMemo<DrawingViewportContract>(
    () => ({
      canvasWidth: resolvedTask.canvasWidth,
      canvasHeight: resolvedTask.canvasHeight,
      background: backgroundPlacement,
    }),
    [backgroundPlacement, resolvedTask.canvasHeight, resolvedTask.canvasWidth]
  );

  const trailBackgroundLayer =
    stage === 1 && backgroundPlacement ? (
      <svg
        viewBox={`0 0 ${resolvedTask.canvasWidth} ${resolvedTask.canvasHeight}`}
        preserveAspectRatio="none"
        className="moca-trail-background-svg"
        aria-hidden="true"
      >
        <image
          href={assetUrl}
          x={backgroundPlacement.placement.x}
          y={backgroundPlacement.placement.y}
          width={backgroundPlacement.placement.width}
          height={backgroundPlacement.placement.height}
          preserveAspectRatio="none"
        />
        {TRAIL_FLASH_TIMELINE.map((cue) => (
          (() => {
            const center = projectSourcePointToCanvas(
              { x: cue.cx, y: cue.cy },
              backgroundPlacement
            );
            const radius = (cue.r / backgroundPlacement.sourceWidth) * backgroundPlacement.placement.width;
            return (
              <circle
                key={cue.id}
                cx={center.x}
                cy={center.y}
                r={radius}
                className={`moca-trail-cue-svg ${activeTrailCueId === cue.id ? "active" : ""}`}
              />
            );
          })()
        ))}
      </svg>
    ) : null;

  useEffect(() => {
    if (!needsEmbeddedBackground) {
      setExportBackgroundImageUrl("");
      setIsPreparingExportBackground(false);
      return;
    }

    const controller = new AbortController();
    let disposed = false;

    setExportBackgroundImageUrl("");
    setIsPreparingExportBackground(true);

    void (async () => {
      try {
        const response = await fetch(assetUrl, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Failed to load export background: ${response.status}`);
        }
        const blob = await response.blob();
        const dataUrl = await readBlobAsDataUrl(blob);
        if (disposed) return;
        setExportBackgroundImageUrl(dataUrl);
        setErrorMessage((current) =>
          current === "Failed to prepare the drawing background for export. Refresh and try again."
            ? ""
            : current
        );
      } catch (error) {
        if (controller.signal.aborted || disposed) return;
        console.warn("[MocaDrawingStage] Failed to prepare export background.", error);
        setExportBackgroundImageUrl("");
        setErrorMessage("Failed to prepare the drawing background for export. Refresh and try again.");
      } finally {
        if (!disposed) {
          setIsPreparingExportBackground(false);
        }
      }
    })();

    return () => {
      disposed = true;
      controller.abort();
    };
  }, [assetUrl, needsEmbeddedBackground]);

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
          <div className="flex items-center gap-3">
            <div className="moca-task-badge">
              <span>{stage}</span>
              <small>/ 3</small>
            </div>
          </div>
        </header>

        <div
          className={`moca-task-body ${resolvedTask.backgroundMode === "example" ? "with-example" : ""}`}
        >
          {resolvedTask.backgroundMode === "example" && assetUrl ? (
            <ExamplePanel assetUrl={assetUrl} title={resolvedTask.title} flash={showExampleFlash} />
          ) : null}

          <div className="moca-drawing-board">
            <SketchCanvas
              width={resolvedTask.canvasWidth}
              height={resolvedTask.canvasHeight}
              backgroundAssetPath={resolvedTask.backgroundAssetPath}
              backgroundImageUrl={
                resolvedTask.backgroundMode === "overlay" && stage !== 1 ? assetUrl : undefined
              }
              backgroundPlacement={stage !== 1 ? backgroundPlacement : undefined}
              backgroundLayer={trailBackgroundLayer}
              exportBackgroundImageUrl={needsEmbeddedBackground ? exportBackgroundImageUrl : undefined}
              exportBackgroundContain
              viewportContract={viewportContract}
              overlayOpacity={resolvedTask.backgroundMode === "overlay" ? 0.92 : 1}
              backgroundContain
              disabled={disabled || isSaving}
              onChange={setArtifact}
            />
          </div>
        </div>

        {errorMessage ? <div className="moca-task-error">{errorMessage}</div> : null}

        <footer className="moca-task-footer">
          <div className="moca-task-actions">
            {stage > 1 && onPrevStage ? (
              <button
                type="button"
                className="moca-task-prev"
                onClick={onPrevStage}
                disabled={disabled || isSaving}
              >
                上一题
              </button>
            ) : null}
            <button
              type="button"
              className="moca-task-submit"
              onClick={() => void handleSaveAndContinue()}
              disabled={
                disabled ||
                isSaving ||
                !artifact ||
                isPreparingExportBackground ||
                (needsEmbeddedBackground && !exportBackgroundImageUrl)
              }
            >
              {isSaving ? "保存中..." : stage === 3 ? "提交并完成本轮" : "保存并进入下一题"}
            </button>
          </div>
        </footer>
      </div>
    </section>
  );
}
