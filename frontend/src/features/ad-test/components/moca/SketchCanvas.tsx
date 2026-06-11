import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Eraser, PenLine, RotateCcw } from "lucide-react";
import type { DrawingArtifactPayload, SketchPoint, SketchStroke } from "@features/ad-test/types/adTest";
import { buildSketchSvg } from "@features/ad-test/components/moca/sketchUtils";
import {
  buildCanvasFrameStyle,
  type DrawingBackgroundPlacement,
  type DrawingViewportContract,
} from "@features/ad-test/components/moca/drawingViewport";
import {
  hasCanvasAspectRatioDrift,
  mapClientPointToCanvas,
  toCanvasPercent,
} from "@features/ad-test/components/moca/sketchCanvasGeometry";
import { uid } from "@shared/uid";

type SketchCanvasProps = {
  width?: number;
  height?: number;
  backgroundImageUrl?: string;
  backgroundAssetPath?: string;
  backgroundLayer?: ReactNode;
  backgroundContain?: boolean;
  backgroundPlacement?: DrawingBackgroundPlacement;
  exportBackgroundImageUrl?: string;
  exportBackgroundContain?: boolean;
  overlayOpacity?: number;
  overlay?: ReactNode;
  className?: string;
  disabled?: boolean;
  viewportContract?: DrawingViewportContract;
  onChange?: (payload: DrawingArtifactPayload) => void;
};

type PointerPreviewState = {
  x: number;
  y: number;
  visible: boolean;
};

type DrawingPointerKind = "mouse" | "touch" | "pen";

