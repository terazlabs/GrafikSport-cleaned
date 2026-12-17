import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import type { LocalizedText } from "@/lib/content/localized-text";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import {
  countCurrentMembers,
  facilityToday,
  groupCoachIds,
  isUuid,
  listGroups,
  lockGroup,
} from "@/lib/groups/groups";
import { fromLocalDate, type LocalDate, toLocalDate } from "@/lib/groups/local-date";
import { type IsoDayOfWeek, isIsoDayOfWeek } from "@/lib/groups/weekly-time";
import {
  notifyJoinRequestAccepted,
  notifyJoinRequestDeclined,
} from "@/lib/notifications/notification-changes";
import { nextClassDate } from "@/lib/sessions/next-class";
import { releaseCoveredPlaces } from "@/lib/sessions/session-places";
import { type FacilityActor, mayActAsCoach } from "@/lib/team/permissions";
import type { MemberInvitation } from "@/lib/team/team";

import type { DeclineReasonCode } from "./decline-reasons";
import { inboxShowsGroup, placesFree } from "./inbox-rules";
import { acceptWaitingRequest, endWaitingRequests } from "./request-ending";
import {
  checkCapacity,
  checkDecline,
  checkJoinable,
  endsOnFor,
  type MembershipRange,
  planJoin,
  planLeave,
  type RequestOutcome,
  type RequestProblem,
  startsOnFor,
  takesMembers,
} from "./request-rules";

/** The outcome of a change, or the problems that refused it. */
export type RequestResult =
  | {
      readonly ok: true;
      readonly outcome: RequestOutcome;
      readonly invitation?: MemberInvitation;
    }
  | { readonly ok: false; readonly problems: readonly RequestProblem[] };

/** A group as the join page shows it: nothing else about the facility or the group. */
export interface JoinableGroup {
  readonly id: string;
  readonly name: LocalizedText;
  readonly description: LocalizedText | null;
  readonly level: { readonly name: LocalizedText };
  readonly weeklyTimes: readonly {
    readonly dayOfWeek: IsoDayOfWeek;
    readonly startMinute: number;
    readonly durationMinutes: number;
  }[];
  /** False for a drop-ins-only group, which takes no requests to join. */
  readonly acceptsMembers: boolean;
  /** This person's own standing in the group, if any. */
  readonly yourStatus: "member" | "waiting" | "none";
}

/** One of the person's own requests, with its outcome. */
export interface MyRequest {
  readonly id: string;
  readonly groupId: string;
  readonly groupName: LocalizedText;
  readonly sessionStartsAt: Date | null;
  readonly status: "WAITING" | "ACCEPTED" | "DECLINED" | "WITHDRAWN" | "CANCELLED";
  readonly cancelReason: "classCancelled" | "groupEnded" | null;
  readonly declineReason: string | null;
  /** The ready-made reason the coach chose, if any (decline-reasons.ts). */
  readonly declineReasonCode: DeclineReasonCode | null;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
}

/** One of the person's current memberships. */
export interface MyMembership {
  readonly membershipId: string;
  readonly groupId: string;
  readonly groupName: LocalizedText;
  /** The first class the membership covers. */
  readonly startsOn: LocalDate;
  /** The first class it no longer covers, once the person is leaving; null while it runs on. */
  readonly endsOn: LocalDate | null;
}

/** A waiting request as a coach sees it: the requester's name only while it waits. */
export interface WaitingRequest {
  readonly id: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly createdAt: Date;
}

/** A group member as the group's coaches see them. */
export interface GroupMemberRow {
  readonly membershipId: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly startsOn: LocalDate;
  /** The first class the membership no longer covers, once they are leaving; null while it runs on. */
  readonly endsOn: LocalDate | null;
}

/** What a group's coaches (and coordinators) may do with its requests and members. */
export interface GroupRequestsScreen {
  /** False for a group that has ended: its lists are shown, but nothing changes. */
  readonly canChange: boolean;
  readonly waiting: readonly WaitingRequest[];
  readonly members: readonly GroupMemberRow[];
}

