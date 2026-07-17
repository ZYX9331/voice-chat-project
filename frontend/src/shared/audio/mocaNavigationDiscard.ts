type DiscardHandler = () => Promise<void> | void;

export function createMocaNavigationDiscardRegistry() {
  const handlers = new Set<DiscardHandler>();

  return {
    register(handler: DiscardHandler) {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    async discard() {
      const results = await Promise.allSettled(
        [...handlers].map((handler) => Promise.resolve().then(() => handler()))
      );
      const failures = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : []
      );
      if (failures.length > 0) {
        throw new AggregateError(
          failures,
          "One or more MoCA resource discard handlers failed."
        );
      }
    },
  };
}

export function createMocaNavigationResourceScope() {
  const abortControllers = new Set<AbortController>();
  const timerClearers = new Map<unknown, () => void>();
  let activityGeneration = 0;

  return {
    captureActivity() {
      return activityGeneration;
    },
    isActivityCurrent(activity: number) {
      return activity === activityGeneration;
    },
    createAbortController() {
      const controller = new AbortController();
      abortControllers.add(controller);
      return controller;
    },
    releaseAbortController(controller: AbortController) {
      abortControllers.delete(controller);
    },
    trackTimer(key: unknown, clear: () => void) {
      timerClearers.get(key)?.();
      timerClearers.set(key, clear);
    },
    releaseTimer(key: unknown) {
      timerClearers.delete(key);
    },
    invalidate() {
      activityGeneration += 1;
      for (const controller of abortControllers) {
        controller.abort();
      }
      abortControllers.clear();
      for (const clear of timerClearers.values()) {
        clear();
      }
      timerClearers.clear();
    },
  };
}
