import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path: string) {
  return readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
}

const chatApi = source("features/chat/api/chatApi.ts");
const textChat = source("features/chat/hooks/useTextChat.ts");
const realtimeChat = source("shared/asr/useRealtimeChat.ts");
const audioChat = source("features/chat/hooks/useAudioChat.ts");

test("pure LLM chat uses an authenticated WebSocket transport", () => {
  assert.match(chatApi, /\/chat\/text\/stream-tts-ws/);
  assert.match(chatApi, /const ws = new WebSocket\(url\)/);
  assert.match(
    chatApi,
    /ws\.send\(JSON\.stringify\(\{ type: "start", token, payload \}\)\)/
  );
  assert.doesNotMatch(chatApi, /stream-tts-ws\?token=/);
  assert.match(textChat, /await streamChatWebSocket\(\s*payload,/);
  assert.match(realtimeChat, /await streamChatWebSocket\(payload, processStreamEvent\)/);
});

test("binary audio uploads keep their existing HTTP stream boundary", () => {
  assert.match(audioChat, /await streamSSE\(/);
  assert.doesNotMatch(audioChat, /streamChatWebSocket/);
});
