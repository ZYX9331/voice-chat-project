export function isSelfAssessmentRole(role: string | null | undefined) {
  return role?.trim().toLowerCase() === "user";
}

export function getSystemAssignedParticipantId(
  role: string | null | undefined,
  accountId: string | null | undefined
) {
  return isSelfAssessmentRole(role) ? accountId?.trim() || "" : "";
}
