import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createServer } from "vite";
import {
  buildMocaLocalNavigationUnits,
  createMocaClickAudioPlan,
  createMocaKeyboardNavigationController,
  createMocaLocalNavigationSession,
  resolveMocaLocalUnitEntry,
  createMocaNavigationLifecycle,
  type MocaLocalNavigationUnit,
} from "../src/features/ad-test/components/moca/mocaLocalNavigation.ts";

const stageMeta = Array.from({ length: 11 }, (_, index) => ({
  stage: index + 1,
  title: `Stage ${index + 1}`,
}));

const unitsByStage: Record<number, Omit<MocaLocalNavigationUnit, "stage">[]> = {
  1: [{ id: "1-drawing", kind: "drawing", label: "drawing 1", audioAssets: [] }],
  2: [{ id: "2-drawing", kind: "drawing", label: "drawing 2", audioAssets: [] }],
  3: [{ id: "3-drawing", kind: "drawing", label: "drawing 3", audioAssets: [] }],
  4: [1, 2, 3].map((index) => ({
    id: `4-naming-${index}`,
    kind: "voice" as const,
    label: `naming ${index}`,
    audioAssets: [`04-${index}.mp3`],
  })),
  5: [1, 2].map((index) => ({
    id: `5-memory-${index}`,
    kind: "voice" as const,
    label: `memory ${index}`,
    audioAssets: [`05-${index}.mp3`],
  })),
  6: [1, 2, 3, 4].map((index) => ({
    id: `6-attention-${index}`,
    kind: index === 3 ? ("click" as const) : ("voice" as const),
    label: `attention ${index}`,
    audioAssets: [`06-${index}.mp3`],
  })),
  7: [1, 2].map((index) => ({
    id: `7-repeat-${index}`,
    kind: "voice" as const,
    label: `repeat ${index}`,
    audioAssets: [`07-${index}.mp3`],
  })),
  8: [{ id: "8-fluency", kind: "voice", label: "fluency", audioAssets: ["08.mp3"] }],
  9: ["practice", "pair1", "pair2"].map((key) => ({
    id: `9-${key}`,
    kind: "voice" as const,
    label: key,
    audioAssets: [`09-${key}.mp3`],
  })),
  10: [
    {
      id: "10-free_recall",
      kind: "voice",
      label: "free recall",
      audioAssets: ["10-free.mp3"],
    },
    ...["leg", "cotton", "school", "tomato", "white"].flatMap((word) => [
      {
        id: `10-${word}-category`,
        kind: "voice" as const,
        label: `${word} category`,
        audioAssets: [`10-${word}-category.mp3`],
        conditional: true,
      },
      {
        id: `10-${word}-multiple_choice`,
        kind: "voice" as const,
        label: `${word} multiple choice`,
        audioAssets: [`10-${word}-mc.mp3`],
        conditional: true,
      },
    ]),
  ],
  11: [
    {
      id: "11-DATE_OPEN",
      kind: "voice",
      label: "date open",
      audioAssets: ["11-date.mp3"],
    },
    {
      id: "11-DATE_FOLLOWUP",
      kind: "voice",
      label: "date follow-up",
      audioAssets: ["11-date-follow-up.mp3"],
      conditional: true,
    },
    {
      id: "11-LOCATION",
      kind: "voice",
      label: "location",
      audioAssets: ["11-location.mp3"],
    },
  ],
};

function createKeyboardEvent(
  key: "ArrowLeft" | "ArrowRight",
  overrides: Record<string, unknown> = {}
) {
  let prevented = false;
  return {
    key,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    target: { tagName: "DIV", isContentEditable: false },
    preventDefault() {
      prevented = true;
    },
    get prevented() {
      return prevented;
    },
    ...overrides,
  };
}

class FakeKeyboardTarget {
  listener: ((event: ReturnType<typeof createKeyboardEvent>) => void) | null = null;
  addCount = 0;
  removeCount = 0;

  addEventListener(_name: "keydown", listener: (event: ReturnType<typeof createKeyboardEvent>) => void) {
    this.listener = listener;
    this.addCount += 1;
  }

  removeEventListener(
    _name: "keydown",
    listener: (event: ReturnType<typeof createKeyboardEvent>) => void
  ) {
    if (this.listener === listener) this.listener = null;
    this.removeCount += 1;
  }

