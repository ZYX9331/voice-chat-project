import type { SketchPoint, SketchStroke } from "@features/ad-test/types/adTest";

function formatPoint(point: SketchPoint) {
  return `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
}

export function buildSketchSvg(
  width: number,
  height: number,
  strokes: SketchStroke[]
) {
  const body = strokes
    .filter((stroke) => stroke.points.length > 0)
    .map((stroke) => {
      const color = stroke.tool === "eraser" ? "#ffffff" : "#111827";
      const points = stroke.points.map(formatPoint).join(" ");
      return `<polyline fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width="${stroke.size}" points="${points}" />`;
    })
    .join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" fill="#ffffff" />`,
    body,
    "</svg>",
  ].join("");
}
