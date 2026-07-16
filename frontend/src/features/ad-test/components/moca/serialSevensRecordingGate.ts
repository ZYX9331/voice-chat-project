export type SerialSevensRecordingGate = {
  promptCompletionCount: number;
  restartCount: number;
};

type SerialSevensRecordingGateInput = {
  isSerialSevensStep: boolean;
  autoStartCount: number;
  serialRestartCount: number;
  previous: SerialSevensRecordingGate;
};

export function getSerialSevensRecordingGate({
  isSerialSevensStep,
  autoStartCount,
  serialRestartCount,
  previous,
}: SerialSevensRecordingGateInput) {
  return {
    next: {
      promptCompletionCount: autoStartCount,
      restartCount: serialRestartCount,
    },
    shouldStart:
      isSerialSevensStep &&
      (autoStartCount > previous.promptCompletionCount ||
        serialRestartCount > previous.restartCount),
  };
}
