import type { FacilityRoleKind } from "@/generated/prisma/enums";
import { type FacilityActor, may, mayActAsCoach } from "@/lib/team/permissions";

/** Whether someone with these roles may see the facility's schedule: anyone with a role. */
export function canSeeSchedule(roles: readonly FacilityRoleKind[]): boolean {
  return roles.length > 0;
}

/**
 * Whether someone may see the list of a session whose coaches and group's
 * coaches are `coachIds`.
 */
export function canSeeSessionList(actor: FacilityActor, coachIds: readonly string[]): boolean {
  return mayActAsCoach(actor, coachIds);
}

/** Whether someone may move, cancel and resize sessions and change their coaches. */
export function canChangeSessions(roles: readonly FacilityRoleKind[]): boolean {
  return may(roles, "manageGroups");
}

/** Whether someone is shown that a session's time needs checking: staff and coordinators. */
export function canSeeClockIssues(roles: readonly FacilityRoleKind[]): boolean {
  return roles.includes("STAFF") || roles.includes("COORDINATOR");
}
