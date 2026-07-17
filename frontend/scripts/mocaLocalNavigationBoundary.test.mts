import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createMocaLocalNavigationBoundaryRuntime,
} from "../src/features/ad-test/components/moca/mocaLocalNavigationBoundaryRuntime.ts";
import {
  abortMocaNavigationRequests,
  type MocaLocalNavigationUnit,
} from "../src/features/ad-test/components/moca/mocaLocalNavigation.ts";

function deferred() {
  let resolve: (() => void) | null = null;
  let reject: ((error: Error) => void) | null = null;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return {
    promise,
    resolve: () => resolve?.(),
    reject: (error: Error) => reject?.(error),
  };
}

function keyboardEvent(key: "ArrowLeft" | "ArrowRight") {
  let prevented = false;
  return {
    key,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    target: { tagName: "DIV" },
    preventDefault() {
      prevented = true;
    },
    get prevented() {
      return prevented;
    },
  };
}

class FakeTarget {
  listener: ((event: ReturnType<typeof keyboardEvent>) => void) | null = null;
  addCount = 0;
  removeCount = 0;

  addEventListener(
    _name: "keydown",
    listener: (event: ReturnType<typeof keyboardEvent>) => void
  ) {
    this.listener = listener;
    this.addCount += 1;
  }

  removeEventListener(
    _name: "keydown",
    listener: (event: ReturnType<typeof keyboardEvent>) => void
  ) {
    if (this.listener === listener) this.listener = null;
    this.removeCount += 1;
  }

  dispatch(event: ReturnType<typeof keyboardEvent>) {
    this.listener?.(event);
  }
}

const units: MocaLocalNavigationUnit[] = [
  {
    id: "4-naming-1",
    stage: 4,
    kind: "voice",
    label: "naming 1",
    audioAssets: ["04-1.mp3"],
    visualAssetPath: "images/2-1.png",
  },
  {
    id: "4-naming-2",
    stage: 4,
    kind: "voice",
    label: "naming 2",
    audioAssets: ["04-2.mp3"],
    visualAssetPath: "images/2-2.png",
  },
  {
    id: "5-memory-1",
    stage: 5,
    kind: "voice",
    label: "memory 1",
    audioAssets: ["05-1.mp3"],
  },
  {
    id: "1-drawing",
    stage: 1,
    kind: "drawing",
    label: "drawing",
    audioAssets: ["01.mp3"],
  },
];

test("boundary waits for cleanup before rendering and holds through same-stage target mount", async () => {
  const cleanup = deferred();
  const target = new FakeTarget();
  const events: string[] = [];
  const selections: Array<{ id: string; revision: number }> = [];
  const runtime = createMocaLocalNavigationBoundaryRuntime({
    enabled: true,
    units,
    initialUnitId: "4-naming-1",
    beforeNavigate: async () => {
      events.push("cleanup-start");
      await cleanup.promise;
      events.push("cleanup-end");
    },
    onSelection: (selection) => {
      events.push(`render-${selection.unit.id}`);
      selections.push({ id: selection.unit.id, revision: selection.revision });
    },
    onStageChange: (stage) => events.push(`stage-${stage}`),
  });
  runtime.attach(target);

  target.dispatch(keyboardEvent("ArrowRight"));
  await Promise.resolve();
  assert.deepEqual(events, ["cleanup-start"]);
  assert.equal(runtime.isWaitingForTarget(), true);
  assert.deepEqual(selections, []);

  cleanup.resolve();
  await runtime.whenIdle();
  assert.deepEqual(events, [
    "cleanup-start",
    "cleanup-end",
    "render-4-naming-2",
    "stage-4",
  ]);
  assert.equal(runtime.isWaitingForTarget(), true);
  assert.equal(runtime.targetMounted(selections[0].revision), true);
  assert.equal(runtime.isWaitingForTarget(), false);
});

