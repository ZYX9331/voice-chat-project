export type CanvasClientRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export function mapClientPointToCanvas(
  clientX: number,
  clientY: number,
  rect: CanvasClientRect,
  canvasWidth: number,
  canvasHeight: number
) {
  const safeRectWidth = rect.width || canvasWidth;
  const safeRectHeight = rect.height || canvasHeight;

  return {
    x: Math.max(
      0,
      Math.min(canvasWidth, ((clientX - rect.left) / safeRectWidth) * canvasWidth)
    ),
    y: Math.max(
      0,
      Math.min(canvasHeight, ((clientY - rect.top) / safeRectHeight) * canvasHeight)
    ),
  };
}

export function toCanvasPercent(value: number, total: number) {
  if (total <= 0) return "0%";
  return `${(value / total) * 100}%`;
}

export function hasCanvasAspectRatioDrift(
  rect: Pick<CanvasClientRect, "width" | "height">,
  canvasWidth: number,
  canvasHeight: number,
  threshold = 0.05
) {
  if (rect.width <= 0 || rect.height <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return false;
  }

  const expectedRatio = canvasWidth / canvasHeight;
  const actualRatio = rect.width / rect.height;
  const drift = Math.abs(actualRatio - expectedRatio) / expectedRatio;
  return drift > threshold;
}
