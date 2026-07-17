import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

function source(path: string) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

test("production sends ordinary APIs directly to Tencent HTTPS", () => {
  const env = source("../.env.production");
  const config = source("../src/shared/config.ts");

  assert.match(env, /VITE_API_BASE=https:\/\/110\.40\.192\.156/);
  assert.match(config, /import\.meta\.env\.VITE_API_BASE/);
});

test("local development keeps same-origin Vite proxying", () => {
  const envExample = source("../.env.example");

  assert.match(envExample, /^VITE_API_BASE=$/m);
});

test("the Pages deployment has no backend proxy function", () => {
  const functionPath = new URL("../functions/[[path]].ts", import.meta.url);

  assert.equal(existsSync(functionPath), false);
});