  dispatch(event: ReturnType<typeof createKeyboardEvent>) {
    this.listener?.(event);
  }
}

test("registry preserves the configured minimum-unit order through stages 1-11", () => {
  const units = buildMocaLocalNavigationUnits(stageMeta, unitsByStage);
  assert.deepEqual(
    Object.fromEntries(
      stageMeta.map(({ stage }) => [
        stage,
        units.filter((unit) => unit.stage === stage).map((unit) => unit.id),
      ])
    ),
    Object.fromEntries(
      stageMeta.map(({ stage }) => [stage, unitsByStage[stage].map((unit) => unit.id)])
    )
  );
  assert.equal(units.filter((unit) => unit.stage === 4).length, 3);
  assert.equal(units.filter((unit) => unit.stage === 5).length, 2);
  assert.equal(units.filter((unit) => unit.stage === 6).length, 4);
  assert.equal(units.filter((unit) => unit.stage === 7).length, 2);
  assert.equal(units.filter((unit) => unit.stage === 9).length, 3);
  assert.equal(units.filter((unit) => unit.stage === 10).length, 11);
  assert.equal(units.filter((unit) => unit.stage === 11).length, 3);
  assert.deepEqual(
    units.filter((unit) => unit.conditional).map((unit) => unit.id),
    [
      "10-leg-category",
      "10-leg-multiple_choice",
      "10-cotton-category",
      "10-cotton-multiple_choice",
      "10-school-category",
      "10-school-multiple_choice",
      "10-tomato-category",
      "10-tomato-multiple_choice",
      "10-white-category",
      "10-white-multiple_choice",
      "11-DATE_FOLLOWUP",
    ]
  );
});

test("the application registry exposes every configured runtime unit in order", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: {
      alias: {
        "@features": `${root}/src/features`,
        "@shared": `${root}/src/shared`,
      },
    },
  });
  try {
    const config = (await server.ssrLoadModule(
      "/src/features/ad-test/components/moca/mocaStageConfig.ts"
    )) as { MOCA_LOCAL_NAVIGATION_UNITS: MocaLocalNavigationUnit[] };
    assert.deepEqual(
      config.MOCA_LOCAL_NAVIGATION_UNITS.map((unit) => unit.id),
      [
        "1-drawing",
        "2-drawing",
        "3-drawing",
        "4-naming-1",
        "4-naming-2",
        "4-naming-3",
        "5-memory-1",
        "5-memory-2",
        "6-attention-1",
        "6-attention-2",
        "6-attention-3",
        "6-attention-4",
        "7-repetition-1",
        "7-repetition-2",
        "8-fluency",
        "9-practice",
        "9-pair1",
        "9-pair2",
        "10-free_recall",
        "10-leg-category",
        "10-leg-multiple_choice",
        "10-cotton-category",
        "10-cotton-multiple_choice",
        "10-school-category",
        "10-school-multiple_choice",
        "10-tomato-category",
        "10-tomato-multiple_choice",
        "10-white-category",
        "10-white-multiple_choice",
        "11-DATE_OPEN",
        "11-DATE_FOLLOWUP",
        "11-LOCATION",
      ]
    );
    assert.deepEqual(
      config.MOCA_LOCAL_NAVIGATION_UNITS
        .filter((unit) => unit.stage === 4)
        .map((unit) => unit.visualAssetPath),
      ["images/2-1.png", "images/2-2.png", "images/2-3.png"]
    );
  } finally {
    await server.close();
  }
});

