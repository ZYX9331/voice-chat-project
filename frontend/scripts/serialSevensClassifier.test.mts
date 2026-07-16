import assert from "node:assert/strict";
import test from "node:test";

import { extractSerialSevensNumbers } from "../src/features/ad-test/utils/serialSevensClassifier.ts";

test("serial sevens counts Arabic numbers separated by Chinese full stops", () => {
  assert.deepEqual(
    extractSerialSevensNumbers("32。64。76。98。25。34。"),
    [32, 64, 76, 98, 25, 34]
  );
});
