import { randomUUID } from "node:crypto";

import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { groupCoachIds, isUuid } from "@/lib/groups/groups";
import { toLocalDate } from "@/lib/groups/local-date";
import { creditOfNotice, issueCredit, withdrawCredit } from "@/lib/make-ups/make-up-credits";
import { isSpent } from "@/lib/make-ups/make-up-rules";
import { lockSessionPlaces, membersOf, placeCount } from "@/lib/sessions/session-places";
import type { SessionPerson } from "@/lib/sessions/sessions";
import { type FacilityActor, mayActAsCoach } from "@/lib/team/permissions";

import {
  type AbsenceProblem,
  decideGive,
  decideWithdraw,
  freePlaces,
  type NoticeActor,
} from "./absence-rules";
import { noticeTiming } from "./notice-timing";
import { onPlaceFreed } from "./place-freed";

/** What a successful step did. */
export type AbsenceOutcome =
  | { readonly ok: true; readonly outcome: "given"; readonly inTime: boolean }
  | { readonly ok: true; readonly outcome: "alreadyNoticed" }
  | { readonly ok: true; readonly outcome: "withdrawn" }
  | { readonly ok: false; readonly problem: AbsenceProblem };

/** One active notice on a session, with who it is for. */
export interface AbsenceNoticeLine {
  readonly id: string;
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly inTime: boolean;
  /** Given by the person looking at the screen. */
  readonly own: boolean;
  /** The person looking at the screen may withdraw it now. */
  readonly withdrawable: boolean;
}

/** A session's absence notices, as the person looking at it may see them. */
export interface SessionAbsenceView {
  readonly sessionId: string;
  readonly capacity: number;
  /** People on the session's list: those who take a place, before notices. */
  readonly enrolments: number;
  /** Places freed by active in-time notices. */
  readonly freedPlaces: number;
  /** Places still free for someone new. */
  readonly freePlaces: number;
  /** The person manages the session's notices (a coach of its group or a coordinator). */
  readonly manages: boolean;
  /** Visible notices: everyone's for managers, the person's own for everyone else. */
  readonly notices: readonly AbsenceNoticeLine[];
  /** For managers: list members who have no active notice yet. */
  readonly giveChoices: readonly SessionPerson[];
  /** Whether a list member may give a notice for themselves now. */
  readonly canGiveForSelf: boolean;
}

interface SessionFacts {
  readonly id: string;
  readonly groupId: string;
  readonly localDate: Date;
  readonly startsAt: Date;
  readonly capacity: number;
  readonly cancelled: boolean;
}

function refused(problem: AbsenceProblem): AbsenceOutcome {
  return { ok: false, problem };
}

async function factsOf(tx: FacilityTransaction, sessionId: string): Promise<SessionFacts | null> {
  if (!isUuid(sessionId)) return null;
  return tx.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      groupId: true,
      localDate: true,
      startsAt: true,
      capacity: true,
      cancelled: true,
    },
  });
}

/** The person as this session's notices see them: whether they manage its group. */
async function noticeActorFor(
  tx: FacilityTransaction,
  actor: FacilityActor,
  groupId: string,
): Promise<NoticeActor> {
  const coachIds = await groupCoachIds(tx, groupId);
  return { personId: actor.personId, manages: mayActAsCoach(actor, coachIds) };
}

/**
 * Gives an absence notice for `personId` in a session, as the person `actor`.
 * In time (at least the facility's notice period before the start) frees the
 * person's place: `onPlaceFreed` is then called in this same transaction. A
 * late notice is recorded and frees nothing. Giving one again changes nothing.
 */
export async function giveAbsenceNotice(
  tx: FacilityTransaction,
  input: {
    readonly sessionId: string;
    readonly personId: string;
    readonly actor: FacilityActor;
    readonly now: Date;
  },
): Promise<AbsenceOutcome> {
  const session = await lockSessionPlaces(tx, input.sessionId);
  if (session === null) return refused("notFound");

  const actor = await noticeActorFor(tx, input.actor, session.groupId);
  // Only members give notices: a drop-in gives up their place by cancelling it.
  const members = await membersOf(tx, session);
  const decision = decideGive({
    actor,
    targetPersonId: input.personId,
    targetOnList: members.some((person) => person.personId === input.personId),
    sessionStarted: session.startsAt.getTime() <= input.now.getTime(),
    sessionCancelled: session.cancelled,
  });
  if (decision.kind === "notAllowed") return refused("notAllowed");
  if (decision.kind === "refused") return refused(decision.problem);

  const facility = await tx.facility.findFirstOrThrow({
    select: { absenceNoticeHours: true, makeUpValidityDays: true },
  });
  const inTime =
    noticeTiming({
      givenAt: input.now,
      startsAt: session.startsAt,
      noticeHours: facility.absenceNoticeHours,
    }) === "inTime";

  const noticeId = randomUUID();
  const inserted = await tx.$executeRaw`
    insert into absence_notice (id, facility_id, session_id, person_id, given_by_id, given_at,
                                in_time, status, updated_at)
    values (${noticeId}::uuid, current_facility_id(), ${input.sessionId}::uuid,
            ${input.personId}::uuid, ${input.actor.personId}::uuid, ${input.now}, ${inTime},
            'ACTIVE', ${input.now})
    on conflict (facility_id, session_id, person_id) where status = 'ACTIVE' do nothing`;
  if (inserted === 0) return { ok: true, outcome: "alreadyNoticed" };

  if (inTime) {
    await issueCredit(tx, {
      personId: input.personId,
      source: "IN_TIME_NOTICE",
      absenceNoticeId: noticeId,
      missedSessionId: session.id,
      missedOn: session.localDate,
      validityDays: facility.makeUpValidityDays,
      now: input.now,
    });
    await onPlaceFreed(tx, { id: session.id }, input.now);
  }
  return { ok: true, outcome: "given", inTime };
}

