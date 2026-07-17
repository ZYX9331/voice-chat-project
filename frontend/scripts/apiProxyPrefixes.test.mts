import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { API_PROXY_PREFIXES } from "../src/shared/apiProxyPrefixes.ts";

test("API proxy prefixes include companion APIs", () => {
  assert.deepEqual(API_PROXY_PREFIXES.includes("companion"), true);
  assert.deepEqual(API_PROXY_PREFIXES.includes("companion-audio"), true);
});

test("API proxy prefixes are unique", () => {
  assert.equal(new Set(API_PROXY_PREFIXES).size, API_PROXY_PREFIXES.length);
});

test("production Nginx covers the same API prefixes as local Vite", () => {
  const nginxConfig = readFileSync(
    new URL("../../deploy/nginx/voice-chat", import.meta.url),
    "utf8"
  );
  const nginxPrefixGroups = [
    ...nginxConfig.matchAll(/location ~ \^\/\(([^)]+)\)/g),
  ].map((match) => match[1]!.split("|").sort());
  const expectedPrefixes = [...API_PROXY_PREFIXES].sort();

  assert.equal(nginxPrefixGroups.length, 2);
  for (const nginxPrefixes of nginxPrefixGroups) {
    assert.deepEqual(nginxPrefixes, expectedPrefixes);
  }
});
