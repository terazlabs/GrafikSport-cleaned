import type { GroupEnrollmentMode } from "@/generated/prisma/enums";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { isUuid, lockGroup } from "@/lib/groups/groups";
import { fromLocalDate, type LocalDate, toLocalDate } from "@/lib/groups/local-date";
import { markUsed } from "@/lib/make-ups/make-up-credits";
import { notifySessionRequestAccepted } from "@/lib/notifications/notification-changes";
import { acceptWaitingRequest, endWaitingRequests } from "@/lib/requests/request-ending";
import type { RequestProblem } from "@/lib/requests/request-rules";
import { type FacilityActor, mayActAsCoach } from "@/lib/team/permissions";

import {
  type DropInCancelFacts,
  decideDropInCancel,
  decideSignUp,
  earliestRequest,
  openPlaces,
  type PlaceProblem,
  type SignUpFacts,
} from "./session-place-rules";

/** A person with a place in a session, as the session's screens name them. */
export interface PlacePerson {
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
}

/** What a place step did, or the problems that refused it. */
export type PlaceResult =
  | {
      readonly ok: true;
      readonly outcome: "booked" | "alreadyBooked" | "asked" | "alreadyWaiting" | "cancelled";
    }
  | { readonly ok: true; readonly outcome: "accepted" | "declined" }
  | { readonly ok: false; readonly problems: readonly RequestProblem[] };

/** A session as the place rules need it. */
export interface SessionPlaceFacts {
  readonly id: string;
  readonly groupId: string;
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly capacity: number;
  readonly cancelled: boolean;
  readonly groupEnded: boolean;
  readonly mode: GroupEnrollmentMode;
}

/** A waiting request for a session, as its coaches see it: the name only while it waits. */
export interface WaitingSessionRequest {
  readonly id: string;
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly createdAt: Date;
}

/** What the session page shows the person looking at it about places. */
export interface SessionPlacesView {
  readonly capacity: number;
  /** Places taken: members and drop-ins, less the places freed by in-time notices. */
  readonly taken: number;
  /** Places still free (negative when the session is over capacity). */
  readonly open: number;
  /** The person's own place: through the membership, or as a drop-in. */
  readonly yourPlace: "member" | "dropIn" | null;
  /** The person's own waiting request for the session, if any. */
  readonly yourRequestId: string | null;
  /** Whether the person may sign up now (a place or a request would be given). */
  readonly canSignUp: boolean;
  /** Why they may not sign up, when they may not, for a message. */
  readonly signUpProblem: PlaceProblem | "alreadyBooked" | "alreadyWaiting" | null;
  /** The person manages the session's requests (the group's coach or a coordinator). */
  readonly manages: boolean;
  /** The waiting requests, earliest first; for managers only. */
  readonly waiting: readonly WaitingSessionRequest[];
}

const isStarted = (facts: SessionPlaceFacts, now: Date) =>
  facts.startsAt.getTime() <= now.getTime();

