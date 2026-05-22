import { useEffect, useMemo, useRef, useState } from "react";
import { Eraser, PenLine, RotateCcw } from "lucide-react";
import type { DrawingArtifactPayload, SketchPoint, SketchStroke } from "@features/ad-test/types/adTest";
import { buildSketchSvg } from "@features/ad-test/components/moca/sketchUtils";

type SketchCanvasProps = {
  width?: number;
  height?: number;
  backgroundImageUrl?: string;
  backgroundContain?: boolean;
  overlayOpacity?: number;
  className?: string;
  disabled?: boolean;
  onChange?: (payload: DrawingArtifactPayload) => void;
};

type PointerPreviewState = {
  x: number;
  y: number;
  visible: boolean;
};

type DrawingPointerKind = "mouse" | "touch" | "pen";

function uid() {
  return `stroke_${Math.random().toString(36).slice(2, 10)}`;
}

export default function SketchCanvas({
  width = 960,
  height = 560,
  backgroundImageUrl,
  backgroundContain = true,
  overlayOpacity = 1,
  className = "",
  disabled = false,
  onChange,
}: SketchCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const activeStrokeRef = useRef<SketchStroke | null>(null);
  const startedAtRef = useRef<number>(0);
  const [tool, setTool] = useState<"pen" | "eraser">("pen");
  const [strokes, setStrokes] = useState<SketchStroke[]>([]);
  const [durationMs, setDurationMs] = useState(0);
  const [pointerPreview, setPointerPreview] = useState<PointerPreviewState>({
    x: 0,
    y: 0,
    visible: false,
  });
  const [activePointerType, setActivePointerType] = useState<DrawingPointerKind>("touch");

  const snapshot = useMemo<DrawingArtifactPayload>(() => {
    return {
      width,
      height,
      strokes,
      svgContent: buildSketchSvg(width, height, strokes),
      backgroundAssetPath: backgroundImageUrl,
      durationMs,
    };
  }, [backgroundImageUrl, durationMs, height, strokes, width]);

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
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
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

  function getPoint(event: React.PointerEvent<HTMLCanvasElement>): SketchPoint {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(width, event.clientX - rect.left)),
      y: Math.max(0, Math.min(height, event.clientY - rect.top)),
      t: Date.now(),
    };
  }

  function resolveStrokeSize(pointerType: string, nextTool: "pen" | "eraser") {
    const normalized: DrawingPointerKind =
      pointerType === "mouse" || pointerType === "pen" ? pointerType : "touch";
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
    drawingRef.current = true;
    const pointerType =
      event.pointerType === "mouse" || event.pointerType === "pen"
        ? event.pointerType
        : "touch";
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
    const point = getPoint(event);
    setPointerPreview({ x: point.x, y: point.y, visible: true });
    if (!drawingRef.current) return;
    updateStroke(point);
  }

  function finishStroke(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const point = getPoint(event);
    updateStroke(point);
    if (event.pointerType !== "mouse") {
      setPointerPreview({ x: point.x, y: point.y, visible: false });
    }
    activeStrokeRef.current = null;
  }

  function handlePointerEnter(event: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return;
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
        style={{ width, height }}
      >
        {backgroundImageUrl ? (
          <img
            src={backgroundImageUrl}
            alt=""
            className={`moca-canvas-background ${backgroundContain ? "contain" : "cover"}`}
            style={{ opacity: overlayOpacity }}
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
        {pointerPreview.visible ? (
          <div
            className={`moca-pointer-preview ${tool === "eraser" ? "eraser" : "pen"}`}
            style={{ left: pointerPreview.x, top: pointerPreview.y }}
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