test("DEV navigation boundary isolates stage 8 from ASR, SSE, and LLM handlers", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: {
      alias: {
        "@features": `${root}/src/features`,
        "@shared": `${root}/src/shared`,
      },
    },
  });
  try {
    const [
      { default: AdTestContainer },
      { default: MocaLocalNavigationStage },
      { default: MocaFluencyStage },
    ] = await Promise.all([
        server.ssrLoadModule(
          "/src/features/ad-test/components/AdTestContainer.tsx"
        ),
        server.ssrLoadModule(
          "/src/features/ad-test/components/moca/MocaLocalNavigationStage.tsx"
        ),
        server.ssrLoadModule(
          "/src/features/ad-test/components/moca/MocaFluencyStage.tsx"
        ),
      ]);
    let stageCompletions = 0;
    let audioSubmissions = 0;
    let llmEntries = 0;
    const rendered = AdTestContainer({
      battery: "moca-8.3-mandarin",
      stage: 8,
      isActive: true,
      autoPlayAudioUrl: "",
      onAutoPlayHandled: () => {},
      onAudioReady: () => {
        audioSubmissions += 1;
      },
      onStageComplete: () => {
        stageCompletions += 1;
      },
      onLlmDialogueEntry: () => {
        llmEntries += 1;
      },
      mocaLocalNavigationIsolation: true,
    }) as {
      type: unknown;
      props: {
        unit: MocaLocalNavigationUnit;
        entry: string;
        state: { completion: string };
        onComplete: () => void;
        onAudioReady?: unknown;
        onLlmDialogueEntry?: unknown;
      };
    };

    assert.equal(rendered.type, MocaLocalNavigationStage);
    assert.equal(rendered.props.unit.id, "8-fluency");
    assert.equal(rendered.props.entry, "first");
    assert.equal(rendered.props.state.completion, "pending");
    assert.equal(rendered.props.onAudioReady, undefined);
    assert.equal(rendered.props.onLlmDialogueEntry, undefined);

    rendered.props.onComplete();
    assert.equal(stageCompletions, 1);
    assert.equal(audioSubmissions, 0);
    assert.equal(llmEntries, 0);

    const formalStage = AdTestContainer({
      battery: "moca-8.3-mandarin",
      stage: 8,
      isActive: true,
      autoPlayAudioUrl: "",
      onAutoPlayHandled: () => {},
      onAudioReady: () => {},
      onStageComplete: () => {},
      mocaLocalNavigationIsolation: false,
    }) as { type: unknown };
    assert.equal(formalStage.type, MocaFluencyStage);
  } finally {
    await server.close();
  }
});

test("navigation awaits discard, locks key repeat, and distinguishes first entry from revisit", async () => {
  const units = buildMocaLocalNavigationUnits(stageMeta, unitsByStage);
  const commits: Array<{ id: string; revisit: boolean }> = [];
  const order: string[] = [];
  let releaseDiscard: (() => void) | null = null;
  const discardGate = new Promise<void>((resolve) => {
    releaseDiscard = resolve;
  });
  const controller = createMocaKeyboardNavigationController({
    units,
    initialUnitId: units[0].id,
    beforeNavigate: async () => {
      order.push("discard-start");
      await discardGate;
      order.push("discard-end");
    },
    commitNavigation: ({ unit, isRevisit }) => {
      order.push(`commit-${unit.id}`);
      commits.push({ id: unit.id, revisit: isRevisit });
    },
  });

  const firstRight = createKeyboardEvent("ArrowRight");
  const repeatedRight = createKeyboardEvent("ArrowRight", { repeat: true });
  controller.handleKeydown(firstRight);
  controller.handleKeydown(repeatedRight);
  assert.equal(firstRight.prevented, true);
  assert.equal(repeatedRight.prevented, false);
  assert.deepEqual(commits, []);

  releaseDiscard?.();
  await controller.whenIdle();
  assert.deepEqual(order, ["discard-start", "discard-end", "commit-2-drawing"]);
  assert.deepEqual(commits, [{ id: "2-drawing", revisit: false }]);

  controller.handleKeydown(createKeyboardEvent("ArrowLeft"));
  await controller.whenIdle();
  assert.deepEqual(commits.at(-1), { id: "1-drawing", revisit: true });
});

