import { notFound, redirect } from "next/navigation";

import type { PrismaClient } from "@/generated/prisma/client";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { requireLevelManager } from "@/lib/levels/level-access";

/**
 * The facility whose levels a page or action works on, once the signed-in
 * person is known to be its coordinator. Someone signed out goes to sign in;
 * anyone else gets the same "not found" as for a facility that doesn't
 * exist. The id comes from the URL or the browser, so it's trusted only
 * after this check.
 */
export async function coordinatorFacility(db: PrismaClient, facilityId: string): Promise<string> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  try {
    return (await requireLevelManager(db, signedIn, facilityId)).facilityId;
  } catch (error) {
    if (error instanceof FacilityAccessDeniedError) notFound();
    throw error;
  }
}