/** Locks the session row, then its group, and reads the session's facts; null if it isn't at the facility. */
export async function lockSessionPlaces(
  tx: FacilityTransaction,
  sessionId: string,
): Promise<SessionPlaceFacts | null> {
  if (!isUuid(sessionId)) return null;
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    select id from session where id = ${sessionId}::uuid for update`;
  if (locked === undefined) return null;
  const row = await tx.session.findUniqueOrThrow({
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
  const group = await lockGroup(tx, row.groupId);
  if (group === null) return null;
  const mode = await tx.group.findUniqueOrThrow({
    where: { id: row.groupId },
    select: { enrollmentMode: true },
  });
  return {
    id: row.id,
    groupId: row.groupId,
    localDate: toLocalDate(row.localDate),
    startsAt: row.startsAt,
    capacity: row.capacity,
    cancelled: row.cancelled,
    groupEnded: group.endedAt !== null,
    mode: mode.enrollmentMode,
  };
}

/** The session's facts without locking it, for reads. Null if it isn't at the facility. */
async function sessionFacts(
  tx: FacilityTransaction,
  sessionId: string,
): Promise<SessionPlaceFacts | null> {
  if (!isUuid(sessionId)) return null;
  const row = await tx.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      groupId: true,
      localDate: true,
      startsAt: true,
      capacity: true,
      cancelled: true,
      group: { select: { endedAt: true, enrollmentMode: true } },
    },
  });
  if (row === null) return null;
  return {
    id: row.id,
    groupId: row.groupId,
    localDate: toLocalDate(row.localDate),
    startsAt: row.startsAt,
    capacity: row.capacity,
    cancelled: row.cancelled,
    groupEnded: row.group.endedAt !== null,
    mode: row.group.enrollmentMode,
  };
}

function byName(a: PlacePerson, b: PlacePerson): number {
  return (
    a.familyName.localeCompare(b.familyName, "pl") || a.givenName.localeCompare(b.givenName, "pl")
  );
}

/** The group's members whose membership covers the session's date (before any drop-in). */
export async function membersOf(
  tx: FacilityTransaction,
  facts: { readonly groupId: string; readonly localDate: LocalDate },
): Promise<PlacePerson[]> {
  const date = fromLocalDate(facts.localDate);
  const memberships = await tx.groupMembership.findMany({
    where: {
      groupId: facts.groupId,
      startsOn: { lte: date },
      OR: [{ endsOn: null }, { endsOn: { gt: date } }],
    },
    select: { person: { select: { id: true, givenName: true, familyName: true } } },
  });
  return memberships.map(({ person }) => ({
    personId: person.id,
    givenName: person.givenName,
    familyName: person.familyName,
  }));
}

/**
 * Every place in the session: its members and its active drop-ins and
 * accepted places, each person once, by family name. Freed places (absence
 * notices) are not taken off here: see `placeCount`.
 */
export async function placesOf(
  tx: FacilityTransaction,
  facts: { readonly id: string; readonly groupId: string; readonly localDate: LocalDate },
): Promise<PlacePerson[]> {
  const members = await membersOf(tx, facts);
  const enrolments = await tx.sessionEnrolment.findMany({
    where: { sessionId: facts.id, cancelledAt: null },
    select: { person: { select: { id: true, givenName: true, familyName: true } } },
  });
  const seen = new Set<string>();
  const places: PlacePerson[] = [];
  for (const person of [
    ...members,
    ...enrolments.map(({ person }) => ({
      personId: person.id,
      givenName: person.givenName,
      familyName: person.familyName,
    })),
  ]) {
    if (seen.has(person.personId)) continue;
    seen.add(person.personId);
    places.push(person);
  }
  return places.sort(byName);
}

/**
 * The session's places taken and open: everyone with a place, less the places
 * `freed` by active in-time absence notices (absence-rules.ts). Only the notice
 * of someone who still has a place frees one: a member who has since left the
 * group keeps their notice, but their place is already gone. Taken under the
 * session's lock by the callers that change it.
 */
export async function placeCount(
  tx: FacilityTransaction,
  facts: Pick<SessionPlaceFacts, "id" | "groupId" | "localDate" | "capacity">,
): Promise<{
  readonly places: PlacePerson[];
  readonly freed: number;
  readonly taken: number;
  readonly open: number;
}> {
  const places = await placesOf(tx, facts);
  const freed = await tx.absenceNotice.count({
    where: {
      sessionId: facts.id,
      status: "ACTIVE",
      inTime: true,
      personId: { in: places.map((place) => place.personId) },
    },
  });
  const taken = places.length - freed;
  return { places, freed, taken, open: openPlaces({ capacity: facts.capacity, taken }) };
}

export async function signUpForSession(
  tx: FacilityTransaction,
  input: { readonly sessionId: string; readonly personId: string; readonly now: Date },
): Promise<PlaceResult> {
  const facts = await lockSessionPlaces(tx, input.sessionId);
  if (facts === null) return { ok: false, problems: ["notFound"] };

  const { open } = await placeCount(tx, facts);
  const members = await membersOf(tx, facts);
  const booked = await tx.sessionEnrolment.findFirst({
    where: { sessionId: facts.id, personId: input.personId, cancelledAt: null },
    select: { id: true },
  });
  const waiting = await tx.joinRequest.findFirst({
    where: { sessionId: facts.id, personId: input.personId, status: "WAITING" },
    select: { id: true },
  });
  const signUpFacts: SignUpFacts = {
    mode: facts.mode,
    groupEnded: facts.groupEnded,
    sessionCancelled: facts.cancelled,
    sessionStarted: isStarted(facts, input.now),
    // A membership is the person's place already; a drop-in place is "booked".
    onList: members.some((member) => member.personId === input.personId),
    alreadyBooked: booked !== null,
    alreadyWaiting: waiting !== null,
    openPlaces: open,
  };
  const decision = decideSignUp(signUpFacts);

  if (decision.kind === "refused") return { ok: false, problems: [decision.problem] };
  if (decision.kind === "already") {
    return { ok: true, outcome: decision.as === "place" ? "alreadyBooked" : "alreadyWaiting" };
  }
  if (decision.kind === "place") {
    await tx.sessionEnrolment.create({
      data: {
        sessionId: facts.id,
        personId: input.personId,
        kind: "DROP_IN",
        createdAt: input.now,
        updatedAt: input.now,
      },
    });
    return { ok: true, outcome: "booked" };
  }
  await tx.joinRequest.create({
    data: {
      groupId: facts.groupId,
      sessionId: facts.id,
      personId: input.personId,
      status: "WAITING",
      createdAt: input.now,
      updatedAt: input.now,
    },
  });
  return { ok: true, outcome: "asked" };
}

export async function cancelDropIn(
  tx: FacilityTransaction,
  input: { readonly sessionId: string; readonly personId: string; readonly now: Date },
): Promise<PlaceResult> {
  const facts = await lockSessionPlaces(tx, input.sessionId);
  if (facts === null) return { ok: false, problems: ["notFound"] };
  // A make-up place is cancelled through its credit, which keeps the deadline rule
  // (make-up-bookings.ts), so only a drop-in place is cancelled here.
  const place = await tx.sessionEnrolment.findFirst({
    where: { sessionId: facts.id, personId: input.personId, kind: "DROP_IN", cancelledAt: null },
    select: { id: true },
  });
  const cancelFacts: DropInCancelFacts = {
    hasPlace: place !== null,
    sessionCancelled: facts.cancelled,
    sessionStarted: isStarted(facts, input.now),
  };
  const decision = decideDropInCancel(cancelFacts);
  if (decision.kind === "refused") return { ok: false, problems: [decision.problem] };
  if (place === null) return { ok: false, problems: ["noPlace"] };

  await tx.sessionEnrolment.update({
    where: { id: place.id },
    data: { cancelledAt: input.now, updatedAt: input.now },
  });
  await fillFreedPlaces(tx, { sessionId: facts.id, now: input.now });
  return { ok: true, outcome: "cancelled" };
}

export async function grantPlace(
  tx: FacilityTransaction,
  input: {
    readonly sessionId: string;
    readonly personId: string;
    readonly requestId: string;
    readonly makeUpCreditId: string | null;
    readonly decidedById: string | null;
    readonly now: Date;
  },
): Promise<void> {
  await tx.sessionEnrolment.create({
    data: {
      sessionId: input.sessionId,
      personId: input.personId,
      kind: input.makeUpCreditId === null ? "DROP_IN" : "MAKE_UP",
      joinRequestId: input.requestId,
      makeUpCreditId: input.makeUpCreditId,
      createdAt: input.now,
      updatedAt: input.now,
    },
  });
  await acceptWaitingRequest(tx, {
    requestId: input.requestId,
    decider: input.decidedById === null ? "system" : { personId: input.decidedById },
    now: input.now,
  });
  await notifySessionRequestAccepted(tx, {
    sessionId: input.sessionId,
    personId: input.personId,
    now: input.now,
  });
}

export async function fillFreedPlaces(
  tx: FacilityTransaction,
  input: { readonly sessionId: string; readonly now: Date },
): Promise<void> {
  const facts = await sessionFacts(tx, input.sessionId);
  if (facts === null || facts.cancelled) return;
  let open = (await placeCount(tx, facts)).open;
  while (open > 0) {
    const waiting = await tx.joinRequest.findMany({
      where: { sessionId: facts.id, status: "WAITING" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, personId: true, createdAt: true, makeUpCreditId: true },
    });
    const earliest = earliestRequest(waiting);
    if (earliest === null) return;
    await grantPlace(tx, {
      sessionId: facts.id,
      personId: earliest.personId,
      requestId: earliest.id,
      makeUpCreditId: earliest.makeUpCreditId,
      decidedById: null,
      now: input.now,
    });
    open -= 1;
  }
}

/**
 * A membership now covers the group's sessions from `startsOn` on (requests.ts
 * `addMember`). Everything the person holds there is settled in this one call, in
 * this order, so no caller can get it wrong:
 * - a make-up place in one of them is the membership's place now, so its credit
 *   is used: the person was given a place in that class, and must not keep the
 *   credit for another one;
 * - a waiting request for one of them is no longer needed, so it ends as
 *   withdrawn, and a make-up request's credit comes back with it;
 * - every active place there is cancelled (the group's place is counted once).
 * Nothing is freed for others.
 */
export async function releaseCoveredPlaces(
  tx: FacilityTransaction,
  input: {
    readonly groupId: string;
    readonly personId: string;
    readonly startsOn: LocalDate;
    readonly now: Date;
  },
): Promise<void> {
  const from = fromLocalDate(input.startsOn);
  const makeUpPlaces = await tx.sessionEnrolment.findMany({
    where: {
      personId: input.personId,
      kind: "MAKE_UP",
      cancelledAt: null,
      session: { groupId: input.groupId, localDate: { gte: from } },
    },
    select: { makeUpCreditId: true },
  });
  await markUsed(
    tx,
    makeUpPlaces.flatMap((place) => (place.makeUpCreditId === null ? [] : [place.makeUpCreditId])),
    input.now,
  );
  await endWaitingRequests(tx, {
    where: {
      personId: input.personId,
      groupId: input.groupId,
      sessionId: { not: null },
      session: { localDate: { gte: from } },
    },
    status: "WITHDRAWN",
    decider: "system",
    now: input.now,
  });
  await tx.sessionEnrolment.updateMany({
    where: {
      personId: input.personId,
      cancelledAt: null,
      session: { groupId: input.groupId, localDate: { gte: from } },
    },
    data: { cancelledAt: input.now },
  });
}

/**
 * The session page's view of its places for the person looking at it; null for
 * a session that isn't at the facility. Managers (the group's coach, a
 * coordinator) also see the waiting requests.
 */
export async function sessionPlacesView(
  tx: FacilityTransaction,
  input: { readonly sessionId: string; readonly actor: FacilityActor; readonly now: Date },
): Promise<SessionPlacesView | null> {
  const facts = await sessionFacts(tx, input.sessionId);
  if (facts === null) return null;
  const { taken, open } = await placeCount(tx, facts);
  const coachIds = (
    await tx.groupCoach.findMany({ where: { groupId: facts.groupId }, select: { personId: true } })
  ).map((coach) => coach.personId);
  const manages = mayActAsCoach(input.actor, coachIds);

  const members = await membersOf(tx, facts);
  const onMembership = members.some((member) => member.personId === input.actor.personId);
  const booked = await tx.sessionEnrolment.findFirst({
    where: { sessionId: facts.id, personId: input.actor.personId, cancelledAt: null },
    select: { id: true, kind: true },
  });
  const own = await tx.joinRequest.findFirst({
    where: { sessionId: facts.id, personId: input.actor.personId, status: "WAITING" },
    select: { id: true },
  });

  const decision = decideSignUp({
    mode: facts.mode,
    groupEnded: facts.groupEnded,
    sessionCancelled: facts.cancelled,
    sessionStarted: isStarted(facts, input.now),
    onList: onMembership,
    alreadyBooked: booked !== null,
    alreadyWaiting: own !== null,
    openPlaces: open,
  });

  const waiting = manages
    ? (
        await tx.joinRequest.findMany({
          where: { sessionId: facts.id, status: "WAITING" },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            personId: true,
            createdAt: true,
            person: { select: { givenName: true, familyName: true } },
          },
        })
      ).map((request) => ({
        id: request.id,
        personId: request.personId,
        givenName: request.person.givenName,
        familyName: request.person.familyName,
        createdAt: request.createdAt,
      }))
    : [];

  return {
    capacity: facts.capacity,
    taken,
    open,
    // A make-up place is not a drop-in: it is cancelled through its credit, so the
    // page doesn't offer the drop-in cancellation for it.
    yourPlace: onMembership ? "member" : booked?.kind === "DROP_IN" ? "dropIn" : null,
    yourRequestId: own?.id ?? null,
    canSignUp: decision.kind === "place" || decision.kind === "request",
    signUpProblem:
      decision.kind === "refused"
        ? decision.problem
        : decision.kind === "already"
          ? decision.as === "place"
            ? "alreadyBooked"
            : "alreadyWaiting"
          : null,
    manages,
    waiting,
  };
}
