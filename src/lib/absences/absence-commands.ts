import type { PrismaClient } from "@/generated/prisma/client";
import { notFoundWhenRefused, requireFacilityAccess } from "@/lib/auth/facility-access";
import { withFacility } from "@/lib/db/facility-scope";
import { isUuid } from "@/lib/groups/groups";

import {
  type AbsenceOutcome,
  giveAbsenceNotice,
  type SessionAbsenceView,
  sessionAbsenceView,
  withdrawAbsenceNotice,
} from "./absences";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

/** The outcome of an absence step the person was allowed to try. */
export type AbsenceResult = AbsenceOutcome;

/** The session's notices and places for the signed-in person; null for a session that isn't there. */
export async function sessionAbsenceScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  now: Date,
): Promise<SessionAbsenceView | null> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return withFacility(db, access.facilityId, (tx) =>
    sessionAbsenceView(tx, { sessionId, actor: access, now }),
  );
}

/**
 * Gives an absence notice for `personId` in the session: the person themselves,
 * a coach of the session's group (for its members), or a coordinator (for anyone).
 */
export async function giveAbsenceNoticeAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  personId: string,
  now: Date,
): Promise<AbsenceResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  if (!isUuid(personId)) return { ok: false, problem: "notOnList" };
  const result = await withFacility(db, access.facilityId, (tx) =>
    giveAbsenceNotice(tx, { sessionId, personId, actor: access, now }),
  );
  return notFoundWhenRefused(result);
}

/**
 * Withdraws an absence notice: by the person who gave it, a coach of its
 * group, or a coordinator, and only while its freed place is still free.
 */
export async function withdrawAbsenceNoticeAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  noticeId: string,
  now: Date,
): Promise<AbsenceResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  const result = await withFacility(db, access.facilityId, (tx) =>
    withdrawAbsenceNotice(tx, { noticeId, actor: access, now }),
  );
  return notFoundWhenRefused(result);
}
