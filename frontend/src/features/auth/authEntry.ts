import type { AuthUser } from "@features/auth/api/authApi";
import {
  resolveAuthenticatedRolePath,
  resolveAuthRolePath,
} from "@features/auth/authRoleRouting";

export type AuthEntry = "staff" | "patient";

export const DEFAULT_AUTH_ENTRY: AuthEntry = "staff";

export function isSupportedAuthRole(
  role: AuthUser["role"]
): role is NonNullable<AuthUser["role"]> {
  return resolveAuthRolePath(role) !== null;
}

export function resolveAuthenticatedPath(
  user: AuthUser | null,
  entry?: AuthEntry
): string | null {
  return resolveAuthenticatedRolePath(user?.role, entry);
}
