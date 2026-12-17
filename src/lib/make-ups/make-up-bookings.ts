import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { groupCoachIds, isUuid } from "@/lib/groups/groups";
import { endWaitingRequests } from "@/lib/requests/request-ending";
import { type FacilityActor, mayActAsCoach } from "@/lib/team/permissions";
import {
  fillFreedPlaces,
  lockSessionPlaces,
  membersOf,
  placeCount,
} from "@/lib/sessions/session-places";

import {
  cancelOutcome,
  decideLateGrant,
  decideMakeUpBooking,
  type MakeUpProblem,
  withinValidity,
} from "./make-up-rules";
import {
  isCreditId,
  issueCredit,
  lockCredit,
  markBooked,
  returnCredits,
  markUsed,
} from "./make-up-credits";

/** What a make-up step did, or the problem that refused it. */
export type MakeUpResult =
  | {
      readonly ok: true;
      readonly outcome: "booked" | "asked" | "alreadyBooked" | "alreadyWaiting" | "withdrawn";
    }
  | { readonly ok: true; readonly outcome: "cancelled"; readonly credit: "returned" | "used" }
  | { readonly ok: true; readonly outcome: "granted" }
  | { readonly ok: false; readonly problem: MakeUpProblem };

function refused(problem: MakeUpProblem): MakeUpResult {
  return { ok: false, problem };
}

export async function bookMakeUp(
  tx: FacilityTransaction,
  input: {
    readonly creditId: string;
    readonly sessionId: string;
    readonly actor: FacilityActor;
    readonly now: Date;
  },
): Promise<MakeUpResult> {
  const facts = await lockSessionPlaces(tx, input.sessionId);
  if (facts === null) return refused("notFound");
  const credit = await lockCredit(tx, input.creditId);
  if (credit === null) return refused("notFound");

  const mayBook =
    credit.personId === input.actor.personId ||
    mayActAsCoach(input.actor, await groupCoachIds(tx, facts.groupId));
  const members = await membersOf(tx, facts);
  const booked = await tx.sessionEnrolment.findFirst({
    where: { sessionId: facts.id, personId: credit.personId, cancelledAt: null },
    select: { id: true },
  });
  const waiting = await tx.joinRequest.findFirst({
    where: { sessionId: facts.id, personId: credit.personId, status: "WAITING" },
    select: { id: true },
  });
  const { open } = await placeCount(tx, facts);

  const decision = decideMakeUpBooking({
    mayBook,
    creditStatus: credit.status,
    bookedHere: credit.bookedSessionId === facts.id,
    expired: !withinValidity(facts.localDate, credit.expiresOn),
    sessionCancelled: facts.cancelled,
    sessionStarted: facts.startsAt.getTime() <= input.now.getTime(),
    groupEnded: facts.groupEnded,
    onList: members.some((member) => member.personId === credit.personId),
    alreadyBooked: booked !== null,
    alreadyWaiting: waiting !== null,
    openPlaces: open,
  });

  if (decision.kind === "refused") return refused(decision.problem);
  if (decision.kind === "already") {
    return { ok: true, outcome: decision.as === "place" ? "alreadyBooked" : "alreadyWaiting" };
  }
  if (decision.kind === "place") {
    await tx.sessionEnrolment.create({
      data: {
        sessionId: facts.id,
        personId: credit.personId,
        kind: "MAKE_UP",
        makeUpCreditId: credit.id,
        createdAt: input.now,
        updatedAt: input.now,
      },
    });
    await markBooked(tx, { creditId: credit.id, sessionId: facts.id, now: input.now });
    return { ok: true, outcome: "booked" };
  }
  await tx.joinRequest.create({
    data: {
      groupId: facts.groupId,
      sessionId: facts.id,
      personId: credit.personId,
      status: "WAITING",
      makeUpCreditId: credit.id,
      createdAt: input.now,
      updatedAt: input.now,
    },
  });
  await markBooked(tx, { creditId: credit.id, sessionId: facts.id, now: input.now });
  return { ok: true, outcome: "asked" };
}

