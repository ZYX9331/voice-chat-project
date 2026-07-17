import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const appPath = new URL("../src/app/App.tsx", import.meta.url);
const source = readFileSync(appPath, "utf8");

test("business pages load only after their protected route is opened", () => {
  for (const page of ["CompanionPage", "AdScreeningAdminPage"]) {
    assert.match(source, new RegExp(`const ${page} = lazy\\(`));
    assert.doesNotMatch(source, new RegExp(`import ${page} from`));
  }
  assert.match(
    source,
    /const loadAdTestPage = \(\) => import\("@features\/ad-test\/pages\/AdTestPage"\)/
  );
  assert.match(source, /const AdTestPage = lazy\(loadAdTestPage\)/);
  assert.doesNotMatch(source, /import AdTestPage from/);
  assert.match(source, /<Suspense fallback=\{<RouteLoadingFallback \/>\}>/);
});

test("only selecting the staff entry preloads AdTestPage", () => {
  const handlerStart = source.indexOf("const handleSelectedAuthEntryChange");
  const handlerEnd = source.indexOf("const authenticatedPath", handlerStart);
  const handler = source.slice(handlerStart, handlerEnd);

  assert.ok(handlerStart >= 0);
  assert.match(
    handler,
    /if \(entry === "staff"\) \{\s*void loadAdTestPage\(\);\s*\}/
  );
  assert.equal(handler.match(/loadAdTestPage\(\)/g)?.length, 1);
  assert.doesNotMatch(handler, /entry === "patient"[\s\S]*loadAdTestPage/);
});
