import type { DrawingArtifactPayload } from "@features/ad-test/types/adTest";
import {
  createMocaKeyboardNavigationController,
  createMocaLocalNavigationSession,
  type MocaLocalNavigationUnit,
  type MocaLocalUnitEntry,
  type MocaLocalUnitState,
  type MocaNavigationKeyboardTarget,
} from "./mocaLocalNavigation.ts";

export type MocaLocalNavigationSelection = {
  unit: MocaLocalNavigationUnit;
  entry: MocaLocalUnitEntry;
  revision: number;
  state: MocaLocalUnitState;
};

type ControllerFactory = typeof createMocaKeyboardNavigationController;
type SessionFactory = typeof createMocaLocalNavigationSession;

type Options = {
  enabled: boolean;
  units: readonly MocaLocalNavigationUnit[];
  initialUnitId: string;
  beforeNavigate: () => Promise<void>;
  onSelection: (selection: MocaLocalNavigationSelection) => void;
  onStageChange: (stage: number) => void;
  isBlocked?: () => boolean;
  onPendingTargetChange?: (pending: boolean) => void;
  createController?: ControllerFactory;
  createSession?: SessionFactory;
};

export function createMocaLocalNavigationBoundaryRuntime(options: Options) {
  if (!options.enabled) {
    return {
      enabled: false as const,
      attach: (_target: MocaNavigationKeyboardTarget) => () => {},
      syncCurrentUnit: (_unitId: string) => {},
      setBlocked: (_source: string, _blocked: boolean) => {},
      recordSavedDrawing: (
        _unitId: string,
        _artifact: DrawingArtifactPayload
      ) => {},
      completeSelectedUnit: (_unitId: string) => {},
      getUnitState: (_unitId: string): MocaLocalUnitState => ({
        completion: "pending",
      }),
      targetMounted: (_revision: number) => false,
      isWaitingForTarget: () => false,
      whenIdle: () => Promise.resolve(),
      dispose: () => {},
    };
  }

  const createSession = options.createSession ?? createMocaLocalNavigationSession;
  const createController =
    options.createController ?? createMocaKeyboardNavigationController;
  const session = createSession(options.units);
  const unitsById = new Map(options.units.map((unit) => [unit.id, unit]));
  const blockedSources = new Set<string>();
  const detachHandlers = new Set<() => void>();
  let disposed = false;
  let waitingForTarget = false;
  let revision = 0;
  let selection: MocaLocalNavigationSelection | null = null;

  const setWaitingForTarget = (pending: boolean) => {
    if (waitingForTarget === pending) return;
    waitingForTarget = pending;
    options.onPendingTargetChange?.(pending);
  };

  const controller = createController({
    units: options.units,
    initialUnitId: options.initialUnitId,
    beforeNavigate: async () => {
      setWaitingForTarget(true);
      try {
        await options.beforeNavigate();
      } catch (error) {
        setWaitingForTarget(false);
        throw error;
      }
    },
    commitNavigation: ({ unit, isRevisit }) => {
      if (disposed) return;
      revision += 1;
      selection = {
        unit,
        entry: isRevisit ? "revisit" : "first",
        revision,
        state: session.get(unit.id),
      };
      options.onSelection(selection);
      options.onStageChange(unit.stage);
    },
    isBlocked: () =>
      disposed ||
      waitingForTarget ||
      blockedSources.size > 0 ||
      Boolean(options.isBlocked?.()),
  });

  return {
    enabled: true as const,
    attach(target: MocaNavigationKeyboardTarget) {
      if (disposed) return () => {};
      const detachController = controller.attach(target, true);
      const detach = () => {
        detachController();
        detachHandlers.delete(detach);
      };
      detachHandlers.add(detach);
      return detach;
    },
    syncCurrentUnit(unitId: string) {
      if (disposed || !unitsById.has(unitId)) return;
      controller.syncCurrentUnit(unitId);
    },
    setBlocked(source: string, blocked: boolean) {
      if (blocked) {
        blockedSources.add(source);
      } else {
        blockedSources.delete(source);
      }
    },
    recordSavedDrawing(unitId: string, artifact: DrawingArtifactPayload) {
      const unit = unitsById.get(unitId);
      if (!unit || unit.kind !== "drawing") {
        throw new Error(`Unknown MoCA drawing unit: ${unitId}`);
      }
      session.complete(unitId, { drawingArtifact: artifact });
    },
    completeSelectedUnit(unitId: string) {
      const unit = unitsById.get(unitId);
      if (!unit) return;
      const state = session.get(unitId);
      if (
        unit.kind === "drawing" &&
        state.drawingArtifact === undefined
      ) {
        throw new Error("A saved drawing artifact is required before completion.");
      }
      if (state.completion === "pending") {
        session.complete(unitId);
      }
      if (!selection || selection.unit.id !== unitId) return;
      revision += 1;
      selection = {
        ...selection,
        entry: "revisit",
        revision,
        state: session.get(unitId),
      };
      options.onSelection(selection);
    },
    getUnitState(unitId: string) {
      return session.get(unitId);
    },
    targetMounted(targetRevision: number) {
      if (
        disposed ||
        !waitingForTarget ||
        selection?.revision !== targetRevision
      ) {
        return false;
      }
      setWaitingForTarget(false);
      return true;
    },
    isWaitingForTarget() {
      return waitingForTarget;
    },
    whenIdle() {
      return controller.whenIdle();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      controller.dispose();
      for (const detach of [...detachHandlers]) detach();
      setWaitingForTarget(false);
      blockedSources.clear();
    },
  };
}
