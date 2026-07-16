import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const appPath = new URL("../src/app/App.tsx", import.meta.url);
const source = readFileSync(appPath, "utf8");

test("business pages load only after their protected route is opened", () => {
  for (const page of ["AdTestPage", "CompanionPage", "AdScreeningAdminPage"]) {
    assert.match(source, new RegExp(`const ${page} = lazy\\(`));
    assert.doesNotMatch(source, new RegExp(`import ${page} from`));
  }
  assert.match(source, /<Suspense fallback=\{<RouteLoadingFallback \/>\}>/);
});
