type AsyncAction = () => Promise<void> | void;

export function createRecorderObserverLifecycle(stopObserver: AsyncAction) {
  type ObserverRun = {
    start: Promise<void>;
    teardown: Promise<void> | null;
  };
  let currentRun: ObserverRun | null = null;

  const teardown = (run: ObserverRun) => {
    if (!run.teardown) {
      run.teardown = (async () => {
        await run.start.catch(() => {});
        await stopObserver();
      })();
    }
    return run.teardown;
  };

  return {
    start(startObserver: AsyncAction) {
      const previous = currentRun;
      const run: ObserverRun = {
        start: Promise.resolve(),
        teardown: null,
      };
      run.start = (async () => {
        if (previous) await teardown(previous);
        await startObserver();
      })();
      currentRun = run;
      return run.start;
    },
    async stopAfterPendingStart() {
      if (currentRun) await teardown(currentRun);
    },
    async discard() {
      if (currentRun) await teardown(currentRun);
    },
  };
}
