const frontendOnlyRequested = import.meta.env.VITE_FRONTEND_ONLY === "true";

if (frontendOnlyRequested && !import.meta.env.DEV) {
  throw new Error("VITE_FRONTEND_ONLY is only allowed in local development.");
}

export const FRONTEND_ONLY = frontendOnlyRequested;

// Demo controls are available only from the local Vite development server.
export const SHOW_MOCA_DEBUG_SKIP = import.meta.env.DEV;
export const SHOW_MOCA_LLM_DIALOGUE = import.meta.env.DEV;
