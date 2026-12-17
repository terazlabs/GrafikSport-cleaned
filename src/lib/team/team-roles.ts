import type { FacilityRoleKind } from "@/generated/prisma/enums";

/** The roles that make someone part of a facility's team, in display order. */
export const teamRoles = [
  "STAFF",
  "COACH",
  "COORDINATOR",
] as const satisfies readonly FacilityRoleKind[];

export type TeamRole = (typeof teamRoles)[number];

/** How long an invitation can be accepted, counted from when it was (last) sent. */
export const invitationValidDays = 14;

const dayMs = 24 * 60 * 60 * 1000;

/** Why a change to the team was refused. */
export type TeamRefusal =
  /** Not an e-mail address. */
  | "invalid-email"
  /** Adding someone needs at least one role. */
  | "no-roles"
  | "coordinator-needs-staff-or-coach"
  /** A facility always keeps at least one coordinator. */
  | "last-coordinator"
  | "coaches-groups"
  | "classes-need-coach";

export function isTeamRole(role: unknown): role is TeamRole {
  return typeof role === "string" && (teamRoles as readonly string[]).includes(role);
}

/**
 * The team roles among `values` (for example, a form's ticked boxes), each
 * once, in display order. Anything else is ignored, so a crafted form can't
 * give Member or Parent roles through the team screen.
 */
export function teamRolesFrom(values: Iterable<unknown>): TeamRole[] {
  const given = new Set<unknown>(values);
  return teamRoles.filter((role) => given.has(role));
}

/**
 * Whether these roles can be held together. An empty list is allowed here: it
 * means "not on the team".
 */
export function checkTeamRoles(roles: readonly TeamRole[]): TeamRefusal | null {
  const withRights = roles.includes("COORDINATOR");
  const staffOrCoach = roles.includes("STAFF") || roles.includes("COACH");
  return withRights && !staffOrCoach ? "coordinator-needs-staff-or-coach" : null;
}

/**
 * Whether a coordinator can add someone to the team with the `given` roles,
 * on top of the team roles they may already hold there.
 */
export function checkAddedTeamRoles(
  given: readonly TeamRole[],
  alreadyHeld: readonly TeamRole[] = [],
): TeamRefusal | null {
  if (given.length === 0) return "no-roles";
  return checkTeamRoles(teamRolesFrom([...alreadyHeld, ...given]));
}

/**
 * Whether a person's team roles can change from `current` to `next` (empty:
 * removed from the team), given how many coordinators the facility has now,
 * them included. The last coordinator can't lose coordinator rights, so a
 * facility is never left without anyone to manage it.
 */
export function checkTeamRoleChange(change: {
  readonly current: readonly TeamRole[];
  readonly next: readonly TeamRole[];
  readonly coordinators: number;
}): TeamRefusal | null {
  const losesRights =
    change.current.includes("COORDINATOR") && !change.next.includes("COORDINATOR");
  if (losesRights && change.coordinators <= 1) return "last-coordinator";
  return checkTeamRoles(change.next);
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * An e-mail address as the app stores it (trimmed, lower case), or null if
 * it isn't one. Only the shape is checked: the address is proved when its
 * owner confirms it at sign-up.
 */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && emailPattern.test(email) ? email : null;
}

/** When an invitation sent at `sentAt` stops being accepted. */
export function invitationExpiry(sentAt: Date): Date {
  return new Date(sentAt.getTime() + invitationValidDays * dayMs);
}
