import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path: string) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

test("production streaming uses only the direct HTTPS origin", () => {
  const env = source("../.env.production");
  const transport = source("../src/shared/streamingOrigin.ts");

  assert.match(env, /VITE_STREAM_ORIGIN=https:\/\/110\.40\.192\.156/);
  assert.match(transport, /import\.meta\.env\.VITE_STREAM_ORIGIN/);
  assert.match(
    transport,
    /configuredOrigin \? \[configuredOrigin\] : \[window\.location\.origin\]/
  );
  assert.match(transport, /getStreamingHttpCandidateUrls/);
  assert.match(transport, /getStreamingWebSocketCandidateUrls/);
});

test("active WebSocket transports prefer the direct streaming origin", () => {
  const asr = source("../src/shared/asr/useStreamAsr.ts");
  const chat = source("../src/features/chat/api/chatApi.ts");

  assert.match(asr, /getStreamingWebSocketCandidateUrls/);
  assert.match(asr, /connectNextWebSocket/);
  assert.match(chat, /getStreamingWebSocketCandidateUrls/);
  assert.match(chat, /RetryableChatWebSocketError/);
});

test("SSE streams use direct URLs and short-lived tickets", () => {
  const lateStages = source(
    "../src/features/ad-test/hooks/useSseDrivenMocaStage.ts"
  );
  const stage8 = source(
    "../src/features/ad-test/hooks/useRealtimeAsrTask.ts"
  );
  const stage9 = source(
    "../src/features/ad-test/components/moca/MocaAbstractionStage.tsx"
  );

  assert.match(lateStages, /getStreamingHttpCandidateUrls/);
  assert.match(stage8, /\/fluency\/stream-ticket/);
  assert.match(stage8, /openStreamingEventSource/);
  assert.doesNotMatch(stage8, /fluency\/\$\{path\}\?token=/);
  assert.match(
    stage9,
    /streamTicketPath:\s*"\/api\/v1\/ad-test\/abstraction\/stream-ticket"/
  );
  assert.match(stage9, /useAuthorizationHeader:\s*true/);
});

test("fetch-based streaming uploads use the direct HTTPS origin", () => {
  const chat = source("../src/features/chat/api/chatApi.ts");
  const adTest = source("../src/features/ad-test/api/adTestApi.ts");

  assert.match(chat, /fetch\(getStreamingHttpUrl\(url\)/);
  assert.match(
    adTest,
    /getStreamingHttpUrl\(`\$\{API_BASE\}\/api\/v1\/ad-test\/audio\/stream`\)/
  );
});
