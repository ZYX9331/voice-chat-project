import type { SketchPoint, SketchStroke } from "@features/ad-test/types/adTest";

type MocaAdminDrawingOverlayProps = {
  stage: number;
  title: string;
  referenceImageUrl: string | null;
  drawingUrl: string | null;
  drawingArtifact: unknown;
};

type BackgroundPlacement = {
  x: number;
  y: number;
  width: number;
  height: number;
};

function isPositiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isPoint(value: unknown): value is SketchPoint {
  if (!value || typeof value !== "object") return false;
  const point = value as Record<string, unknown>;
  return typeof point.x === "number" && typeof point.y === "number";
}

function readDrawingArtifact(value: unknown) {
  if (!value || typeof value !== "object") {
    return { width: 920, height: 520, strokes: [] as SketchStroke[], backgroundPlacement: null };
  }

  const artifact = value as Record<string, unknown>;
  const viewport = artifact.viewport as Record<string, unknown> | undefined;
  const background = viewport?.background as Record<string, unknown> | undefined;
  const placement = background?.placement as Record<string, unknown> | undefined;
  const strokes = Array.isArray(artifact.strokes)
    ? artifact.strokes.filter(
        (stroke): stroke is SketchStroke =>
          Boolean(stroke) &&
          typeof stroke === "object" &&
          Array.isArray((stroke as SketchStroke).points) &&
          (stroke as SketchStroke).points.every(isPoint)
      )
    : [];

  const width = isPositiveNumber(artifact.width) ? artifact.width : 920;
  const height = isPositiveNumber(artifact.height) ? artifact.height : 520;
  const backgroundPlacement: BackgroundPlacement | null =
    placement &&
    isPositiveNumber(placement.width) &&
    isPositiveNumber(placement.height) &&
    typeof placement.x === "number" &&
    typeof placement.y === "number"
      ? {
          x: placement.x,
          y: placement.y,
          width: placement.width,
          height: placement.height,
        }
      : null;

  return {
    width,
    height,
    strokes,
    backgroundPlacement,
  };
}

function formatPoints(points: SketchPoint[]) {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

export default function MocaAdminDrawingOverlay({
  stage,
  title,
  referenceImageUrl,
  drawingUrl,
  drawingArtifact,
}: MocaAdminDrawingOverlayProps) {
  const { width, height, strokes, backgroundPlacement } = readDrawingArtifact(drawingArtifact);
  const penStrokes = strokes.filter((stroke) => stroke.tool !== "eraser" && stroke.points.length > 0);
  const eraserStrokes = strokes.filter((stroke) => stroke.tool === "eraser" && stroke.points.length > 0);
  const maskId = `moca-admin-answer-mask-${stage}`;

  const shouldOverlay = stage === 1 && Boolean(referenceImageUrl);

  if (!shouldOverlay) {
    if (!referenceImageUrl && !drawingUrl) return null;
    const hasSeparatePair = Boolean(referenceImageUrl && drawingUrl);
    const layoutMode = referenceImageUrl && !drawingUrl
      ? " reference-only"
      : !referenceImageUrl && drawingUrl
        ? " answer-only"
        : "";

    return (
      <section
        className={`review-admin-drawing-separate${hasSeparatePair ? "" : " single"}${layoutMode}`}
        aria-label={`第 ${stage} 题图形作答`}
      >
        {referenceImageUrl ? (
          <figure className="review-admin-drawing-panel reference">
            <figcaption>题目 SVG</figcaption>
            <img src={referenceImageUrl} alt={`第 ${stage} 题：${title}题目图`} />
          </figure>
        ) : null}
        {drawingUrl ? (
          <figure className="review-admin-drawing-panel answer">
            <figcaption>患者作答</figcaption>
            <img src={drawingUrl} alt={`第 ${stage} 题：${title}患者作答`} />
          </figure>
        ) : null}
      </section>
    );
  }

  const overlayReferenceImageUrl = referenceImageUrl;
  if (!overlayReferenceImageUrl || (penStrokes.length === 0 && eraserStrokes.length === 0)) {
    return null;
  }

  return (
    <section className="review-admin-drawing-overlay" aria-label={`第 ${stage} 题图形作答`}>
      <div className="review-admin-drawing-overlay-label">题目 SVG 与患者作答叠加</div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`第 ${stage} 题：${title}`}>
        <rect width={width} height={height} fill="#ffffff" />
        <image
          href={overlayReferenceImageUrl}
          x={backgroundPlacement?.x ?? 0}
          y={backgroundPlacement?.y ?? 0}
          width={backgroundPlacement?.width ?? width}
          height={backgroundPlacement?.height ?? height}
          preserveAspectRatio={backgroundPlacement ? "none" : "xMidYMid meet"}
        />
        <mask id={maskId}>
          <rect width={width} height={height} fill="#ffffff" />
          {eraserStrokes.map((stroke) => (
            <polyline
              key={stroke.id}
              fill="none"
              stroke="#000000"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={stroke.size}
              points={formatPoints(stroke.points)}
            />
          ))}
        </mask>
        <g mask={`url(#${maskId})`}>
          {penStrokes.map((stroke) => (
            <polyline
              key={stroke.id}
              fill="none"
              stroke="#111827"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={stroke.size}
              points={formatPoints(stroke.points)}
            />
          ))}
        </g>
      </svg>
    </section>
  );
}
