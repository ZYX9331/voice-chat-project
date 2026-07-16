import { createContext, useContext } from "react";
import { API_BASE } from "@shared/config";
import { FRONTEND_ONLY } from "@shared/devMode";

export type BackendCapabilities = {
  hasSaucEnv: boolean;
  hasChatModel: boolean;
  hasTtsEnv: boolean;
};

export type BackendCapabilitiesState = BackendCapabilities & {
  isLoading: boolean;
  error: string | null;
};

export const unavailableCapabilities: BackendCapabilities = {
  hasSaucEnv: false,
  hasChatModel: false,
  hasTtsEnv: false,
};

export const availableCapabilities: BackendCapabilities = {
  hasSaucEnv: true,
  hasChatModel: true,
  hasTtsEnv: true,
};

export const BackendCapabilitiesContext = createContext<BackendCapabilitiesState>({
  ...unavailableCapabilities,
  isLoading: !FRONTEND_ONLY,
  error: null,
});

function readCapabilities(payload: Record<string, unknown>): BackendCapabilities {
  return {
    hasSaucEnv: payload.has_sauc_env === true,
    hasChatModel: payload.has_chat_model === true,
    hasTtsEnv: payload.has_tts_env === true,
  };
}

export async function fetchBackendCapabilities(): Promise<BackendCapabilities> {
  const response = await fetch(`${API_BASE}/health`);
  if (!response.ok) {
    throw new Error(`Health check failed: ${response.status}`);
  }
  return readCapabilities((await response.json()) as Record<string, unknown>);
}

export function useBackendCapabilities() {
  return useContext(BackendCapabilitiesContext);
}