export async function cancelMakeUp(
  tx: FacilityTransaction,
  input: { readonly creditId: string; readonly actor: FacilityActor; readonly now: Date },
): Promise<MakeUpResult> {
  if (!isCreditId(input.creditId)) return refused("notFound");
  const found = await tx.makeUpCredit.findUnique({
    where: { id: input.creditId },
    select: { personId: true, bookedSessionId: true },
  });
  if (found === null) return refused("notFound");
  if (found.bookedSessionId === null) {
    return refused(found.personId === input.actor.personId ? "notBooked" : "notAllowed");
  }

  const facts = await lockSessionPlaces(tx, found.bookedSessionId);
  if (facts === null) return refused("notFound");
  // Read again under the credit's lock: it may have been returned and booked elsewhere.
  const credit = await lockCredit(tx, input.creditId);
  if (credit === null) return refused("notFound");
  const mayCancel =
    credit.personId === input.actor.personId ||
    mayActAsCoach(input.actor, await groupCoachIds(tx, facts.groupId));
  if (!mayCancel) return refused("notAllowed");
  if (credit.status !== "BOOKED" || credit.bookedSessionId !== facts.id) {
    return refused("notBooked");
  }

  const place = await tx.sessionEnrolment.findFirst({
    where: { makeUpCreditId: credit.id, cancelledAt: null },
    select: { id: true },
  });
  if (place !== null) {
    const facility = await tx.facility.findFirstOrThrow({ select: { absenceNoticeHours: true } });
    const outcome = cancelOutcome({
      now: input.now,
      startsAt: facts.startsAt,
      noticeHours: facility.absenceNoticeHours,
    });
    await tx.sessionEnrolment.update({
      where: { id: place.id },
      data: { cancelledAt: input.now, updatedAt: input.now },
    });
    if (outcome === "returned") await returnCredits(tx, [credit.id]);
    else await markUsed(tx, [credit.id], input.now);
    await fillFreedPlaces(tx, { sessionId: facts.id, now: input.now });
    return { ok: true, outcome: "cancelled", credit: outcome };
  }

  // The waiting request that holds the credit: it ends as withdrawn, and the
  // credit comes back with it (endWaitingRequests).
  const withdrawn = await endWaitingRequests(tx, {
    where: { makeUpCreditId: credit.id },
    status: "WITHDRAWN",
    decider: { personId: input.actor.personId },
    now: input.now,
  });
  if (withdrawn > 0) return { ok: true, outcome: "withdrawn" };
  return refused("notBooked");
}

export async function grantLateCredit(
  tx: FacilityTransaction,
  input: { readonly noticeId: string; readonly actor: FacilityActor; readonly now: Date },
): Promise<MakeUpResult> {
  if (!isUuid(input.noticeId)) return refused("notFound");
  const located = await tx.absenceNotice.findUnique({
    where: { id: input.noticeId },
    select: { sessionId: true },
  });
  if (located === null) return refused("notFound");
  const facts = await lockSessionPlaces(tx, located.sessionId);
  if (facts === null) return refused("notFound");

  // Read again under the session's lock: a withdrawal may have finished first.
  const notice = await tx.absenceNotice.findUniqueOrThrow({
    where: { id: input.noticeId },
    select: { personId: true, inTime: true, status: true },
  });
  const existing = await tx.makeUpCredit.findFirst({
    where: { absenceNoticeId: input.noticeId },
    select: { id: true },
  });
  const decision = decideLateGrant({
    manages: mayActAsCoach(input.actor, await groupCoachIds(tx, facts.groupId)),
    noticeActive: notice.status === "ACTIVE",
    inTime: notice.inTime,
    alreadyGranted: existing !== null,
    sessionCancelled: facts.cancelled,
  });
  if (decision.kind === "refused") return refused(decision.problem);

  const facility = await tx.facility.findFirstOrThrow({ select: { makeUpValidityDays: true } });
  await issueCredit(tx, {
    personId: notice.personId,
    source: "LATE_NOTICE_GRANTED",
    absenceNoticeId: input.noticeId,
    missedSessionId: facts.id,
    missedOn: facts.localDate,
    validityDays: facility.makeUpValidityDays,
    now: input.now,
  });
  return { ok: true, outcome: "granted" };
}