/** A group with requests waiting for a decision, as the inbox shows it. */
export interface InboxGroup {
  readonly id: string;
  readonly name: LocalizedText;
  readonly capacity: number;
  /** Places not taken by current members (never below zero). */
  readonly freePlaces: number;
  /** Oldest request first. */
  readonly waiting: readonly WaitingRequest[];
}

/** A coach's decision on a waiting request. */
export type RequestDecision =
  | { readonly kind: "accept"; readonly beyondCapacity: boolean }
  | { readonly kind: "decline"; readonly reason: unknown; readonly code?: unknown };

function notFound(): never {
  throw new FacilityAccessDeniedError("role-not-allowed");
}

/** Facility data is only visible while the facility exists in this scope. */
async function requireFacilityOpen(tx: FacilityTransaction): Promise<void> {
  const facility = await tx.facility.findFirst({ select: { id: true } });
  if (facility === null) throw new FacilityAccessDeniedError("invalid-facility");
}

function textOf(row: {
  namePl: string;
  nameEn: string | null;
  nameUk: string | null;
}): LocalizedText {
  return { pl: row.namePl, en: row.nameEn, uk: row.nameUk };
}

/** Memberships that still count on `today`: not ended, or ending after it. */
function currentMembershipWhere(today: LocalDate) {
  return { OR: [{ endsOn: null }, { endsOn: { gt: fromLocalDate(today) } }] };
}

function localDateOrNull(value: Date | null): LocalDate | null {
  return value === null ? null : toLocalDate(value);
}

function dayOfWeekOf(value: number): IsoDayOfWeek {
  if (!isIsoDayOfWeek(value)) {
    throw new Error(`Invalid day of week in the database: ${String(value)}.`);
  }
  return value;
}

/**
 * The facility's running groups, for a person who may not otherwise read
 * anything there, with only what the join page shows. Refuses a facility that
 * isn't there, the same way as a facility the person can't see.
 */
export async function joinableGroups(
  tx: FacilityTransaction,
  personId: string,
  now: Date,
): Promise<JoinableGroup[]> {
  await requireFacilityOpen(tx);
  const today = await facilityToday(tx, now);
  const groups = await tx.group.findMany({
    where: { endedAt: null },
    orderBy: { namePl: "asc" },
    select: {
      id: true,
      namePl: true,
      nameEn: true,
      nameUk: true,
      descriptionPl: true,
      descriptionEn: true,
      descriptionUk: true,
      enrollmentMode: true,
      level: { select: { namePl: true, nameEn: true, nameUk: true } },
      weeklyTimes: { select: { dayOfWeek: true, startMinute: true, durationMinutes: true } },
    },
  });
  const memberships = await tx.groupMembership.findMany({
    where: { personId, ...currentMembershipWhere(today) },
    select: { groupId: true },
  });
  const waiting = await tx.joinRequest.findMany({
    where: { personId, status: "WAITING", sessionId: null },
    select: { groupId: true },
  });
  const members = new Set(memberships.map((membership) => membership.groupId));
  const waits = new Set(waiting.map((request) => request.groupId));

  return groups.map((group) => ({
    id: group.id,
    name: textOf(group),
    description:
      group.descriptionPl === null
        ? null
        : { pl: group.descriptionPl, en: group.descriptionEn, uk: group.descriptionUk },
    level: { name: textOf(group.level) },
    weeklyTimes: group.weeklyTimes
      .map((time) => ({
        dayOfWeek: dayOfWeekOf(time.dayOfWeek),
        startMinute: time.startMinute,
        durationMinutes: time.durationMinutes,
      }))
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute),
    acceptsMembers: takesMembers(group.enrollmentMode),
    yourStatus: members.has(group.id) ? "member" : waits.has(group.id) ? "waiting" : "none",
  }));
}