test("cleanup failure does not commit and the navigation lock recovers", async () => {
  let attempts = 0;
  const selections: string[] = [];
  const runtime = createMocaLocalNavigationBoundaryRuntime({
    enabled: true,
    units,
    initialUnitId: "4-naming-1",
    beforeNavigate: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("cleanup failed");
    },
    onSelection: ({ unit }) => selections.push(unit.id),
    onStageChange: () => {},
  });
  const target = new FakeTarget();
  runtime.attach(target);

  target.dispatch(keyboardEvent("ArrowRight"));
  await assert.rejects(runtime.whenIdle(), /cleanup failed/);
  assert.deepEqual(selections, []);
  assert.equal(runtime.isWaitingForTarget(), false);

  target.dispatch(keyboardEvent("ArrowRight"));
  await runtime.whenIdle();
  assert.deepEqual(selections, ["4-naming-2"]);
});

test("external and child blockers suppress keyboard navigation", async () => {
  let externallyBlocked = true;
  const selections: string[] = [];
  const runtime = createMocaLocalNavigationBoundaryRuntime({
    enabled: true,
    units,
    initialUnitId: "4-naming-1",
    beforeNavigate: async () => {},
    onSelection: ({ unit }) => selections.push(unit.id),
    onStageChange: () => {},
    isBlocked: () => externallyBlocked,
  });
  const target = new FakeTarget();
  runtime.attach(target);

  target.dispatch(keyboardEvent("ArrowRight"));
  await runtime.whenIdle();
  externallyBlocked = false;
  runtime.setBlocked("drawing-save", true);
  target.dispatch(keyboardEvent("ArrowRight"));
  await runtime.whenIdle();
  assert.deepEqual(selections, []);

  runtime.setBlocked("drawing-save", false);
  target.dispatch(keyboardEvent("ArrowRight"));
  await runtime.whenIdle();
  assert.deepEqual(selections, ["4-naming-2"]);
});

test("dispose removes the listener and suppresses a pending cleanup commit", async () => {
  const cleanup = deferred();
  const selections: string[] = [];
  const target = new FakeTarget();
  const runtime = createMocaLocalNavigationBoundaryRuntime({
    enabled: true,
    units,
    initialUnitId: "4-naming-1",
    beforeNavigate: () => cleanup.promise,
    onSelection: ({ unit }) => selections.push(unit.id),
    onStageChange: () => {},
  });
  runtime.attach(target);
  target.dispatch(keyboardEvent("ArrowRight"));
  runtime.dispose();
  cleanup.resolve();
  await runtime.whenIdle();

  assert.equal(target.listener, null);
  assert.equal(target.removeCount, 1);
  assert.deepEqual(selections, []);
});

test("disabled production model creates no controller or session", () => {
  let controllerFactories = 0;
  let sessionFactories = 0;
  const runtime = createMocaLocalNavigationBoundaryRuntime({
    enabled: false,
    units,
    initialUnitId: "4-naming-1",
    beforeNavigate: async () => {},
    onSelection: () => {},
    onStageChange: () => {},
    createController: () => {
      controllerFactories += 1;
      throw new Error("controller must not be created");
    },
    createSession: () => {
      sessionFactories += 1;
      throw new Error("session must not be created");
    },
  });
  const target = new FakeTarget();
  const detach = runtime.attach(target);
  detach();

  assert.equal(runtime.enabled, false);
  assert.equal(controllerFactories, 0);
  assert.equal(sessionFactories, 0);
  assert.equal(target.addCount, 0);
});

test("drawing completion exposes only an artifact recorded after successful save", async () => {
  const selections: Array<{
    entry: string;
    drawingArtifact?: { svgContent: string };
    revision: number;
  }> = [];
  const target = new FakeTarget();
  const drawingUnits = [units[2], units[3]];
  const runtime = createMocaLocalNavigationBoundaryRuntime({
    enabled: true,
    units: drawingUnits,
    initialUnitId: "5-memory-1",
    beforeNavigate: async () => {},
    onSelection: (selection) =>
      selections.push({
        entry: selection.entry,
        drawingArtifact: selection.state.drawingArtifact,
        revision: selection.revision,
      }),
    onStageChange: () => {},
  });
  runtime.attach(target);
  target.dispatch(keyboardEvent("ArrowRight"));
  await runtime.whenIdle();

  assert.throws(() => runtime.completeSelectedUnit("1-drawing"), /saved drawing/);
  const artifact = {
    width: 100,
    height: 80,
    strokes: [],
    svgContent: "<svg viewBox=\"0 0 100 80\"></svg>",
    durationMs: 400,
  };
  runtime.recordSavedDrawing("1-drawing", artifact);
  runtime.completeSelectedUnit("1-drawing");

  assert.equal(selections.at(-1)?.entry, "revisit");
  assert.equal(selections.at(-1)?.drawingArtifact, artifact);
});

