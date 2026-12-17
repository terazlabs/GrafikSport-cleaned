import type { FacilityRoleKind } from "@/generated/prisma/enums";

/** Things a person may or may not do at a facility as a whole. */
export type FacilityPermission =
  | "manageFacility"
  /** Staff, coaches and coordinators: this task. */
  | "manageTeam"
  | "manageLevels"
  | "manageGroups";

/** The roles that hold each permission. */
const rolesWith: Readonly<Record<FacilityPermission, readonly FacilityRoleKind[]>> = {
  manageFacility: ["COORDINATOR"],
  manageTeam: ["COORDINATOR"],
  manageLevels: ["COORDINATOR"],
  manageGroups: ["COORDINATOR"],
};

/** Whether someone with these roles at a facility has `permission` there. */
export function may(roles: readonly FacilityRoleKind[], permission: FacilityPermission): boolean {
  return roles.some((role) => rolesWith[permission].includes(role));
}

/**
 * The roles that hold `permission`, for `requireFacilityAccess(…, allowed)`,
 * which then refuses everyone else before anything is read.
 */
export function rolesThatMay(permission: FacilityPermission): readonly FacilityRoleKind[] {
  return rolesWith[permission];
}

/** A person and their roles at the selected facility (a `FacilityAccess` fits). */
export interface FacilityActor {
  readonly personId: string;
  readonly roles: readonly FacilityRoleKind[];
}

/**
 * Whether the person may act as coach of a group whose coaches are
 * `groupCoachIds` (person ids): accept requests to join and add members, set
 * the group's level, and the other coach rights in the domain model. True for
 * one of the group's coaches who still holds the Coach role, and for every
 * coordinator.
 */
export function mayActAsCoach(actor: FacilityActor, groupCoachIds: readonly string[]): boolean {
  if (actor.roles.includes("COORDINATOR")) return true;
  return actor.roles.includes("COACH") && groupCoachIds.includes(actor.personId);
}