/**
 * Withdraws an active notice, if the person may and its freed place is still
 * free (absence-rules.ts → decideWithdraw). Nothing changes when refused.
 */
export async function withdrawAbsenceNotice(
  tx: FacilityTransaction,
  input: { readonly noticeId: string; readonly actor: FacilityActor; readonly now: Date },
): Promise<AbsenceOutcome> {
  if (!isUuid(input.noticeId)) return refused("notFound");
  const found = await tx.absenceNotice.findUnique({
    where: { id: input.noticeId },
    select: { sessionId: true },
  });
  if (found === null) return refused("notFound");

  const session = await lockSessionPlaces(tx, found.sessionId);
  if (session === null) return refused("notFound");
  // Read again under the lock: another withdrawal may have finished first.
  const notice = await tx.absenceNotice.findUnique({
    where: { id: input.noticeId },
    select: { givenById: true, inTime: true, status: true },
  });
  if (notice === null) return refused("notFound");
  // The credit this notice gave, locked: a booked or used one stops the withdrawal.
  const credit = await creditOfNotice(tx, input.noticeId);

  const actor = await noticeActorFor(tx, input.actor, session.groupId);
  const placesNow = await placeCount(tx, session);
  const decision = decideWithdraw({
    actor,
    givenById: notice.givenById,
    active: notice.status === "ACTIVE",
    inTime: notice.inTime,
    sessionStarted: session.startsAt.getTime() <= input.now.getTime(),
    sessionCancelled: session.cancelled,
    capacity: session.capacity,
    enrolments: placesNow.places.length,
    freedPlaces: placesNow.freed,
    creditUsed: credit !== null && isSpent(credit.status),
  });
  if (decision.kind === "notAllowed") return refused("notAllowed");
  if (decision.kind === "refused") return refused(decision.problem);

  const { count } = await tx.absenceNotice.updateMany({
    where: { id: input.noticeId, status: "ACTIVE" },
    data: { status: "WITHDRAWN", withdrawnAt: input.now, withdrawnById: input.actor.personId },
  });
  if (count !== 1) return refused("alreadyWithdrawn");
  if (credit !== null) await withdrawCredit(tx, { creditId: credit.id, now: input.now });
  return { ok: true, outcome: "withdrawn" };
}

/**
 * A session's notices and places, for the session page: everyone's notices for
 * the session's managers, only the person's own for anyone else. Null for a
 * session that isn't at the facility.
 */
export async function sessionAbsenceView(
  tx: FacilityTransaction,
  input: { readonly sessionId: string; readonly actor: FacilityActor; readonly now: Date },
): Promise<SessionAbsenceView | null> {
  const session = await factsOf(tx, input.sessionId);
  if (session === null) return null;

  const actor = await noticeActorFor(tx, input.actor, session.groupId);
  // Every place counts (members, drop-ins, accepted requests); notices are for members.
  const facts = { ...session, localDate: toLocalDate(session.localDate) };
  const count = await placeCount(tx, facts);
  const members = await membersOf(tx, facts);
  const active = await tx.absenceNotice.findMany({
    where: { sessionId: input.sessionId, status: "ACTIVE" },
    orderBy: [{ givenAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      personId: true,
      givenById: true,
      inTime: true,
      person: { select: { givenName: true, familyName: true } },
    },
  });

  const enrolments = count.places.length;
  const freedPlaces = count.freed;
  const started = session.startsAt.getTime() <= input.now.getTime();
  // Notices whose make-up credit is booked or used can't be withdrawn.
  const credits = await tx.makeUpCredit.findMany({
    where: { absenceNoticeId: { in: active.map((notice) => notice.id) } },
    select: { absenceNoticeId: true, status: true },
  });
  const spent = new Set(
    credits.filter((credit) => isSpent(credit.status)).map((credit) => credit.absenceNoticeId),
  );

  const notices: AbsenceNoticeLine[] = [];
  for (const notice of active) {
    const own = notice.personId === actor.personId;
    if (!actor.manages && !own) continue;
    const withdrawable =
      decideWithdraw({
        actor,
        givenById: notice.givenById,
        active: true,
        inTime: notice.inTime,
        sessionStarted: started,
        sessionCancelled: session.cancelled,
        capacity: session.capacity,
        enrolments,
        freedPlaces,
        creditUsed: spent.has(notice.id),
      }).kind === "allowed";
    notices.push({
      id: notice.id,
      personId: notice.personId,
      givenName: notice.person.givenName,
      familyName: notice.person.familyName,
      inTime: notice.inTime,
      own,
      withdrawable,
    });
  }

  const noticed = new Set(active.map((notice) => notice.personId));
  const onList = members.some((person) => person.personId === actor.personId);
  const giveForSelf = decideGive({
    actor,
    targetPersonId: actor.personId,
    targetOnList: onList,
    sessionStarted: started,
    sessionCancelled: session.cancelled,
  });

  return {
    sessionId: session.id,
    capacity: session.capacity,
    enrolments,
    freedPlaces,
    freePlaces: freePlaces({ capacity: session.capacity, enrolments, freedPlaces }),
    manages: actor.manages,
    notices,
    giveChoices:
      actor.manages && !session.cancelled
        ? members.filter((person) => !noticed.has(person.personId))
        : [],
    canGiveForSelf: giveForSelf.kind === "allowed" && !noticed.has(actor.personId),
  };
}
