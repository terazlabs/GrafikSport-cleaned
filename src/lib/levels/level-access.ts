import type { FacilityRoleKind, PrismaClient } from "@/generated/prisma/client";
import { type FacilityAccess, requireFacilityAccess } from "@/lib/auth/facility-access";

export const levelManagerRoles: readonly FacilityRoleKind[] = ["COORDINATOR"];

/** Whether someone with these roles at a facility may manage its levels. */
export function canManageLevels(roles: readonly FacilityRoleKind[]): boolean {
  return roles.some((role) => levelManagerRoles.includes(role));
}

/**
 * The check before the levels screen is shown or a level is changed. Throws
 * `FacilityAccessDeniedError` for anyone who isn't a coordinator at the
 * facility; callers show "not found", as for any facility page.
 */
export function requireLevelManager(
  db: Pick<PrismaClient, "$transaction">,
  signedIn: { readonly personId: string } | null,
  facilityId: string,
): Promise<FacilityAccess> {
  return requireFacilityAccess(db, signedIn, facilityId, levelManagerRoles);
}