test("modified arrows, editable focus, and first/last boundaries are no-ops", async () => {
  const units = buildMocaLocalNavigationUnits(stageMeta, unitsByStage);
  const commits: string[] = [];
  const controller = createMocaKeyboardNavigationController({
    units,
    initialUnitId: units[0].id,
    beforeNavigate: async () => {},
    commitNavigation: ({ unit }) => commits.push(unit.id),
  });

  controller.handleKeydown(createKeyboardEvent("ArrowLeft"));
  controller.handleKeydown(createKeyboardEvent("ArrowRight", { ctrlKey: true }));
  controller.handleKeydown(createKeyboardEvent("ArrowRight", { altKey: true }));
  controller.handleKeydown(createKeyboardEvent("ArrowRight", { metaKey: true }));
  controller.handleKeydown(createKeyboardEvent("ArrowRight", { shiftKey: true }));
  controller.handleKeydown(
    createKeyboardEvent("ArrowRight", {
      target: { tagName: "TEXTAREA", isContentEditable: false },
    })
  );
  controller.handleKeydown(
    createKeyboardEvent("ArrowRight", {
      target: { tagName: "DIV", isContentEditable: true },
    })
  );
  await controller.whenIdle();
  assert.deepEqual(commits, []);

  controller.syncCurrentUnit(units.at(-1)!.id);
  controller.handleKeydown(createKeyboardEvent("ArrowRight"));
  await controller.whenIdle();
  assert.deepEqual(commits, []);
});

test("lifecycle invalidates late callbacks before discarding every resource", async () => {
  const lifecycle = createMocaNavigationLifecycle();
  const activity = lifecycle.captureActivity();
  const resources = {
    audio: true,
    recorder: true,
    microphone: true,
    cloneTrack: true,
    asr: true,
    websocket: true,
    sse: true,
    request: true,
    countdown: true,
    delayedPrompt: true,
    autoSubmit: true,
    autoAdvance: true,
    retry: true,
  };
  let polluted = false;

  lifecycle.registerDiscard(async () => {
    assert.equal(lifecycle.isActivityCurrent(activity), false);
    for (const key of Object.keys(resources) as Array<keyof typeof resources>) {
      resources[key] = false;
    }
    await Promise.resolve();
  });

  const leave = lifecycle.discardBeforeNavigation();
  if (lifecycle.isActivityCurrent(activity)) polluted = true;
  await leave;

  assert.equal(polluted, false);
  assert.deepEqual(
    resources,
    Object.fromEntries(Object.keys(resources).map((key) => [key, false]))
  );
});

test("lifecycle awaits every cleanup and reports aggregate failure", async () => {
  const lifecycle = createMocaNavigationLifecycle();
  const started: string[] = [];
  const finished: string[] = [];
  let releaseFirst: (() => void) | null = null;
  let releaseSecond: (() => void) | null = null;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const secondGate = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });

  lifecycle.registerDiscard(async () => {
    started.push("audio-recorder-asr");
    await firstGate;
    finished.push("audio-recorder-asr");
  });
  lifecycle.registerDiscard(async () => {
    started.push("sse-request-timers");
    await secondGate;
    finished.push("sse-request-timers");
    throw new Error("simulated cleanup failure");
  });

  let settled = false;
  const discard = lifecycle.discardBeforeNavigation();
  void discard.finally(() => {
    settled = true;
  }).catch(() => {});
  await Promise.resolve();
  assert.deepEqual(started, ["audio-recorder-asr", "sse-request-timers"]);
  assert.equal(settled, false);

  releaseFirst?.();
  await Promise.resolve();
  assert.equal(settled, false);
  releaseSecond?.();
  await assert.rejects(discard, AggregateError);
  assert.equal(settled, true);
  assert.deepEqual(finished, ["audio-recorder-asr", "sse-request-timers"]);
});

test("failed aggregate cleanup unlocks the controller and never advances", async () => {
  const units = buildMocaLocalNavigationUnits(stageMeta, unitsByStage);
  const commits: string[] = [];
  let attempts = 0;
  const lifecycle = createMocaNavigationLifecycle();
  lifecycle.registerDiscard(async () => {
    attempts += 1;
    throw new Error("cleanup coordinator failed");
  });
  const controller = createMocaKeyboardNavigationController({
    units,
    initialUnitId: units[0].id,
    beforeNavigate: () => lifecycle.discardBeforeNavigation(),
    commitNavigation: ({ unit }) => commits.push(unit.id),
  });

  controller.handleKeydown(createKeyboardEvent("ArrowRight"));
  await assert.rejects(controller.whenIdle(), AggregateError);
  assert.equal(controller.isLocked(), false);
  assert.deepEqual(commits, []);

  controller.handleKeydown(createKeyboardEvent("ArrowRight"));
  await assert.rejects(controller.whenIdle(), AggregateError);
  assert.equal(attempts, 2);
  assert.equal(controller.isLocked(), false);
  assert.deepEqual(commits, []);
});

