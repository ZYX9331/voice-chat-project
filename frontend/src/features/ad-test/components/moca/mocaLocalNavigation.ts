import type { DrawingArtifactPayload } from "@features/ad-test/types/adTest";

export type MocaLocalNavigationUnitKind = "drawing" | "voice" | "click";

export type MocaLocalNavigationUnit = {
  id: string;
  stage: number;
  kind: MocaLocalNavigationUnitKind;
  label: string;
  audioAssets: string[];
  completionAudioAssets?: string[];
  visualAssetPath?: string;
  conditional?: boolean;
};

type StageMeta = {
  stage: number;
};

type UnitWithoutStage = Omit<MocaLocalNavigationUnit, "stage">;

export function buildMocaLocalNavigationUnits(
  stageMeta: readonly StageMeta[],
  unitsByStage: Readonly<Record<number, readonly UnitWithoutStage[]>>
) {
  return stageMeta.flatMap(({ stage }) =>
    (unitsByStage[stage] ?? []).map((unit) => ({ ...unit, stage }))
  );
}

export type MocaNavigationKeyboardEvent = {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  target: unknown;
  preventDefault: () => void;
};

export type MocaNavigationKeyboardTarget = {
  addEventListener: (
    name: "keydown",
    listener: (event: MocaNavigationKeyboardEvent) => void
  ) => void;
  removeEventListener: (
    name: "keydown",
    listener: (event: MocaNavigationKeyboardEvent) => void
  ) => void;
};

type NavigationCommit = {
  unit: MocaLocalNavigationUnit;
  isRevisit: boolean;
};

type NavigationControllerOptions = {
  units: readonly MocaLocalNavigationUnit[];
  initialUnitId: string;
  beforeNavigate: () => Promise<void>;
  commitNavigation: (commit: NavigationCommit) => void;
  isBlocked?: () => boolean;
};

function isEditableTarget(target: unknown) {
  if (!target || typeof target !== "object") return false;
  const candidate = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    closest?: (selector: string) => unknown;
  };
  if (candidate.isContentEditable === true) return true;
  const tagName =
    typeof candidate.tagName === "string" ? candidate.tagName.toLowerCase() : "";
  if (tagName === "input" || tagName === "textarea" || tagName === "select") {
    return true;
  }
  return Boolean(
    typeof candidate.closest === "function" &&
      candidate.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")
  );
}

function shouldIgnoreKeyboardEvent(event: MocaNavigationKeyboardEvent) {
  return (
    (event.key !== "ArrowLeft" && event.key !== "ArrowRight") ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    event.repeat ||
    isEditableTarget(event.target)
  );
}

export function createMocaKeyboardNavigationController(
  options: NavigationControllerOptions
) {
  const units = [...options.units];
  const visited = new Set<string>();
  let currentIndex = Math.max(
    0,
    units.findIndex((unit) => unit.id === options.initialUnitId)
  );
  let locked = false;
  let disposed = false;
  let pendingNavigation: Promise<void> = Promise.resolve();

  if (units[currentIndex]) {
    visited.add(units[currentIndex].id);
  }

  const handleKeydown = (event: MocaNavigationKeyboardEvent) => {
    if (
      disposed ||
      locked ||
      options.isBlocked?.() ||
      shouldIgnoreKeyboardEvent(event)
    ) {
      return;
    }

    const direction = event.key === "ArrowLeft" ? -1 : 1;
    const targetIndex = currentIndex + direction;
    const unit = units[targetIndex];
    if (!unit) return;

    event.preventDefault();
    locked = true;
    const navigationAttempt = (async () => {
      try {
        await options.beforeNavigate();
        if (disposed) return;
        const isRevisit = visited.has(unit.id);
        currentIndex = targetIndex;
        visited.add(unit.id);
        options.commitNavigation({ unit, isRevisit });
      } finally {
        locked = false;
      }
    })();
    pendingNavigation = navigationAttempt;
    void navigationAttempt.catch(() => {});
  };

  return {
    handleKeydown,
    attach(target: MocaNavigationKeyboardTarget, enabled: boolean) {
      if (!enabled || disposed) return () => {};
      target.addEventListener("keydown", handleKeydown);
      return () => {
        target.removeEventListener("keydown", handleKeydown);
      };
    },
    syncCurrentUnit(unitId: string) {
      if (disposed) return;
      const nextIndex = units.findIndex((unit) => unit.id === unitId);
      if (nextIndex < 0 || locked) return;
      currentIndex = nextIndex;
      visited.add(unitId);
    },
    hasVisited(unitId: string) {
      return visited.has(unitId);
    },
    isLocked() {
      return locked;
    },
    whenIdle() {
      return pendingNavigation;
    },
    dispose() {
      disposed = true;
    },
  };
}

