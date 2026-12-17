import type { PrismaClient } from "@/generated/prisma/client";
import {
  type FacilityAccess,
  FacilityAccessDeniedError,
  notFoundWhenRefused,
  requireFacilityAccess,
} from "@/lib/auth/facility-access";
import {
  type FacilityTransaction,
  FacilityScopeError,
  withFacility,
} from "@/lib/db/facility-scope";
import { groupCoachIds, lockGroup } from "@/lib/groups/groups";
import { notifyAddedToGroup } from "@/lib/notifications/notification-changes";
import { mayActAsCoach } from "@/lib/team/permissions";
import { inviteMember } from "@/lib/team/team";
import { normalizeEmail } from "@/lib/team/team-roles";

import { checkJoinable } from "./request-rules";
import {
  addMember,
  askToJoin,
  decideRequest,
  type GroupRequestsScreen,
  groupRequests,
  type InboxGroup,
  inboxGroups,
  type JoinableGroup,
  joinableGroups,
  leaveGroup,
  type MyMembership,
  type MyRequest,
  myRequests,
  removeMember,
  type RequestDecision,
  type RequestResult,
  withdrawRequest,
} from "./requests";

type Database = Pick<PrismaClient, "$transaction" | "person">;
type SignedIn = { readonly personId: string } | null;

function personIdOf(signedIn: SignedIn): string {
  if (signedIn === null) throw new FacilityAccessDeniedError("signed-out");
  return signedIn.personId;
}

/**
 * Runs `work` in the facility's scope. An id that isn't a facility is refused
 * like any other facility the person can't open.
 */
async function inFacility<T>(
  db: Database,
  facilityId: string,
  work: (tx: FacilityTransaction) => Promise<T>,
): Promise<T> {
  try {
    return await withFacility(db, facilityId, work);
  } catch (error) {
    if (error instanceof FacilityScopeError) {
      throw new FacilityAccessDeniedError("invalid-facility");
    }
    throw error;
  }
}

/** The facility's running groups for the join page; refused for a facility that isn't there. */
export async function joinPage(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  now: Date,
): Promise<JoinableGroup[]> {
  const personId = personIdOf(signedIn);
  return inFacility(db, facilityId, (tx) => joinableGroups(tx, personId, now));
}

/** Asks to join a group. Asking again while a request waits changes nothing. */
export async function askToJoinAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  now: Date,
): Promise<RequestResult> {
  const personId = personIdOf(signedIn);
  return notFoundWhenRefused(
    await inFacility(db, facilityId, (tx) => askToJoin(tx, { groupId, personId, now })),
  );
}

/** The person's own requests and current memberships. */
export async function myRequestsScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  now: Date,
): Promise<{ requests: MyRequest[]; memberships: MyMembership[] }> {
  const personId = personIdOf(signedIn);
  return inFacility(db, facilityId, (tx) => myRequests(tx, personId, now));
}

/** Withdraws the person's own waiting request. */
export async function withdrawRequestAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  requestId: string,
  now: Date,
): Promise<RequestResult> {
  const personId = personIdOf(signedIn);
  return notFoundWhenRefused(
    await inFacility(db, facilityId, (tx) => withdrawRequest(tx, { requestId, personId, now })),
  );
}

/** The person leaves a group they are in, from the next class. */
export async function leaveGroupAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  now: Date,
): Promise<RequestResult> {
  const personId = personIdOf(signedIn);
  return notFoundWhenRefused(
    await inFacility(db, facilityId, (tx) => leaveGroup(tx, { groupId, personId, now })),
  );
}

/**
 * A group's waiting requests and members, for its coaches and coordinators.
 * Null for anyone else and for a group that isn't there: the section is
 * simply not shown.
 */
export async function groupRequestsScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  now: Date,
): Promise<GroupRequestsScreen | null> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return inFacility(db, facilityId, (tx) => groupRequests(tx, { actor: access, groupId, now }));
}

/**
 * The inbox (Zgłoszenia): the requests waiting for a decision, by group, for
 * the groups this person may decide for (inbox-rules.ts). Coaches and
 * coordinators only; anyone else is "not found", as on the group page. A coach
 * of no running group gets an empty list.
 */
