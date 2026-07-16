import assert from "node:assert/strict";
import test from "node:test";

import { API_PROXY_PREFIXES } from "../src/shared/apiProxyPrefixes.ts";

test("API proxy prefixes include companion APIs", () => {
  assert.deepEqual(API_PROXY_PREFIXES.includes("companion"), true);
  assert.deepEqual(API_PROXY_PREFIXES.includes("companion-audio"), true);
});

test("API proxy prefixes are unique", () => {
  assert.equal(new Set(API_PROXY_PREFIXES).size, API_PROXY_PREFIXES.length);
});
