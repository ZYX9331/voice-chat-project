export function resolveAuthRolePath(role: string | null | undefined) {
  if (role === "admin") return "/screening-admin";
  if (role === "clinician") return "/ad-test";
  if (role === "user") return "/companion";
  return null;
}

export function resolveAuthenticatedRolePath(
  role: string | null | undefined,
  entry: string | null | undefined
) {
  const rolePath = resolveAuthRolePath(role);
  if (rolePath === null) return null;
  if (entry === "patient") return "/companion";
  if (role === "user" && entry === "staff") return "/ad-test";
  return rolePath;
}
