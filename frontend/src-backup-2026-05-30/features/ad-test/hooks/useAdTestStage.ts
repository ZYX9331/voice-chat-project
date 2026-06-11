import { useMemo } from "react";
import type { TestStage } from "@features/ad-test/types/adTest";

const MAX_TEST_STAGE = 11;

export function useAdTestStage(stageIndex: number, totalStages = 7) {
  const clampedTotal = Math.min(Math.max(totalStages, 1), MAX_TEST_STAGE);
  const stage = Math.min(Math.max(stageIndex, 1), clampedTotal) as TestStage;

  return useMemo(
    () => ({
      stage,
      isActive: stageIndex <= clampedTotal,
    }),
    [clampedTotal, stage, stageIndex]
  );
}
