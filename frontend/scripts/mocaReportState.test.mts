import assert from "node:assert/strict";
import test from "node:test";

import {
  formatMocaScore,
  getMocaReportState,
} from "../src/features/admin/utils/mocaReportState.ts";

test("pending MoCA exact reports do not expose a final score state", () => {
  const state = getMocaReportState({
    scale: {
      mocaExact: {
        isMoCAExact: false,
        gradingPendingStages: [9],
      },
    },
  });

  assert.deepEqual(state, { isPending: true, pendingStages: [9] });
  assert.equal(formatMocaScore(null, 2), "评分中");
});

test("completed MoCA exact reports remain scoreable", () => {
  assert.deepEqual(
    getMocaReportState({
      scale: { mocaExact: { isMoCAExact: true, gradingPendingStages: [] } },
    }),
    { isPending: false, pendingStages: [] }
  );
  assert.equal(formatMocaScore(2, 2), "2/2");
});
