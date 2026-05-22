import { useContext } from "react";
import { CompatibilityContext } from "@shared/runtime/CompatibilityContext";

export function useCompatibility() {
  const value = useContext(CompatibilityContext);
  if (!value) {
    throw new Error("useCompatibility must be used inside CompatibilityProvider");
  }
  return value;
}
