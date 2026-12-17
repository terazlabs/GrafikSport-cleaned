import type { PrismaClient } from "@/generated/prisma/client";
import { notFoundWhenRefused, requireFacilityAccess } from "@/lib/auth/facility-access";
import { withFacility } from "@/lib/db/facility-scope";
import { isUuid } from "@/lib/groups/groups";

import { bookMakeUp, cancelMakeUp, grantLateCredit, type MakeUpResult } from "./make-up-bookings";
import { type MemberMakeUps, memberMakeUps } from "./make-up-credits";
import { isMonth } from "./make-up-rules";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

/** Books a make-up: the credit into the session, as a place or a request to join it. */
export async function bookMakeUpAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  creditId: string,
  sessionId: string,
  now: Date,
): Promise<MakeUpResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return notFoundWhenRefused(
    await withFacility(db, access.facilityId, (tx) =>
      bookMakeUp(tx, { creditId, sessionId, actor: access, now }),
    ),
  );
}

/** Cancels a make-up place or a waiting request for one, as the deadline rule says. */
export async function cancelMakeUpAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  creditId: string,
  now: Date,
): Promise<MakeUpResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return notFoundWhenRefused(
    await withFacility(db, access.facilityId, (tx) =>
      cancelMakeUp(tx, { creditId, actor: access, now }),
    ),
  );
}

/** Grants a credit for a late notice: the group's coach or a coordinator only. */
export async function grantLateCreditAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  noticeId: string,
  now: Date,
): Promise<MakeUpResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId, ["COACH", "COORDINATOR"]);
  return notFoundWhenRefused(
    await withFacility(db, access.facilityId, (tx) =>
      grantLateCredit(tx, { noticeId, actor: access, now }),
    ),
  );
}

/**
 * A person's absences and unused credits for a month, for the person, their
 * coaches and the coordinators. Null when the person may not see them, or the
 * person or the month isn't valid; the screens show that as "not found".
 */
export async function memberMakeUpsAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  personId: string,
  month: string,
  now: Date,
): Promise<MemberMakeUps | null> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  if (!isUuid(personId) || !isMonth(month)) return null;
  return withFacility(db, access.facilityId, (tx) =>
    memberMakeUps(tx, { personId, actor: access, month, now }),
  );
}
