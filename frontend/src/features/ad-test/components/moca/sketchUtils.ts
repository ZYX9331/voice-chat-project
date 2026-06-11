import type { SketchPoint, SketchStroke } from "@features/ad-test/types/adTest";
import type { DrawingBackgroundPlacement } from "@features/ad-test/components/moca/drawingViewport";

function formatPoint(point: SketchPoint) {
  return `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
}

function escapeSvgAttribute(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("\"", "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

type BuildSketchSvgOptions = {
  backgroundImageHref?: string;
  backgroundContain?: boolean;
  backgroundPlacement?: DrawingBackgroundPlacement;
};

export function buildSketchSvg(
  width: number,
  height: number,
  strokes: SketchStroke[],
  options: BuildSketchSvgOptions = {}
) {
  const background =
    options.backgroundImageHref && options.backgroundImageHref.trim()
      ? options.backgroundPlacement
        ? `<image href="${escapeSvgAttribute(options.backgroundImageHref)}" x="${options.backgroundPlacement.placement.x}" y="${options.backgroundPlacement.placement.y}" width="${options.backgroundPlacement.placement.width}" height="${options.backgroundPlacement.placement.height}" preserveAspectRatio="none" />`
        : `<image href="${escapeSvgAttribute(options.backgroundImageHref)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="${options.backgroundContain === false ? "none" : "xMidYMid meet"}" />`
      : "";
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
    background,
    body,
    "</svg>",
  ].join("");
}
