import type { FacilityRoleKind } from "@/generated/prisma/enums";
import { type FacilityActor, may, mayActAsCoach } from "@/lib/team/permissions";

/** Whether someone with these roles may see the facility's groups: anyone with a role. */
export function canSeeGroups(roles: readonly FacilityRoleKind[]): boolean {
  return roles.length > 0;
}

/** Whether someone may create, change and end groups, and set their coaches and times. */
export function canManageGroups(roles: readonly FacilityRoleKind[]): boolean {
  return may(roles, "manageGroups");
}

/** Whether someone may set the level of a group with these coaches. */
export function canSetGroupLevel(actor: FacilityActor, groupCoachIds: readonly string[]): boolean {
  return mayActAsCoach(actor, groupCoachIds);
}