export async function inboxScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  now: Date,
): Promise<InboxGroup[]> {
  const access = await requireCoachAccess(db, signedIn, facilityId);
  return inFacility(db, facilityId, (tx) => inboxGroups(tx, { actor: access, now }));
}

/**
 * Accepts or declines a waiting request. Coaches of the group and coordinators
 * only; anyone else, and a request or group that isn't there, is "not found".
 */
export async function decideRequestAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  requestId: string,
  decision: RequestDecision,
  now: Date,
): Promise<RequestResult> {
  const access = await requireCoachAccess(db, signedIn, facilityId);
  return notFoundWhenRefused(
    await inFacility(db, facilityId, (tx) =>
      decideRequest(tx, { actor: access, groupId, requestId, decision, now }),
    ),
  );
}

export async function addMemberAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  email: unknown,
  beyondCapacity: boolean,
  now: Date,
): Promise<RequestResult> {
  const access = await requireCoachAccess(db, signedIn, facilityId);
  // Refuse a coach of another group before anything else, so the e-mail is
  // not looked up for them.
  await assertMayActForGroup(db, access, facilityId, groupId);

  const normalized = normalizeEmail(email);
  if (normalized === null) return { ok: false, problems: ["emailInvalid"] };
  // People are global, so the e-mail lookup runs without a facility selected.
  const person = await db.person.findFirst({
    where: { email: { equals: normalized, mode: "insensitive" } },
    select: { id: true },
  });
  if (person === null) {
    return notFoundWhenRefused(
      await inFacility(db, facilityId, async (tx): Promise<RequestResult> => {
        const group = await tx.group.findUnique({
          where: { id: groupId },
          select: { endedAt: true, enrollmentMode: true },
        });
        if (group === null) return { ok: false, problems: ["notFound"] };
        const problems = checkJoinable({
          ended: group.endedAt !== null,
          enrollmentMode: group.enrollmentMode,
        });
        if (problems.length > 0) return { ok: false, problems };
        const invitation = await inviteMember(tx, {
          facilityId,
          email: normalized,
          invitedById: access.personId,
          now,
        });
        return { ok: true, outcome: "invited", invitation };
      }),
    );
  }

  return notFoundWhenRefused(
    await inFacility(db, facilityId, async (tx): Promise<RequestResult> => {
      const locked = await lockGroup(tx, groupId);
      if (locked === null) return { ok: false, problems: ["notFound"] };
      if (!mayActAsCoach(access, await groupCoachIds(tx, groupId))) {
        throw new FacilityAccessDeniedError("role-not-allowed");
      }
      const result = await addMember(tx, { groupId, personId: person.id, beyondCapacity, now });
      if (result.ok && result.outcome === "added") {
        await notifyAddedToGroup(tx, { groupId, personId: person.id, now });
      }
      return result;
    }),
  );
}

/** Removes a current member from the group, from the next class. Coaches of the group and coordinators. */
export async function removeMemberAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  groupId: string,
  membershipId: string,
  now: Date,
): Promise<RequestResult> {
  const access = await requireCoachAccess(db, signedIn, facilityId);
  return notFoundWhenRefused(
    await inFacility(db, facilityId, (tx) =>
      removeMember(tx, { actor: access, groupId, membershipId, now }),
    ),
  );
}

/** Someone who holds the Coach or Coordinator role at the facility. */
async function requireCoachAccess(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
): Promise<FacilityAccess> {
  return requireFacilityAccess(db, signedIn, facilityId, ["COACH", "COORDINATOR"]);
}

/** Refuses unless the person acts as coach of the group (checked before any lookup). */
async function assertMayActForGroup(
  db: Database,
  access: FacilityAccess,
  facilityId: string,
  groupId: string,
): Promise<void> {
  const allowed = await inFacility(db, facilityId, async (tx) =>
    mayActAsCoach(access, await groupCoachIds(tx, groupId)),
  );
  if (!allowed) throw new FacilityAccessDeniedError("role-not-allowed");
}