test("production-disabled attachment registers nothing and enabled attachment removes on dispose", () => {
  const units = buildMocaLocalNavigationUnits(stageMeta, unitsByStage);
  const target = new FakeKeyboardTarget();
  const controller = createMocaKeyboardNavigationController({
    units,
    initialUnitId: units[0].id,
    beforeNavigate: async () => {},
    commitNavigation: () => {},
  });

  const disposeDisabled = controller.attach(target, false);
  assert.equal(target.addCount, 0);
  disposeDisabled();
  assert.equal(target.removeCount, 0);

  const dispose = controller.attach(target, true);
  assert.equal(target.addCount, 1);
  dispose();
  assert.equal(target.removeCount, 1);
  assert.equal(target.listener, null);
});

test("local session keeps completion state isolated per minimum unit", () => {
  const units = buildMocaLocalNavigationUnits(stageMeta, unitsByStage);
  const session = createMocaLocalNavigationSession(units);
  const naming = units.find((unit) => unit.id === "4-naming-1")!;
  assert.equal(
    resolveMocaLocalUnitEntry(naming, "first", session.get(naming.id)).resourcePolicy,
    "prompt-and-record"
  );
  assert.equal(
    resolveMocaLocalUnitEntry(naming, "revisit", session.get(naming.id)).resourcePolicy,
    "none"
  );
  session.complete("4-naming-1");
  assert.equal(session.get("4-naming-1").completion, "voice-complete");
  assert.equal(session.get("4-naming-2").completion, "pending");

  session.complete("6-attention-3");
  assert.equal(session.get("6-attention-3").completion, "click-complete");
  const savedArtifact = {
    width: 100,
    height: 80,
    strokes: [],
    svgContent: "<svg viewBox=\"0 0 100 80\"></svg>",
    durationMs: 500,
  };
  session.complete("1-drawing", { drawingArtifact: savedArtifact });
  assert.deepEqual(session.get("1-drawing"), {
    completion: "drawing-complete",
    drawingArtifact: savedArtifact,
  });
});

test("entry model is resource-lazy for revisits and distinguishes completed views", () => {
  const units = buildMocaLocalNavigationUnits(stageMeta, unitsByStage);
  const drawing = units.find((unit) => unit.id === "1-drawing")!;
  const click = units.find((unit) => unit.id === "6-attention-3")!;
  const voice = units.find((unit) => unit.id === "8-fluency")!;

  assert.equal(resolveMocaLocalUnitEntry(voice, "first").resourcePolicy, "prompt-and-record");
  assert.equal(resolveMocaLocalUnitEntry(click, "first").resourcePolicy, "prompt-and-click");
  assert.equal(resolveMocaLocalUnitEntry(drawing, "first").resourcePolicy, "formal-drawing");
  assert.deepEqual(resolveMocaLocalUnitEntry(voice, "revisit"), {
    resourcePolicy: "none",
    completedView: "voice-complete",
  });
  assert.deepEqual(resolveMocaLocalUnitEntry(click, "revisit"), {
    resourcePolicy: "none",
    completedView: "click-complete",
  });
  assert.equal(
    resolveMocaLocalUnitEntry(drawing, "revisit").completedView,
    "drawing-empty"
  );
  assert.equal(
    resolveMocaLocalUnitEntry(drawing, "revisit", {
      completion: "drawing-complete",
      drawingArtifact: {
        width: 100,
        height: 80,
        strokes: [],
        svgContent: "<svg />",
        durationMs: 500,
      },
    }).completedView,
    "drawing-snapshot"
  );
});

test("click audio plan separates the intro from the active response material", () => {
  const click = buildMocaLocalNavigationUnits(stageMeta, unitsByStage).find(
    (unit) => unit.id === "6-attention-3"
  )!;
  click.audioAssets = [
    "tts-audio/06-3-vigilance-intro.mp3",
    "tts-audio/06-3-vigilance.mp3",
  ];

  assert.deepEqual(createMocaClickAudioPlan(click), {
    introAudioAssets: ["tts-audio/06-3-vigilance-intro.mp3"],
    activeAudioAssets: ["tts-audio/06-3-vigilance.mp3"],
  });
});
