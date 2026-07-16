import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const stagePath = new URL(
  "../src/features/ad-test/components/moca/MocaPlaceholderStage.tsx",
  import.meta.url
);
const source = readFileSync(stagePath, "utf8");

test("Stage 5 prompt flow does not restart when recording state rerenders the parent", () => {
  assert.match(source, /const onStageCompleteRef = useRef\(onStageComplete\);/);
  assert.match(
    source,
    /trialIndex === 2 \? \(\) => onStageCompleteRef\.current\(\) : undefined/
  );
  assert.match(
    source,
    /\}, \[cancelFlow, startFlow, trialIndex, trialSequence, twoTrials\]\);/
  );
  assert.doesNotMatch(
    source,
    /\}, \[cancelFlow, onStageComplete, startFlow, trialIndex, trialSequence, twoTrials\]\);/
  );
});
