import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const readSource = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

test("ASR WebSocket authenticates in the first frame instead of the URL", () => {
  const sharedAsr = readSource("../src/shared/asr/useStreamAsr.ts");
  const stageRecorder = readSource(
    "../src/features/ad-test/hooks/useStreamRecorder.ts"
  );

  for (const source of [sharedAsr, stageRecorder]) {
    assert.match(
      source,
      /ws\.send\(JSON\.stringify\(\{ type: "start", token: wsToken \}\)\)/
    );
    assert.doesNotMatch(source, /stream-ws[^"`]*token=/);
    assert.doesNotMatch(source, /encodeURIComponent\(wsToken\)/);
  }
});
