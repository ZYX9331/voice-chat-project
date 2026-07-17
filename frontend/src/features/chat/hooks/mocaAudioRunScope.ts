export function createMocaAudioRunScope() {
  const controllers = new Set<AbortController>();
  const tasks = new Set<Promise<unknown>>();
  let generation = 0;

  return {
    begin() {
      const activity = generation;
      const controller = new AbortController();
      controllers.add(controller);
      return {
        signal: controller.signal,
        isCurrent: () =>
          activity === generation && !controller.signal.aborted,
        finish: () => controllers.delete(controller),
      };
    },
    track<T>(task: Promise<T>) {
      tasks.add(task);
      void task.finally(() => tasks.delete(task)).catch(() => {});
      return task;
    },
    async discard() {
      generation += 1;
      for (const controller of controllers) controller.abort();
      controllers.clear();
      await Promise.allSettled([...tasks]);
    },
  };
}
