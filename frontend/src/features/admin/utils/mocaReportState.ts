type UnknownRecord = Record<string, unknown>;

export type MocaReportState = {
  isPending: boolean;
  pendingStages: number[];
};

function asRecord(value: unknown): UnknownRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as UnknownRecord;
}

export function getMocaReportState(finalReport: unknown): MocaReportState {
  const report = asRecord(finalReport);
  const scale = asRecord(report?.scale);
  const exact = asRecord(scale?.mocaExact);
  const pendingStages = Array.isArray(exact?.gradingPendingStages)
    ? exact.gradingPendingStages.filter(
        (stage): stage is number => typeof stage === "number" && Number.isInteger(stage)
      )
    : [];

  return {
    isPending: exact?.isMoCAExact === false || pendingStages.length > 0,
    pendingStages,
  };
}

export function formatMocaScore(score: number | null, maxScore: number): string {
  return score === null ? "评分中" : `${score}/${maxScore}`;
}
