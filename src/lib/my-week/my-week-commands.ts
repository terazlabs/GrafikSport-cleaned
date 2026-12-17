import type { PrismaClient } from "@/generated/prisma/client";
import { requireFacilityAccess } from "@/lib/auth/facility-access";
import { withFacility } from "@/lib/db/facility-scope";

import { myWeek, type MyWeekView } from "./my-week";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

export async function myWeekScreenAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  now: Date,
): Promise<MyWeekView> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return withFacility(db, access.facilityId, (tx) => myWeek(tx, access, now));
}
