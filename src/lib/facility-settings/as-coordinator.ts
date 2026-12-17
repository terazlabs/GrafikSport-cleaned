import type { PrismaClient } from "@/generated/prisma/client";
import { requireFacilityAccess } from "@/lib/auth/facility-access";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";

export async function asCoordinator<T>(
  db: Pick<PrismaClient, "$transaction">,
  signedIn: { readonly personId: string } | null,
  facilityId: string,
  work: (tx: FacilityTransaction) => Promise<T>,
): Promise<T> {
  const access = await requireFacilityAccess(db, signedIn, facilityId, ["COORDINATOR"]);
  return withFacility(db, access.facilityId, work);
}
