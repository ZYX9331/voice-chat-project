import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const readSource = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const transport = readSource(
  "../src/features/ad-test/api/adTestResultTransport.ts"
);
const adTestApi = readSource("../src/features/ad-test/api/adTestApi.ts");
const drawingStage = readSource(
  "../src/features/ad-test/components/moca/MocaDrawingStage.tsx"
);
const adTestPage = readSource("../src/features/ad-test/pages/AdTestPage.tsx");

test("drawing result transport reuses an authenticated WebSocket with HTTP fallback", () => {
  assert.match(transport, /\/api\/v1\/ad-test\/result\/ws/);
  assert.match(
    transport,
    /nextSocket\.send\(JSON\.stringify\(\{ type: "start", token \}\)\)/
  );
  assert.match(transport, /message\.type === "saved"/);
  assert.match(transport, /HEARTBEAT_INTERVAL_MS/);
  assert.match(transport, /VITE_AD_TEST_RESULT_WS_ORIGIN/);
  assert.doesNotMatch(transport, /result\/ws[^"`]*token=/);

  assert.match(adTestApi, /await trySaveAdTestResultOverWebSocket\(token, payload\)/);
  assert.match(adTestApi, /retrying over HTTP/);
  assert.match(adTestApi, /fetch\(`\$\{API_BASE\}\/api\/v1\/ad-test\/result`/);
  assert.match(drawingStage, /warmAdTestStageResultTransport\(\)/);
  assert.match(
    adTestPage,
    /useEffect\(\(\) => \{\s*warmAdTestStageResultTransport\(\);\s*\}, \[\]\)/
  );
});
