import type { PrismaClient } from "@/generated/prisma/client";
import { notFoundWhenRefused, requireFacilityAccess } from "@/lib/auth/facility-access";
import { withFacility } from "@/lib/db/facility-scope";
import type { RequestDecision, RequestResult } from "@/lib/requests/requests";
import { decideSessionRequest } from "@/lib/requests/session-requests";

import {
  cancelDropIn,
  type SessionPlacesView,
  sessionPlacesView,
  signUpForSession,
} from "./session-places";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

/** The session's places as the signed-in person may see them; null for a session that isn't there. */
export async function sessionPlacesScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  now: Date,
): Promise<SessionPlacesView | null> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return withFacility(db, access.facilityId, (tx) =>
    sessionPlacesView(tx, { sessionId, actor: access, now }),
  );
}

/** Signs the signed-in person up for one session: a drop-in place, or a request when it is full. */
export async function signUpForSessionAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  now: Date,
): Promise<RequestResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return notFoundWhenRefused(
    await withFacility(db, access.facilityId, (tx) =>
      signUpForSession(tx, { sessionId, personId: access.personId, now }),
    ),
  );
}

/** Cancels the signed-in person's own drop-in place, before the session starts. */
export async function cancelDropInAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  now: Date,
): Promise<RequestResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return notFoundWhenRefused(
    await withFacility(db, access.facilityId, (tx) =>
      cancelDropIn(tx, { sessionId, personId: access.personId, now }),
    ),
  );
}

/**
 * Accepts or declines a waiting request for a session. The group's coaches and
 * coordinators only: a coach of another group, or anyone else, is "not found".
 */
export async function decideSessionRequestAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  requestId: string,
  decision: RequestDecision,
  now: Date,
): Promise<RequestResult> {
  const access = await requireFacilityAccess(db, signedIn, facilityId, ["COACH", "COORDINATOR"]);
  return notFoundWhenRefused(
    await withFacility(db, access.facilityId, (tx) =>
      decideSessionRequest(tx, { actor: access, sessionId, requestId, decision, now }),
    ),
  );
}
