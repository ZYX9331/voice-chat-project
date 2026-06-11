import type { AuthUser } from "@features/auth/api/authApi";
import { AUTH_EXPERIENCE_KEY } from "@shared/storageKeys";

export type AuthEntry = "staff" | "patient";

export const DEFAULT_AUTH_ENTRY: AuthEntry = "staff";

export function normalizeAuthEntry(value: string | null | undefined): AuthEntry {
  return value === "patient" ? "patient" : DEFAULT_AUTH_ENTRY;
}

export function getStoredAuthEntry(): AuthEntry {
  if (typeof window === "undefined") return DEFAULT_AUTH_ENTRY;
  return normalizeAuthEntry(localStorage.getItem(AUTH_EXPERIENCE_KEY));
}

export function setStoredAuthEntry(entry: AuthEntry) {
  if (typeof window === "undefined") return;
  localStorage.setItem(AUTH_EXPERIENCE_KEY, entry);
}

export function resolveAuthenticatedPath(
  user: AuthUser | null,
  entry: AuthEntry
): string {
  if (entry === "patient") return "/companion";
  return user?.role === "admin" ? "/screening-admin" : "/ad-test";
}