/** The person's own requests and current memberships, for their "my groups" screen. */
export async function myRequests(
  tx: FacilityTransaction,
  personId: string,
  now: Date,
): Promise<{ requests: MyRequest[]; memberships: MyMembership[] }> {
  await requireFacilityOpen(tx);
  const today = await facilityToday(tx, now);
  const requests = await tx.joinRequest.findMany({
    where: { personId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      groupId: true,
      status: true,
      declineReason: true,
      declineReasonCode: true,
      createdAt: true,
      decidedAt: true,
      group: { select: { namePl: true, nameEn: true, nameUk: true, endedAt: true } },
      session: { select: { startsAt: true, cancelled: true } },
    },
  });
  const memberships = await tx.groupMembership.findMany({
    where: { personId, ...currentMembershipWhere(today) },
    orderBy: { startsOn: "asc" },
    select: {
      id: true,
      groupId: true,
      startsOn: true,
      endsOn: true,
      group: { select: { namePl: true, nameEn: true, nameUk: true } },
    },
  });
  return {
    requests: requests.map((request) => ({
      id: request.id,
      groupId: request.groupId,
      groupName: textOf(request.group),
      sessionStartsAt: request.session?.startsAt ?? null,
      cancelReason:
        request.status !== "CANCELLED"
          ? null
          : request.session?.cancelled === true && request.group.endedAt === null
            ? "classCancelled"
            : "groupEnded",
      status: request.status,
      declineReason: request.declineReason,
      declineReasonCode: request.declineReasonCode,
      createdAt: request.createdAt,
      decidedAt: request.decidedAt,
    })),
    memberships: memberships.map((membership) => ({
      membershipId: membership.id,
      groupId: membership.groupId,
      groupName: textOf(membership.group),
      startsOn: toLocalDate(membership.startsOn),
      endsOn: localDateOrNull(membership.endsOn),
    })),
  };
}

export async function askToJoin(
  tx: FacilityTransaction,
  input: { readonly groupId: string; readonly personId: string; readonly now: Date },
): Promise<RequestResult> {
  await requireFacilityOpen(tx);
  if (!isUuid(input.groupId)) return { ok: false, problems: ["notFound"] };
  const group = await tx.group.findUnique({
    where: { id: input.groupId },
    select: { endedAt: true, enrollmentMode: true },
  });
  if (group === null) return { ok: false, problems: ["notFound"] };

  const problems = checkJoinable({
    ended: group.endedAt !== null,
    enrollmentMode: group.enrollmentMode,
  });
  if (problems.length > 0) return { ok: false, problems };

  const today = await facilityToday(tx, input.now);
  const member = await tx.groupMembership.findFirst({
    where: { groupId: input.groupId, personId: input.personId, ...currentMembershipWhere(today) },
    select: { id: true },
  });
  if (member !== null) return { ok: true, outcome: "alreadyMember" };

  const waiting = await tx.joinRequest.findFirst({
    where: { groupId: input.groupId, personId: input.personId, status: "WAITING", sessionId: null },
    select: { id: true },
  });
  if (waiting !== null) return { ok: true, outcome: "alreadyWaiting" };

  // The index is the one for requests to join a group (no session); the
  // predicate must match it exactly (20261201130000_single_class_places).
  const inserted = await tx.$executeRaw`
    insert into join_request (id, facility_id, group_id, person_id, status, updated_at)
    values (gen_random_uuid(), current_facility_id(), ${input.groupId}::uuid, ${input.personId}::uuid,
            'WAITING', ${input.now})
    on conflict (facility_id, group_id, person_id) where status = 'WAITING' and session_id is null
    do nothing`;
  return { ok: true, outcome: inserted === 0 ? "alreadyWaiting" : "asked" };
}

