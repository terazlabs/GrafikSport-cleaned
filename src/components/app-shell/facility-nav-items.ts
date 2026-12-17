import type { FacilityRoleKind } from "@/generated/prisma/enums";

export type FacilityNavKey = "schedule" | "requests" | "groups" | "more";

export interface FacilityNavItem {
  readonly key: FacilityNavKey;
  /** The page's path below the facility, for example "schedule". */
  readonly segment: string;
}

/** The roles that decide requests and see the whole facility's groups. */
const staffRoles: readonly FacilityRoleKind[] = ["STAFF", "COORDINATOR", "COACH"];

/** Whether these roles include one that works at the facility, not only as a member or parent. */
export function isStaffRole(roles: readonly FacilityRoleKind[]): boolean {
  return roles.some((role) => staffRoles.includes(role));
}

/** The navigation items for someone with these roles at the facility, in order. */
export function facilityNavItems(roles: readonly FacilityRoleKind[]): FacilityNavItem[] {
  if (roles.length === 0) return [];
  const staff = isStaffRole(roles);
  return [
    { key: "schedule", segment: "schedule" },
    staff ? { key: "requests", segment: "inbox" } : { key: "requests", segment: "requests" },
    staff ? { key: "groups", segment: "groups" } : { key: "groups", segment: "join" },
    { key: "more", segment: "more" },
  ];
}
