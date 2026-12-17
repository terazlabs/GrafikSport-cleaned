import type { FacilityRoleKind, PrismaClient } from "@/generated/prisma/client";
import { FacilityScopeError, withFacility } from "@/lib/db/facility-scope";

/** What the signed-in person may do at the facility they opened. */
export interface FacilityAccess {
  readonly facilityId: string;
  readonly personId: string;
  /** Every role they hold there, never empty. */
  readonly roles: readonly FacilityRoleKind[];
}

/** Why access was refused. Callers show the same "not found" for each. */
export type FacilityAccessDenial =
  "signed-out" | "no-role" | "role-not-allowed" | "invalid-facility";

/** Thrown when a person may not open a facility (or a part of it). */
export class FacilityAccessDeniedError extends Error {
  override readonly name = "FacilityAccessDeniedError";
  readonly reason: FacilityAccessDenial;

  constructor(reason: FacilityAccessDenial) {
    super(`Access to the facility was refused: ${reason}.`);
    this.reason = reason;
  }
}

export async function requireFacilityAccess(
  db: Pick<PrismaClient, "$transaction">,
  signedIn: { readonly personId: string } | null,
  facilityId: string,
  allowed?: readonly FacilityRoleKind[],
): Promise<FacilityAccess> {
  if (signedIn === null) throw new FacilityAccessDeniedError("signed-out");

  let roles: FacilityRoleKind[];
  try {
    roles = await withFacility(db, facilityId, async (tx) => {
      const rows = await tx.facilityRole.findMany({
        where: { personId: signedIn.personId },
        select: { kind: true },
        orderBy: { kind: "asc" },
      });
      return rows.map((row) => row.kind);
    });
  } catch (error) {
    if (error instanceof FacilityScopeError)
      throw new FacilityAccessDeniedError("invalid-facility");
    throw error;
  }

  if (roles.length === 0) throw new FacilityAccessDeniedError("no-role");
  if (allowed !== undefined && !roles.some((role) => allowed.includes(role))) {
    throw new FacilityAccessDeniedError("role-not-allowed");
  }
  return { facilityId, personId: signedIn.personId, roles };
}

/** A command's result: done, or refused with one problem or a list of them. */
type CommandResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly problem: string }
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * Turns a refusal of the person (`notFound`, `notAllowed`: something that isn't
 * there, or isn't theirs to act on) into `FacilityAccessDeniedError`, which every
 * facility screen shows as "not found", so a screen can't tell the two apart.
 * Any other result, including a refusal the person can act on, comes back as is.
 */
export function notFoundWhenRefused<R extends CommandResult>(result: R): R {
  if (result.ok) return result;
  const problems = "problems" in result ? result.problems : [result.problem];
  if (problems.some((problem) => problem === "notFound" || problem === "notAllowed")) {
    throw new FacilityAccessDeniedError("role-not-allowed");
  }
  return result;
}