/** Withdraws the person's own waiting request. */
export async function withdrawRequest(
  tx: FacilityTransaction,
  input: { readonly requestId: string; readonly personId: string; readonly now: Date },
): Promise<RequestResult> {
  await requireFacilityOpen(tx);
  if (!isUuid(input.requestId)) return { ok: false, problems: ["notFound"] };
  const ended = await endWaitingRequests(tx, {
    where: { id: input.requestId, personId: input.personId },
    status: "WITHDRAWN",
    decider: { personId: input.personId },
    now: input.now,
  });
  if (ended !== 1) return { ok: false, problems: ["notWaiting"] };
  return { ok: true, outcome: "withdrawn" };
}

export async function addMember(
  tx: FacilityTransaction,
  input: {
    readonly groupId: string;
    readonly personId: string;
    readonly beyondCapacity: boolean;
    readonly now: Date;
  },
): Promise<RequestResult> {
  const group = await tx.group.findUnique({
    where: { id: input.groupId },
    select: { capacity: true, enrollmentMode: true, endedAt: true },
  });
  if (group === null) return { ok: false, problems: ["notFound"] };
  const problems = checkJoinable({
    ended: group.endedAt !== null,
    enrollmentMode: group.enrollmentMode,
  });
  if (problems.length > 0) return { ok: false, problems };

  const today = await facilityToday(tx, input.now);
  const startsOn = startsOnFor(await nextClassDate(tx, input.groupId, input.now), today);
  const existing = await tx.groupMembership.findMany({
    where: { groupId: input.groupId, personId: input.personId },
    select: { id: true, startsOn: true, endsOn: true },
  });
  const plan = planJoin(
    existing.map((membership) => ({
      id: membership.id,
      startsOn: toLocalDate(membership.startsOn),
      endsOn: localDateOrNull(membership.endsOn),
    })),
    startsOn,
  );
  if (plan.kind === "alreadyMember") return { ok: true, outcome: "alreadyMember" };

  // A reopened membership already counts: it is still current, since it ends
  // after the day it starts from. Only a new membership takes a place.
  if (plan.kind === "startNew") {
    const current = await countCurrentMembers(tx, input.groupId, today);
    const full = checkCapacity(current, group.capacity, input.beyondCapacity);
    if (full.length > 0) return { ok: false, problems: full };
    await tx.groupMembership.create({
      data: { groupId: input.groupId, personId: input.personId, startsOn: fromLocalDate(startsOn) },
    });
  } else {
    await tx.groupMembership.update({
      where: { id: plan.membershipId },
      data: { endsOn: null },
    });
  }

  // The membership now covers the group's sessions from its start: their places
  // (drop-ins and make-ups) are its place, and their waiting requests are no longer
  // needed. releaseCoveredPlaces settles the make-up credits in the same call.
  await releaseCoveredPlaces(tx, {
    groupId: input.groupId,
    personId: input.personId,
    startsOn,
    now: input.now,
  });

  await tx.facilityRole.createMany({
    data: [{ personId: input.personId, kind: "MEMBER" }],
    skipDuplicates: true,
  });
  return { ok: true, outcome: "added" };
}

export async function endMembership(
  tx: FacilityTransaction,
  input: {
    readonly membershipId: string;
    readonly groupId: string;
    readonly startsOn: LocalDate;
    readonly now: Date;
  },
): Promise<void> {
  const today = await facilityToday(tx, input.now);
  const nextClass = await nextClassDate(tx, input.groupId, input.now);
  await tx.groupMembership.update({
    where: { id: input.membershipId },
    data: { endsOn: fromLocalDate(endsOnFor(input.startsOn, nextClass, today)) },
  });
}

/**
 * The coach's or coordinator's decision on a waiting request, under the group
 * lock: accepting adds the person from the next class (and refuses a full group
 * without `beyondCapacity`); declining needs a reason.
 */
