import test from "node:test";
import assert from "node:assert/strict";

import { buildSketchSvg } from "../src/features/ad-test/components/moca/sketchUtils.ts";
import {
  hasCanvasAspectRatioDrift,
  mapClientPointToCanvas,
  toCanvasPercent,
} from "../src/features/ad-test/components/moca/sketchCanvasGeometry.ts";

test("mapClientPointToCanvas keeps pointer mapping correct after responsive scaling", () => {
  const point = mapClientPointToCanvas(
    250,
    150,
    { left: 100, top: 50, width: 460, height: 260 },
    920,
    520
  );

  assert.equal(point.x, 300);
  assert.equal(point.y, 200);
});

test("mapClientPointToCanvas clamps points outside the rendered canvas", () => {
  const point = mapClientPointToCanvas(
    999,
    -20,
    { left: 100, top: 50, width: 460, height: 260 },
    920,
    520
  );

  assert.equal(point.x, 920);
  assert.equal(point.y, 0);
});

test("toCanvasPercent returns percentage positions for overlay alignment", () => {
  assert.equal(toCanvasPercent(230, 920), "25%");
  assert.equal(toCanvasPercent(130, 520), "25%");
});

test("hasCanvasAspectRatioDrift catches distorted canvas layouts", () => {
  assert.equal(
    hasCanvasAspectRatioDrift({ width: 920, height: 520 }, 920, 520),
    false
  );
  assert.equal(
    hasCanvasAspectRatioDrift({ width: 920, height: 460 }, 920, 520),
    true
  );
});

test("buildSketchSvg embeds the background layer into exported svg output", () => {
  const svg = buildSketchSvg(
    920,
    520,
    [
      {
        id: "stroke-1",
        tool: "pen",
        size: 4,
        points: [
          { x: 10, y: 12, t: 1 },
          { x: 40, y: 50, t: 2 },
        ],
      },
    ],
    {
      backgroundImageHref: "data:image/svg+xml;base64,PHN2Zy8+",
      backgroundContain: true,
    }
  );

  assert.match(
    svg,
    /<image[^>]+href="data:image\/svg\+xml;base64,PHN2Zy8\+"[^>]+preserveAspectRatio="xMidYMid meet"/
  );
  assert.match(svg, /<polyline[^>]+points="10\.00,12\.00 40\.00,50\.00"/);
});