test("normally completed units retain completion on the first keyboard revisit", async () => {
  const selections: Array<{
    id: string;
    entry: string;
    completion: string;
  }> = [];
  const target = new FakeTarget();
  const runtime = createMocaLocalNavigationBoundaryRuntime({
    enabled: true,
    units,
    initialUnitId: "4-naming-1",
    beforeNavigate: async () => {},
    onSelection: (selection) =>
      selections.push({
        id: selection.unit.id,
        entry: selection.entry,
        completion: selection.state.completion,
      }),
    onStageChange: () => {},
  });
  runtime.attach(target);

  runtime.completeSelectedUnit("4-naming-1");
  runtime.syncCurrentUnit("4-naming-2");
  runtime.completeSelectedUnit("4-naming-2");

  assert.equal(runtime.getUnitState("4-naming-1").completion, "voice-complete");
  assert.equal(runtime.getUnitState("4-naming-2").completion, "voice-complete");

  target.dispatch(keyboardEvent("ArrowLeft"));
  await runtime.whenIdle();

  assert.deepEqual(selections, [
    {
      id: "4-naming-1",
      entry: "revisit",
      completion: "voice-complete",
    },
  ]);
});

test("navigation aborts and releases every tracked background submission", () => {
  const controllers = new Set([
    new AbortController(),
    new AbortController(),
  ]);
  const signals = [...controllers].map((controller) => controller.signal);

  abortMocaNavigationRequests(controllers);

  assert.equal(controllers.size, 0);
  assert.ok(signals.every((signal) => signal.aborted));
});

test("page and container keep the local boundary behind a DEV-only structural branch", () => {
  const page = readFileSync(
    new URL("../src/features/ad-test/pages/AdTestPage.tsx", import.meta.url),
    "utf8"
  );
  const container = readFileSync(
    new URL("../src/features/ad-test/components/AdTestContainer.tsx", import.meta.url),
    "utf8"
  );

  assert.match(
    page,
    /import\.meta\.env\.DEV &&\s*hasStartedTest &&\s*isActive &&\s*activeBattery === "moca-8\.3-mandarin"/
  );
  assert.match(page, /<MocaLocalKeyboardNavigationBoundary/);
  assert.match(
    page,
    /mocaLocalNavigationIsolation=\{Boolean\(localNavigation\)\}/
  );
  assert.match(container, /if \(import\.meta\.env\.DEV && localNavigationSelection\)/);
  assert.match(
    container,
    /import\.meta\.env\.DEV &&\s*mocaLocalNavigationIsolation &&[\s\S]*stage === 8/
  );
  assert.match(container, /<MocaLocalNavigationStage/);

  const cleanup = page.indexOf("await discardMocaActivityBeforeNavigation()");
  const fallbackStop = page.indexOf("await forceStopAllRecording()", cleanup);
  const backgroundAbort = page.indexOf(
    "abortMocaNavigationRequests(backgroundSubmitControllersRef.current)",
    page.indexOf("const handleMocaBeforeNavigate")
  );
  assert.ok(cleanup >= 0);
  assert.ok(fallbackStop > cleanup);
  assert.ok(
    backgroundAbort >= 0 && backgroundAbort < cleanup,
    "background submissions must be aborted before resource cleanup is awaited"
  );
  assert.match(page, /signal: backgroundController\.signal/);
  assert.match(page, /stageIntroTimerRef/);
  assert.ok(
    (page.match(/mocaLocalSelectionActiveRef\.current/g) ?? []).length >= 3,
    "page timeout and fixed-intro effects must both observe local selection mode"
  );
  const localModeGuard = page.lastIndexOf(
    "mocaLocalSelectionActiveRef.current",
    page.indexOf("if (stageHasManagedPromptAudio")
  );
  assert.ok(
    localModeGuard >= 0,
    "fixed stage intro must stop before scheduling work in local selection mode"
  );
});