type DiscardHandler = () => Promise<void> | void;

export function createMocaNavigationLifecycle() {
  const discardHandlers = new Set<DiscardHandler>();
  const blockers = new Set<string>();
  let activityGeneration = 0;

  return {
    captureActivity() {
      return activityGeneration;
    },
    isActivityCurrent(activity: number) {
      return activity === activityGeneration;
    },
    registerDiscard(handler: DiscardHandler) {
      discardHandlers.add(handler);
      return () => {
        discardHandlers.delete(handler);
      };
    },
    setBlocked(source: string, blocked: boolean) {
      if (blocked) {
        blockers.add(source);
      } else {
        blockers.delete(source);
      }
    },
    isBlocked() {
      return blockers.size > 0;
    },
    async discardBeforeNavigation() {
      activityGeneration += 1;
      const results = await Promise.allSettled(
        [...discardHandlers].map((handler) =>
          Promise.resolve().then(() => handler())
        )
      );
      const failures = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : []
      );
      if (failures.length > 0) {
        throw new AggregateError(
          failures,
          "One or more MoCA navigation cleanup handlers failed."
        );
      }
    },
  };
}

export type MocaLocalUnitCompletion =
  | "pending"
  | "drawing-complete"
  | "voice-complete"
  | "click-complete";

export type MocaLocalUnitState = {
  completion: MocaLocalUnitCompletion;
  drawingArtifact?: DrawingArtifactPayload;
};

export function createMocaLocalNavigationSession(
  units: readonly MocaLocalNavigationUnit[]
) {
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const completions = new Map<string, MocaLocalUnitState>();

  const get = (unitId: string) =>
    completions.get(unitId) ?? { completion: "pending" as const };

  return {
    complete(unitId: string, options?: { drawingArtifact?: DrawingArtifactPayload }) {
      const unit = byId.get(unitId);
      if (!unit) throw new Error(`Unknown MoCA navigation unit: ${unitId}`);
      completions.set(unitId, {
        completion:
          unit.kind === "drawing"
            ? "drawing-complete"
            : unit.kind === "click"
              ? "click-complete"
              : "voice-complete",
        ...(options?.drawingArtifact !== undefined
          ? { drawingArtifact: options.drawingArtifact }
          : {}),
      });
    },
    get,
  };
}

export type MocaLocalUnitEntry = "first" | "revisit";

export function resolveMocaLocalUnitEntry(
  unit: MocaLocalNavigationUnit,
  entry: MocaLocalUnitEntry,
  state: MocaLocalUnitState = { completion: "pending" }
) {
  if (entry === "first") {
    return {
      resourcePolicy:
        unit.kind === "drawing"
          ? ("formal-drawing" as const)
          : unit.kind === "click"
            ? ("prompt-and-click" as const)
            : ("prompt-and-record" as const),
      completedView: null,
    };
  }
  return {
    resourcePolicy: "none" as const,
    completedView:
      unit.kind === "voice"
        ? ("voice-complete" as const)
        : unit.kind === "click"
          ? ("click-complete" as const)
          : state.drawingArtifact !== undefined
            ? ("drawing-snapshot" as const)
            : ("drawing-empty" as const),
  };
}

export function createMocaClickAudioPlan(unit: MocaLocalNavigationUnit) {
  const [introAudioAsset, ...activeAudioAssets] = unit.audioAssets;
  return {
    introAudioAssets: introAudioAsset ? [introAudioAsset] : [],
    activeAudioAssets,
  };
}

export function abortMocaNavigationRequests(
  controllers: Set<AbortController>
) {
  for (const controller of controllers) {
    controller.abort();
  }
  controllers.clear();
}