export async function decideRequest(
  tx: FacilityTransaction,
  input: {
    readonly actor: FacilityActor;
    readonly groupId: string;
    readonly requestId: string;
    readonly decision: RequestDecision;
    readonly now: Date;
  },
): Promise<RequestResult> {
  if (!isUuid(input.groupId) || !isUuid(input.requestId)) notFound();
  const locked = await lockGroup(tx, input.groupId);
  if (locked === null) notFound();
  if (!mayActAsCoach(input.actor, await groupCoachIds(tx, input.groupId))) notFound();

  const request = await tx.joinRequest.findFirst({
    where: { id: input.requestId, groupId: input.groupId, status: "WAITING", sessionId: null },
    select: { personId: true },
  });
  if (request === null) return { ok: false, problems: ["notWaiting"] };

  if (input.decision.kind === "decline") {
    const choice = checkDecline(input.decision);
    if (!choice.ok) return { ok: false, problems: [...choice.problems] };
    const ended = await endWaitingRequests(tx, {
      where: { id: input.requestId, groupId: input.groupId, sessionId: null },
      status: "DECLINED",
      decider: { personId: input.actor.personId },
      now: input.now,
      data: {
        declineReason: choice.code === null || choice.code === "OTHER" ? choice.reason : null,
        declineReasonCode: choice.code,
      },
    });
    if (ended !== 1) return { ok: false, problems: ["notWaiting"] };
    await notifyJoinRequestDeclined(tx, {
      groupId: input.groupId,
      personId: request.personId,
      reason: choice.reason,
      reasonCode: choice.code,
      now: input.now,
    });
    return { ok: true, outcome: "declined" };
  }

  const added = await addMember(tx, {
    groupId: input.groupId,
    personId: request.personId,
    beyondCapacity: input.decision.beyondCapacity,
    now: input.now,
  });
  if (!added.ok) return added;
  await acceptWaitingRequest(tx, {
    requestId: input.requestId,
    decider: { personId: input.actor.personId },
    now: input.now,
  });
  await notifyJoinRequestAccepted(tx, {
    groupId: input.groupId,
    personId: request.personId,
    now: input.now,
  });
  return { ok: true, outcome: "accepted" };
}

/**
 * A coach or coordinator removes a member from the next class. A member who is
 * already leaving keeps their end date (`planLeave`), so a second press, or a
 * page left open, can't move it.
 */
export async function removeMember(
  tx: FacilityTransaction,
  input: {
    readonly actor: FacilityActor;
    readonly groupId: string;
    readonly membershipId: string;
    readonly now: Date;
  },
): Promise<RequestResult> {
  if (!isUuid(input.groupId) || !isUuid(input.membershipId)) notFound();
  const locked = await lockGroup(tx, input.groupId);
  if (locked === null) notFound();
  if (!mayActAsCoach(input.actor, await groupCoachIds(tx, input.groupId))) notFound();

  const membership = await tx.groupMembership.findFirst({
    where: { id: input.membershipId, groupId: input.groupId },
    select: { id: true, startsOn: true, endsOn: true },
  });
  if (membership === null) notFound();
  const plan = planLeave([membershipRange(membership)]);
  if (plan.kind === "end") {
    await endMembership(tx, {
      membershipId: plan.membershipId,
      groupId: input.groupId,
      startsOn: plan.startsOn,
      now: input.now,
    });
  }
  return { ok: true, outcome: "removed" };
}

/**
 * The person leaves a group they are a member of, from the next class. Leaving
 * again, once they are leaving or have left, keeps the date and answers the
 * same (`planLeave`); someone who was never in the group gets "not found".
 */
export async function leaveGroup(
  tx: FacilityTransaction,
  input: { readonly groupId: string; readonly personId: string; readonly now: Date },
): Promise<RequestResult> {
  if (!isUuid(input.groupId)) return { ok: false, problems: ["notFound"] };
  const memberships = await tx.groupMembership.findMany({
    where: { groupId: input.groupId, personId: input.personId },
    select: { id: true, startsOn: true, endsOn: true },
  });
  const plan = planLeave(memberships.map(membershipRange));
  if (plan.kind === "notMember") return { ok: false, problems: ["notFound"] };
  if (plan.kind === "end") {
    await endMembership(tx, {
      membershipId: plan.membershipId,
      groupId: input.groupId,
      startsOn: plan.startsOn,
      now: input.now,
    });
  }
  return { ok: true, outcome: "left" };
}

