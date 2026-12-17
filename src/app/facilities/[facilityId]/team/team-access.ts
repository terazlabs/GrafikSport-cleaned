import { notFound, redirect } from "next/navigation";

import { currentSignIn } from "@/lib/auth/current-sign-in";
import {
  type FacilityAccess,
  FacilityAccessDeniedError,
  requireFacilityAccess,
} from "@/lib/auth/facility-access";
import { database } from "@/lib/db/client";
import { rolesThatMay } from "@/lib/team/permissions";

/**
 * The signed-in coordinator's access to the team screens of `facilityId`.
 * Anyone signed out goes to sign-in; anyone else without coordinator rights
 * there gets "not found", as for a facility that doesn't exist.
 */
export async function teamManagerAccess(facilityId: string): Promise<FacilityAccess> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");

  return requireFacilityAccess(database(), signedIn, facilityId, rolesThatMay("manageTeam")).catch(
    (error: unknown) => {
      if (error instanceof FacilityAccessDeniedError) notFound();
      throw error;
    },
  );
}