export default function SketchCanvas({
  width = 960,
  height = 560,
  backgroundImageUrl,
  backgroundAssetPath,
  backgroundLayer,
  backgroundContain = true,
  backgroundPlacement,
  exportBackgroundImageUrl,
  exportBackgroundContain = backgroundContain,
  overlayOpacity = 1,
  overlay,
  className = "",
  disabled = false,
  viewportContract,
  onChange,
}: SketchCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layoutWarningShownRef = useRef(false);
  const drawingRef = useRef(false);
  const activeStrokeRef = useRef<SketchStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const penLockedRef = useRef(false);
  const [tool, setTool] = useState<"pen" | "eraser">("pen");
  const [strokes, setStrokes] = useState<SketchStroke[]>([]);
  const [durationMs, setDurationMs] = useState(0);
  const [pointerPreview, setPointerPreview] = useState<PointerPreviewState>({
    x: 0,
    y: 0,
    visible: false,
  });
  const [activePointerType, setActivePointerType] = useState<DrawingPointerKind>("touch");
  const frameStyle = useMemo(() => buildCanvasFrameStyle(width, height), [height, width]);

  const snapshot = useMemo<DrawingArtifactPayload>(() => {
    return {
      width,
      height,
      strokes,
      svgContent: buildSketchSvg(width, height, strokes, {
        backgroundImageHref: exportBackgroundImageUrl,
        backgroundContain: exportBackgroundContain,
        backgroundPlacement,
      }),
      backgroundAssetPath: backgroundAssetPath ?? backgroundImageUrl,
      durationMs,
      viewport:
        viewportContract || {
          canvasWidth: width,
          canvasHeight: height,
          background: backgroundPlacement,
        },
    };
  }, [
    backgroundAssetPath,
    backgroundImageUrl,
    backgroundPlacement,
    durationMs,
    exportBackgroundContain,
    exportBackgroundImageUrl,
    height,
    strokes,
    viewportContract,
    width,
  ]);

  useEffect(() => {
    startedAtRef.current = Date.now();
  }, []);

  useEffect(() => {
    onChange?.(snapshot);
  }, [onChange, snapshot]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = stroke.size;
      ctx.globalCompositeOperation =
        stroke.tool === "eraser" ? "destination-out" : "source-over";
      ctx.strokeStyle = "#111827";
      ctx.beginPath();
      stroke.points.forEach((point, index) => {
        if (index === 0) {
          ctx.moveTo(point.x, point.y);
          return;
        }
        ctx.lineTo(point.x, point.y);
      });
      if (stroke.points.length === 1) {
        const [point] = stroke.points;
        ctx.arc(point.x, point.y, stroke.size / 2, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.restore();
    }
  }, [height, strokes, width]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const checkLayout = () => {
      const rect = canvas.getBoundingClientRect();
      if (
        !layoutWarningShownRef.current &&
        hasCanvasAspectRatioDrift(rect, width, height)
      ) {
        layoutWarningShownRef.current = true;
        console.warn(
          "[SketchCanvas] Canvas aspect ratio drift detected. Responsive layout changes may break pointer alignment.",
          {
            expectedAspectRatio: width / height,
            actualAspectRatio: rect.width / rect.height,
            logicalSize: { width, height },
            renderedSize: { width: rect.width, height: rect.height },
          }
        );
      }
    };

    checkLayout();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(checkLayout);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [height, width]);

  function getPoint(event: React.PointerEvent<HTMLCanvasElement>): SketchPoint {
    const point = mapClientPointToCanvas(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
      width,
      height
    );
    return {
      x: point.x,
      y: point.y,
      t: Date.now(),
    };
  }

  function normalizePointerType(pointerType: string): DrawingPointerKind {
    return pointerType === "mouse" || pointerType === "pen" ? pointerType : "touch";
  }

  function shouldIgnorePointer(event: React.PointerEvent<HTMLCanvasElement>) {
    const pointerType = normalizePointerType(event.pointerType);
    if (penLockedRef.current && pointerType !== "pen") {
      return true;
    }
    if (
      drawingRef.current &&
      activePointerIdRef.current != null &&
      activePointerIdRef.current !== event.pointerId
    ) {
      return true;
    }
    return false;
  }

  function resolveStrokeSize(pointerType: string, nextTool: "pen" | "eraser") {
    const normalized = normalizePointerType(pointerType);
    if (nextTool === "eraser") {
      return normalized === "pen" ? 22 : 26;
    }
    if (normalized === "pen") {
      return 4;
    }
    if (normalized === "mouse") {
      return 5;
    }
    return 6;
  }

  function updateStroke(nextPoint: SketchPoint) {
    const active = activeStrokeRef.current;
    if (!active) return;
    active.points.push(nextPoint);
    setDurationMs(Math.max(0, nextPoint.t - startedAtRef.current));
    setStrokes((current) =>
      current.map((item) =>
        item.id === active.id ? { ...item, points: [...active.points] } : item
      )
    );
  }

  function handlePointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return;
    if (shouldIgnorePointer(event)) return;
    drawingRef.current = true;
    const pointerType = normalizePointerType(event.pointerType);
    if (pointerType === "pen") {
      penLockedRef.current = true;
    }
    activePointerIdRef.current = event.pointerId;
    setActivePointerType(pointerType);
    const point = getPoint(event);
    setPointerPreview({ x: point.x, y: point.y, visible: true });
    const stroke: SketchStroke = {
      id: uid(),
      tool,
      size: resolveStrokeSize(pointerType, tool),
      points: [point],
    };
    activeStrokeRef.current = stroke;
    setStrokes((current) => [...current, stroke]);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return;
    if (shouldIgnorePointer(event)) return;
    const point = getPoint(event);
    setPointerPreview({ x: point.x, y: point.y, visible: true });
    if (!drawingRef.current) return;
    updateStroke(point);
  }

  function finishStroke(event: React.PointerEvent<HTMLCanvasElement>) {
    if (activePointerIdRef.current !== event.pointerId) return;
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const point = getPoint(event);
    updateStroke(point);
    if (normalizePointerType(event.pointerType) !== "mouse") {
      setPointerPreview({ x: point.x, y: point.y, visible: false });
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    activePointerIdRef.current = null;
    activeStrokeRef.current = null;
  }

  function handlePointerEnter(event: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return;
    if (shouldIgnorePointer(event)) return;
    const point = getPoint(event);
    setPointerPreview({ x: point.x, y: point.y, visible: true });
  }

  function hidePointerPreview() {
    setPointerPreview((current) => ({ ...current, visible: false }));
  }

  function clearCanvas() {
    setStrokes([]);
    startedAtRef.current = Date.now();
    setDurationMs(0);
    drawingRef.current = false;
    activePointerIdRef.current = null;
    activeStrokeRef.current = null;
  }

  return (
    <div
      className={`moca-sketch-card ${className}`.trim()}
      data-pointer-type={activePointerType}
    >
      <div className="moca-sketch-toolbar">
        <button
          type="button"
          className="moca-tool-toggle"
          onClick={() => setTool((current) => (current === "pen" ? "eraser" : "pen"))}
          disabled={disabled}
        >
          {tool === "pen" ? <PenLine size={20} /> : <Eraser size={20} />}
          <span>{tool === "pen" ? "画笔" : "橡皮擦"}</span>
        </button>
        <button
          type="button"
          className="moca-tool-clear"
          onClick={clearCanvas}
          disabled={disabled || strokes.length === 0}
        >
          <RotateCcw size={16} />
          <span>清空</span>
        </button>
      </div>

      <div
        className={`moca-canvas-frame ${disabled ? "" : "preview-enabled"}`.trim()}
        style={frameStyle}
      >
        {backgroundLayer ? (
          <div className="moca-canvas-background-layer">{backgroundLayer}</div>
        ) : null}
        {!backgroundLayer && backgroundImageUrl ? (
          <img
            src={backgroundImageUrl}
            alt=""
            className={`moca-canvas-background ${
              backgroundPlacement ? "explicit" : backgroundContain ? "contain" : "cover"
            }`}
            style={
              backgroundPlacement
                ? {
                    opacity: overlayOpacity,
                    left: toCanvasPercent(backgroundPlacement.placement.x, width),
                    top: toCanvasPercent(backgroundPlacement.placement.y, height),
                    width: toCanvasPercent(backgroundPlacement.placement.width, width),
                    height: toCanvasPercent(backgroundPlacement.placement.height, height),
                  }
                : { opacity: overlayOpacity }
            }
            draggable={false}
          />
        ) : null}
        <canvas
          ref={canvasRef}
          className="moca-canvas-surface"
          onPointerEnter={handlePointerEnter}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerLeave={(event) => {
            finishStroke(event);
            hidePointerPreview();
          }}
          onPointerCancel={(event) => {
            finishStroke(event);
            hidePointerPreview();
          }}
        />
        {overlay}
        {pointerPreview.visible ? (
          <div
            className={`moca-pointer-preview ${tool === "eraser" ? "eraser" : "pen"}`}
            style={{
              left: toCanvasPercent(pointerPreview.x, width),
              top: toCanvasPercent(pointerPreview.y, height),
            }}
            aria-hidden="true"
          >
            {tool === "eraser" ? (
              <span className="moca-pointer-eraser-icon">
                <Eraser size={12} />
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