function membershipRange(row: {
  readonly id: string;
  readonly startsOn: Date;
  readonly endsOn: Date | null;
}): MembershipRange {
  return { id: row.id, startsOn: toLocalDate(row.startsOn), endsOn: localDateOrNull(row.endsOn) };
}

/**
 * The waiting requests and current members of a group, for its coaches and
 * coordinators; null for anyone else, and for a group that isn't there.
 * Requesters' names appear only while their request waits, and the policy on
 * `person` enforces that (migration 20261130150000_join_requests).
 */
export async function groupRequests(
  tx: FacilityTransaction,
  input: { readonly actor: FacilityActor; readonly groupId: string; readonly now: Date },
): Promise<GroupRequestsScreen | null> {
  if (!isUuid(input.groupId)) return null;
  const group = await tx.group.findUnique({
    where: { id: input.groupId },
    select: { endedAt: true },
  });
  if (group === null) return null;
  if (!mayActAsCoach(input.actor, await groupCoachIds(tx, input.groupId))) return null;

  const today = await facilityToday(tx, input.now);
  const waiting = await tx.joinRequest.findMany({
    where: { groupId: input.groupId, status: "WAITING", sessionId: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      createdAt: true,
      person: { select: { givenName: true, familyName: true } },
    },
  });
  const members = await tx.groupMembership.findMany({
    where: { groupId: input.groupId, ...currentMembershipWhere(today) },
    select: {
      id: true,
      startsOn: true,
      endsOn: true,
      person: { select: { givenName: true, familyName: true } },
    },
  });
  return {
    canChange: group.endedAt === null,
    waiting: waiting.map((request) => ({
      id: request.id,
      givenName: request.person.givenName,
      familyName: request.person.familyName,
      createdAt: request.createdAt,
    })),
    members: members
      .map((membership) => ({
        membershipId: membership.id,
        givenName: membership.person.givenName,
        familyName: membership.person.familyName,
        startsOn: toLocalDate(membership.startsOn),
        endsOn: localDateOrNull(membership.endsOn),
      }))
      .sort(
        (a, b) =>
          a.familyName.localeCompare(b.familyName, "pl") ||
          a.givenName.localeCompare(b.givenName, "pl"),
      ),
  };
}

/**
 * The requests waiting for a decision, by group, for the inbox (Zgłoszenia).
 * Lists only the running groups the actor may decide for (inbox-rules.ts), and
 * only those with a request waiting, each with its oldest request first.
 */
export async function inboxGroups(
  tx: FacilityTransaction,
  input: { readonly actor: FacilityActor; readonly now: Date },
): Promise<InboxGroup[]> {
  await requireFacilityOpen(tx);
  const groups = (await listGroups(tx, await facilityToday(tx, input.now))).filter((group) =>
    inboxShowsGroup(input.actor, {
      ended: group.endedAt !== null,
      coachIds: group.coaches.map((coach) => coach.personId),
    }),
  );
  if (groups.length === 0) return [];

  const waiting = await tx.joinRequest.findMany({
    where: { status: "WAITING", groupId: { in: groups.map((group) => group.id) } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      groupId: true,
      createdAt: true,
      person: { select: { givenName: true, familyName: true } },
    },
  });
  const waitingByGroup = new Map<string, WaitingRequest[]>();
  for (const request of waiting) {
    const list = waitingByGroup.get(request.groupId) ?? [];
    list.push({
      id: request.id,
      givenName: request.person.givenName,
      familyName: request.person.familyName,
      createdAt: request.createdAt,
    });
    waitingByGroup.set(request.groupId, list);
  }
  return groups.flatMap((group) => {
    const requests = waitingByGroup.get(group.id);
    if (requests === undefined) return [];
    return [
      {
        id: group.id,
        name: group.name,
        capacity: group.capacity,
        freePlaces: placesFree(group.capacity, group.currentMembers),
        waiting: requests,
      },
    ];
  });
}
