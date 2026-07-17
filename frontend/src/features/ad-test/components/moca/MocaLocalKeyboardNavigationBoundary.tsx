import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  MOCA_LOCAL_NAVIGATION_UNITS,
} from "@features/ad-test/components/moca/mocaStageConfig";
import {
  createMocaLocalNavigationBoundaryRuntime,
  type MocaLocalNavigationSelection,
} from "@features/ad-test/components/moca/mocaLocalNavigationBoundaryRuntime";
import type { DrawingArtifactPayload } from "@features/ad-test/types/adTest";

export type MocaLocalNavigationRenderContext = {
  selection: MocaLocalNavigationSelection | null;
  onMocaUnitChange: (unitId: string) => void;
  onDrawingSaved: (
    unitId: string,
    artifact: DrawingArtifactPayload
  ) => void;
  onLocalUnitComplete: (unitId: string) => void;
  onNavigationBlockingChange: (blocked: boolean) => void;
};

type Props = {
  stage: number;
  beforeNavigate: () => Promise<void>;
  onStageChange: (stage: number) => void;
  onTargetMounted: () => void;
  isBlocked: () => boolean;
  onSelectionModeChange?: (active: boolean) => void;
  children: (context: MocaLocalNavigationRenderContext) => ReactNode;
};

export default function MocaLocalKeyboardNavigationBoundary(props: Props) {
  const [selection, setSelection] =
    useState<MocaLocalNavigationSelection | null>(null);
  const runtimeRef = useRef<ReturnType<
    typeof createMocaLocalNavigationBoundaryRuntime
  > | null>(null);
  const latestPropsRef = useRef(props);
  const reportedUnitIdRef = useRef("");
  latestPropsRef.current = props;

  useLayoutEffect(() => {
    const initialUnit =
      MOCA_LOCAL_NAVIGATION_UNITS.find(
        (unit) => unit.id === reportedUnitIdRef.current
      ) ??
      MOCA_LOCAL_NAVIGATION_UNITS.find((unit) => unit.stage === props.stage) ??
      MOCA_LOCAL_NAVIGATION_UNITS[0];
    if (!initialUnit) return;

    const runtime = createMocaLocalNavigationBoundaryRuntime({
      enabled: true,
      units: MOCA_LOCAL_NAVIGATION_UNITS,
      initialUnitId: initialUnit.id,
      beforeNavigate: () => latestPropsRef.current.beforeNavigate(),
      onSelection: (nextSelection) => {
        latestPropsRef.current.onSelectionModeChange?.(true);
        setSelection(nextSelection);
      },
      onStageChange: (stage) => latestPropsRef.current.onStageChange(stage),
      isBlocked: () => latestPropsRef.current.isBlocked(),
    });
    runtimeRef.current = runtime;
    if (reportedUnitIdRef.current) {
      runtime.syncCurrentUnit(reportedUnitIdRef.current);
    }
    const detach = runtime.attach(window);

    return () => {
      detach();
      runtime.dispose();
      if (runtimeRef.current === runtime) {
        runtimeRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!selection) return;
    latestPropsRef.current.onSelectionModeChange?.(true);
    if (runtimeRef.current?.targetMounted(selection.revision)) {
      latestPropsRef.current.onTargetMounted();
    }
  }, [selection]);

  useLayoutEffect(() => {
    latestPropsRef.current.onSelectionModeChange?.(false);
    return () => {
      latestPropsRef.current.onSelectionModeChange?.(false);
    };
  }, []);

  const onMocaUnitChange = useCallback((unitId: string) => {
    const previousUnitId = reportedUnitIdRef.current;
    if (previousUnitId && previousUnitId !== unitId) {
      const previousUnit = MOCA_LOCAL_NAVIGATION_UNITS.find(
        (unit) => unit.id === previousUnitId
      );
      if (previousUnit && previousUnit.kind !== "drawing") {
        runtimeRef.current?.completeSelectedUnit(previousUnitId);
      }
    }
    reportedUnitIdRef.current = unitId;
    runtimeRef.current?.syncCurrentUnit(unitId);
  }, []);

  const onDrawingSaved = useCallback(
    (unitId: string, artifact: DrawingArtifactPayload) => {
      runtimeRef.current?.recordSavedDrawing(unitId, artifact);
    },
    []
  );

  const onLocalUnitComplete = useCallback((unitId: string) => {
    runtimeRef.current?.completeSelectedUnit(unitId);
  }, []);

  const onNavigationBlockingChange = useCallback((blocked: boolean) => {
    runtimeRef.current?.setBlocked("drawing-save", blocked);
  }, []);

  return (
    <Fragment key={selection?.revision ?? "formal"}>
      {props.children({
        selection,
        onMocaUnitChange,
        onDrawingSaved,
        onLocalUnitComplete,
        onNavigationBlockingChange,
      })}
    </Fragment>
  );
}
