import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path: string) {
  return readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
}

const adminPage = source("features/admin/pages/AdScreeningAdminPage.tsx");
const adminGrouping = source("features/admin/utils/adScreeningAdmin.ts");
const drawingOverlay = source("features/admin/components/MocaAdminDrawingOverlay.tsx");
const adminStyles = source("features/admin/pages/AdScreeningAdminPage.css");

test("late-stage admin review exposes an expandable per-answer conversation with audio", () => {
  assert.match(adminPage, /<details className="review-admin-conversation-details">/);
  assert.match(adminPage, /查看患者作答记录（\{row\.turns\.length \|\| row\.uploads\.length\} 条）/);
  assert.match(adminPage, /turn\.userLabel \|\| `患者第 \$\{index \+ 1\} 次作答`/);
  assert.match(adminPage, /<audio controls src=\{resolveAudioUrl\(turn\.userAudioUrl\)\} \/>/);
  assert.match(adminPage, /历史作答仅保留转写，原始录音当时未留存。/);
  assert.match(adminGrouping, /userAudioUrl: upload\?\.playbackUrl \|\| upload\?\.publicUrl/);
  assert.match(adminGrouping, /stage === 9 && upload\?\.submissionKind === "practice"/);
});

test("admin drawing review overlays stage 1 and separates the copy-drawing review", () => {
  assert.match(
    adminPage,
    /referenceImageUrl: getMocaStageReferenceImageUrl\(detail, stage\),/
  );
  assert.match(adminPage, /<MocaAdminDrawingOverlay/);
  assert.match(drawingOverlay, /referenceImageUrl/);
  assert.match(drawingOverlay, /drawingArtifact/);
  assert.match(drawingOverlay, /stage === 1/);
  assert.match(drawingOverlay, /review-admin-drawing-separate/);
  assert.match(drawingOverlay, /review-admin-drawing-panel reference/);
  assert.match(drawingOverlay, /reference-only/);
  assert.match(drawingOverlay, /answer-only/);
  assert.match(drawingOverlay, /artifact\.viewport/);
  assert.match(drawingOverlay, /backgroundPlacement/);
  assert.match(drawingOverlay, /<image/);
  assert.match(drawingOverlay, /<polyline/);
  assert.match(
    adminStyles,
    /grid-template-columns: calc\(\(100% - 12px\) \/ 8 \+ 18px\) calc\(\(100% - 12px\) \/ 2\);/
  );
  assert.match(
    adminStyles,
    /\.review-admin-drawing-separate\.single\.reference-only \{\s+grid-column: 1 \/ -1;\s+grid-template-columns: calc\(\(100% - 12px\) \/ 4 \+ 18px\);/
  );
  assert.match(
    adminStyles,
    /\.review-admin-drawing-overlay \{\s+display: grid;[\s\S]*?justify-self: center;[\s\S]*?box-sizing: border-box;/
  );
  assert.match(adminStyles, /\.review-admin-drawing-separate \{[\s\S]*?align-items: start;/);
  assert.match(
    adminStyles,
    /\.review-admin-drawing-separate\.single\.answer-only \{\s+grid-column: 1 \/ -1;\s+grid-template-columns: calc\(\(100% - 12px\) \/ 2\);\s+justify-content: center;/
  );
});
