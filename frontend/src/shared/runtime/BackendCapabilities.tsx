import { useEffect, useState, type ReactNode } from "react";
import { FRONTEND_ONLY } from "@shared/devMode";
import {
  availableCapabilities,
  BackendCapabilitiesContext,
  fetchBackendCapabilities,
  unavailableCapabilities,
  useBackendCapabilities,
  type BackendCapabilitiesState,
} from "@shared/runtime/backendCapabilitiesContext";

export function BackendCapabilitiesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<BackendCapabilitiesState>(() =>
    FRONTEND_ONLY
      ? { ...availableCapabilities, isLoading: false, error: null }
      : { ...unavailableCapabilities, isLoading: true, error: null }
  );

  useEffect(() => {
    if (FRONTEND_ONLY) return;

    let disposed = false;
    void fetchBackendCapabilities()
      .then((capabilities) => {
        if (!disposed) {
          setState({ ...capabilities, isLoading: false, error: null });
        }
      })
      .catch(() => {
        if (!disposed) {
          setState({
            ...unavailableCapabilities,
            isLoading: false,
            error: "无法读取后端能力状态。",
          });
        }
      });

    return () => {
      disposed = true;
    };
  }, []);

  return (
    <BackendCapabilitiesContext.Provider value={state}>
      {children}
    </BackendCapabilitiesContext.Provider>
  );
}

export function BackendCapabilitiesBanner() {
  const capabilities = useBackendCapabilities();
  if (capabilities.isLoading) return null;

  const unavailable = [
    !capabilities.hasChatModel ? "对话模型" : null,
    !capabilities.hasSaucEnv ? "语音识别" : null,
    !capabilities.hasTtsEnv ? "语音合成" : null,
  ].filter((item): item is string => item != null);

  if (unavailable.length === 0 && !capabilities.error) return null;

  return (
    <div className="compatibility-banner-stack" aria-live="polite">
      <div className="compatibility-banner warning">
        <div className="compatibility-banner-title">部分后端能力不可用</div>
        <div className="compatibility-banner-copy">
          {capabilities.error || `${unavailable.join("、")}尚未配置，相关操作已禁用。`}
        </div>
      </div>
    </div>
  );
}
