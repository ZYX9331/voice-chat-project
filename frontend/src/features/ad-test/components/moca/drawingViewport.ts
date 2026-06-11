import type { CSSProperties } from "react";

export type DrawingBackgroundFit = "contain" | "cover" | "stretch";

export type DrawingBackgroundPlacement = {
  sourceWidth: number;
  sourceHeight: number;
  fit: DrawingBackgroundFit;
  placement: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
};

export type DrawingViewportContract = {
  canvasWidth: number;
  canvasHeight: number;
  background?: DrawingBackgroundPlacement;
};

export function resolveBackgroundPlacement(
  canvasWidth: number,
  canvasHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  fit: DrawingBackgroundFit = "contain"
): DrawingBackgroundPlacement {
  const safeCanvasWidth = Math.max(canvasWidth, 1);
  const safeCanvasHeight = Math.max(canvasHeight, 1);
  const safeSourceWidth = Math.max(sourceWidth, 1);
  const safeSourceHeight = Math.max(sourceHeight, 1);

  if (fit === "stretch") {
    return {
      sourceWidth: safeSourceWidth,
      sourceHeight: safeSourceHeight,
      fit,
      placement: {
        x: 0,
        y: 0,
        width: safeCanvasWidth,
        height: safeCanvasHeight,
      },
    };
  }

  const scale =
    fit === "cover"
      ? Math.max(safeCanvasWidth / safeSourceWidth, safeCanvasHeight / safeSourceHeight)
      : Math.min(safeCanvasWidth / safeSourceWidth, safeCanvasHeight / safeSourceHeight);
  const width = safeSourceWidth * scale;
  const height = safeSourceHeight * scale;

  return {
    sourceWidth: safeSourceWidth,
    sourceHeight: safeSourceHeight,
    fit,
    placement: {
      x: (safeCanvasWidth - width) / 2,
      y: (safeCanvasHeight - height) / 2,
      width,
      height,
    },
  };
}

export function projectSourcePointToCanvas(
  point: { x: number; y: number },
  background: DrawingBackgroundPlacement
) {
  return {
    x: background.placement.x + (point.x / background.sourceWidth) * background.placement.width,
    y: background.placement.y + (point.y / background.sourceHeight) * background.placement.height,
  };
}

export function buildCanvasFrameStyle(
  canvasWidth: number,
  canvasHeight: number
): CSSProperties {
  return {
    "--moca-canvas-aspect-ratio": String(canvasWidth / canvasHeight),
  } as CSSProperties;
}
