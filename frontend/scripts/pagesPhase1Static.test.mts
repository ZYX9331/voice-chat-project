import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const readSource = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const headers = readSource("../public/_headers").replace(/\r\n/g, "\n");
const indexHtml = readSource("../index.html");

test("Pages caches only hashed assets and keeps HTML out of immutable rules", () => {
  assert.equal(
    headers.trim(),
    "/assets/*\n  Cache-Control: public, max-age=31556952, immutable"
  );
  assert.doesNotMatch(indexHtml, /immutable/);
});

test("HTML contains one Tencent Cloud preconnect and no keepalive request", () => {
  const preconnects =
    indexHtml.match(
      /<link rel="preconnect" href="https:\/\/110\.40\.192\.156" crossorigin \/>/g
    ) || [];

  assert.equal(preconnects.length, 1);
  assert.doesNotMatch(indexHtml, /\bfetch\s*\(/);
});

test("frontend contains no deployable Pages Function file", () => {
  const functionsUrl = new URL("../functions/", import.meta.url);
  const files = existsSync(functionsUrl)
    ? readdirSync(functionsUrl, { recursive: true, withFileTypes: true }).filter(
        (entry) => entry.isFile()
      )
    : [];

  assert.deepEqual(files, []);
});
