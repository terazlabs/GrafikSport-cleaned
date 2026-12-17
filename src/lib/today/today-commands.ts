import type { PrismaClient } from "@/generated/prisma/client";
import { FacilityAccessDeniedError, requireFacilityAccess } from "@/lib/auth/facility-access";
import { withFacility } from "@/lib/db/facility-scope";

import { todayList, todayPerson, type TodayPerson, todaySession, type TodaySession } from "./today";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

/** The classes today for the signed-in coach or coordinator. */
export async function todayScreenAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  now: Date,
) {
  const access = await requireFacilityAccess(db, signedIn, facilityId, ["COACH", "COORDINATOR"]);
  return withFacility(db, access.facilityId, (tx) => todayList(tx, access, now));
}

/** One class today; "not found" when the person may not open it. */
export async function todaySessionScreenAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
): Promise<TodaySession> {
  const access = await requireFacilityAccess(db, signedIn, facilityId, ["COACH", "COORDINATOR"]);
  const session = await withFacility(db, access.facilityId, (tx) =>
    todaySession(tx, access, sessionId),
  );
  if (session === null) throw new FacilityAccessDeniedError("role-not-allowed");
  return session;
}

/** A person on a class, for the coach's details page; "not found" when not visible. */
export async function todayPersonScreenAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  personId: string,
  now: Date,
): Promise<TodayPerson> {
  const access = await requireFacilityAccess(db, signedIn, facilityId, ["COACH", "COORDINATOR"]);
  const person = await withFacility(db, access.facilityId, (tx) =>
    todayPerson(tx, access, { sessionId, personId, now }),
  );
  if (person === null) throw new FacilityAccessDeniedError("role-not-allowed");
  return person;
}
