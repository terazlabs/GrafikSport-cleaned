import type { SessionClockIssue } from "@/generated/prisma/enums";
import type { LocalizedText } from "@/lib/content/localized-text";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { coversDate, GroupChangeError, type GroupProblem } from "@/lib/groups/group-rules";
import {
  facilityToday,
  findGroup,
  isUuid,
  lockGroup,
  lockGroupSchedules,
  updateGroup,
} from "@/lib/groups/groups";
import { addDays, fromLocalDate, type LocalDate, toLocalDate } from "@/lib/groups/local-date";
import {
  notifySessionCancelled,
  notifySessionMoved,
} from "@/lib/notifications/notification-changes";
import { listChoosableSpaces } from "@/lib/spaces/spaces";

import { giveCancellationCredits, releaseSessionPlaces } from "./session-cancellation";
import { deferDoubleBookingChecks, otherBookings, syncGroupSessions } from "./session-generation";
import { membersOf, placesOf } from "./session-places";
import {
  bookingConflicts,
  changeableProblem,
  checkCapacity,
  checkCoaches,
  checkMove,
  type MoveDraft,
  SessionChangeError,
  type SessionProblem,
} from "./session-rules";

/** A person on a session: a coach, or a member on its list. */
export interface SessionPerson {
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
}

/** A session as the schedule shows it. */
export interface ScheduledSession {
  readonly id: string;
  readonly groupId: string;
  readonly groupName: LocalizedText;
  /** Its date at the facility. */
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly spaceId: string;
  readonly spaceName: string;
  /** By family name, then given name. */
  readonly coaches: readonly SessionPerson[];
  readonly capacity: number;
  /** How many people are on its list. */
  readonly onList: number;
  readonly cancelled: boolean;
  /** Set when a daylight-saving change made its time doubtful (staff check it). */
  readonly clockIssue: SessionClockIssue | null;
  /** A coordinator moved it. */
  readonly moved: boolean;
  /** Its group's level, for the level filter and the cards. */
  readonly levelId: string;
  readonly levelName: LocalizedText;
  /** Requests to join its group that wait for a decision (the same for each of the group's sessions). */
  readonly waitingRequests: number;
  /** Active absence notices for it given after the deadline: they free no place. */
  readonly lateAbsences: number;
}

/** One session with its list. */
export interface SessionDetails extends ScheduledSession {
  readonly list: readonly SessionPerson[];
  /** Person ids of its group's coaches now. */
  readonly groupCoachIds: readonly string[];
  readonly groupEnded: boolean;
  /** The coaches were changed for this session only. */
  readonly ownCoaches: boolean;
}

function comparePeople(a: SessionPerson, b: SessionPerson): number {
  return (
    a.familyName.localeCompare(b.familyName, "pl") || a.givenName.localeCompare(b.givenName, "pl")
  );
}

const sessionSelect = {
  id: true,
  groupId: true,
  localDate: true,
  startsAt: true,
  endsAt: true,
  spaceId: true,
  capacity: true,
  cancelled: true,
  clockIssue: true,
  moved: true,
  ownCoaches: true,
  group: {
    select: {
      namePl: true,
      nameEn: true,
      nameUk: true,
      endedAt: true,
      levelId: true,
      level: { select: { namePl: true, nameEn: true, nameUk: true } },
    },
  },
  space: { select: { name: true } },
} as const;

interface SessionRow {
  id: string;
  groupId: string;
  localDate: Date;
  startsAt: Date;
  endsAt: Date;
  spaceId: string;
  capacity: number;
  cancelled: boolean;
  clockIssue: SessionClockIssue | null;
  moved: boolean;
  ownCoaches: boolean;
  group: {
    namePl: string;
    nameEn: string | null;
    nameUk: string | null;
    endedAt: Date | null;
    levelId: string;
    level: { namePl: string; nameEn: string | null; nameUk: string | null };
  };
  space: { name: string };
  coaches: { person: { id: string; givenName: string; familyName: string } }[];
}

/** The counts a session shows beside its places, taken from the rows around it. */
interface SessionCounts {
  readonly onList: number;
  readonly waitingRequests: number;
  readonly lateAbsences: number;
}

interface MembershipRow {
  groupId: string;
  startsOn: Date;
  endsOn: Date | null;
}

function membershipCovers(membership: MembershipRow, date: LocalDate): boolean {
  return coversDate(
    {
      startsOn: toLocalDate(membership.startsOn),
      endsOn: membership.endsOn === null ? null : toLocalDate(membership.endsOn),
    },
    date,
  );
}

const noCounts: SessionCounts = { onList: 0, waitingRequests: 0, lateAbsences: 0 };

function toScheduled(row: SessionRow, counts: SessionCounts): ScheduledSession {
  return {
    id: row.id,
    groupId: row.groupId,
    groupName: { pl: row.group.namePl, en: row.group.nameEn, uk: row.group.nameUk },
    localDate: toLocalDate(row.localDate),
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    spaceId: row.spaceId,
    spaceName: row.space.name,
    coaches: row.coaches
      .map(({ person }) => ({
        personId: person.id,
        givenName: person.givenName,
        familyName: person.familyName,
      }))
      .sort(comparePeople),
    capacity: row.capacity,
    onList: counts.onList,
    cancelled: row.cancelled,
    clockIssue: row.clockIssue,
    moved: row.moved,
    levelId: row.group.levelId,
    levelName: {
      pl: row.group.level.namePl,
      en: row.group.level.nameEn,
      uk: row.group.level.nameUk,
    },
    waitingRequests: counts.waitingRequests,
    lateAbsences: counts.lateAbsences,
  };
}

/**
 * The counts for sessions of `groupIds`, and their `sessionIds`: people on
 * each list (its group's members whose membership covers its date), requests
 * to join waiting for a decision, and late absence notices.
 */
async function countsFor(
  tx: FacilityTransaction,
  sessions: readonly { id: string; groupId: string; localDate: Date }[],
  from: LocalDate,
  days: number,
): Promise<Map<string, SessionCounts>> {
  const groupIds = [...new Set(sessions.map((session) => session.groupId))];
  const sessionIds = sessions.map((session) => session.id);
  const memberships =
    groupIds.length === 0
      ? []
      : await tx.groupMembership.findMany({
          where: {
            groupId: { in: groupIds },
            startsOn: { lt: fromLocalDate(addDays(from, days)) },
            OR: [{ endsOn: null }, { endsOn: { gt: fromLocalDate(from) } }],
          },
          select: { personId: true, groupId: true, startsOn: true, endsOn: true },
        });
  const enrolments =
    sessionIds.length === 0
      ? []
      : await tx.sessionEnrolment.findMany({
          where: { sessionId: { in: sessionIds }, cancelledAt: null },
          select: { sessionId: true, personId: true },
        });
  // Requests waiting for the group (no session) and for each session.
  const waiting =
    groupIds.length === 0
      ? []
      : await tx.joinRequest.groupBy({
          by: ["groupId"],
          where: { groupId: { in: groupIds }, sessionId: null, status: "WAITING" },
          _count: { _all: true },
        });
  const waitingForSession =
    sessionIds.length === 0
      ? []
      : await tx.joinRequest.groupBy({
          by: ["sessionId"],
          where: { sessionId: { in: sessionIds }, status: "WAITING" },
          _count: { _all: true },
        });
  const late =
    sessionIds.length === 0
      ? []
      : await tx.absenceNotice.groupBy({
          by: ["sessionId"],
          where: { sessionId: { in: sessionIds }, status: "ACTIVE", inTime: false },
          _count: { _all: true },
        });

  const counts = new Map<string, SessionCounts>();
  for (const session of sessions) {
    const date = toLocalDate(session.localDate);
    const people = new Set([
      ...memberships
        .filter(
          (membership) =>
            membership.groupId === session.groupId && membershipCovers(membership, date),
        )
        .map((membership) => membership.personId),
      ...enrolments
        .filter((enrolment) => enrolment.sessionId === session.id)
        .map((enrolment) => enrolment.personId),
    ]);
    counts.set(session.id, {
      onList: people.size,
      waitingRequests:
        (waiting.find((group) => group.groupId === session.groupId)?._count._all ?? 0) +
        (waitingForSession.find((row) => row.sessionId === session.id)?._count._all ?? 0),
      lateAbsences: late.find((notice) => notice.sessionId === session.id)?._count._all ?? 0,
    });
  }
  return counts;
}

async function coachesOf(
  tx: FacilityTransaction,
  sessionIds: readonly string[],
): Promise<Map<string, SessionRow["coaches"]>> {
  const rows = await tx.sessionCoach.findMany({
    where: { sessionId: { in: [...sessionIds] } },
    select: {
      sessionId: true,
      person: { select: { id: true, givenName: true, familyName: true } },
    },
  });
  const bySession = new Map<string, SessionRow["coaches"]>();
  for (const row of rows) {
    const list = bySession.get(row.sessionId) ?? [];
    list.push({ person: row.person });
    bySession.set(row.sessionId, list);
  }
  return bySession;
}

/**
 * The facility's sessions on the `days` dates from `from` (its local
 * dates), cancelled ones too, by start.
 */
export async function listSchedule(
  tx: FacilityTransaction,
  from: LocalDate,
  days: number,
): Promise<ScheduledSession[]> {
  const found = await tx.session.findMany({
    where: {
      localDate: { gte: fromLocalDate(from), lt: fromLocalDate(addDays(from, days)) },
    },
    select: sessionSelect,
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  const coaches = await coachesOf(
    tx,
    found.map((row) => row.id),
  );
  const rows = found.map((row) => ({ ...row, coaches: coaches.get(row.id) ?? [] }));
  const counts = await countsFor(tx, rows, from, days);
  return rows.map((row) => toScheduled(row, counts.get(row.id) ?? noCounts));
}

/** How many requests to join are waiting for a decision at the facility (the inbox counter). */
export async function countWaitingRequests(tx: FacilityTransaction): Promise<number> {
  return tx.joinRequest.count({ where: { status: "WAITING" } });
}

/** One of the facility's sessions with its list, or null. */
export async function findSession(
  tx: FacilityTransaction,
  sessionId: string,
): Promise<SessionDetails | null> {
  if (!isUuid(sessionId)) return null;
  const found = await tx.session.findUnique({ where: { id: sessionId }, select: sessionSelect });
  if (found === null) return null;
  const coaches = await coachesOf(tx, [found.id]);
  const row = { ...found, coaches: coaches.get(found.id) ?? [] };
  const list = await placesOf(tx, {
    id: row.id,
    groupId: row.groupId,
    localDate: toLocalDate(row.localDate),
  });
  const counts = await countsFor(tx, [row], toLocalDate(row.localDate), 1);
  const groupCoaches = await tx.groupCoach.findMany({
    where: { groupId: row.groupId },
    select: { personId: true },
  });
  return {
    ...toScheduled(row, { ...(counts.get(row.id) ?? noCounts), onList: list.length }),
    list,
    groupCoachIds: groupCoaches.map((coach) => coach.personId),
    groupEnded: row.group.endedAt !== null,
    ownCoaches: row.ownCoaches,
  };
}

/** The session row, locked for the change; throws "notFound" or why it can't change. */
async function lockChangeableSession(tx: FacilityTransaction, sessionId: string, now: Date) {
  await lockGroupSchedules(tx);
  if (!isUuid(sessionId)) throw new SessionChangeError(["notFound"]);
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    select id from session where id = ${sessionId}::uuid for update`;
  if (locked === undefined) throw new SessionChangeError(["notFound"]);
  const session = await tx.session.findUniqueOrThrow({
    where: { id: sessionId },
    select: {
      id: true,
      groupId: true,
      localDate: true,
      startsAt: true,
      endsAt: true,
      spaceId: true,
      cancelled: true,
      group: { select: { endedAt: true } },
    },
  });
  const coaches = await tx.sessionCoach.findMany({
    where: { sessionId },
    select: { personId: true },
  });
  const problem = changeableProblem(
    {
      startsAt: session.startsAt,
      cancelled: session.cancelled,
      groupEnded: session.group.endedAt !== null,
    },
    now,
  );
  if (problem !== null) throw new SessionChangeError([problem]);
  return { ...session, coachIds: coaches.map((coach) => coach.personId) };
}

export async function moveSession(
  tx: FacilityTransaction,
  sessionId: string,
  draft: MoveDraft,
  now: Date,
): Promise<void> {
  const session = await lockChangeableSession(tx, sessionId, now);
  const { timeZone } = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
  const spaces = await listChoosableSpaces(tx);
  const checked = checkMove(draft, {
    timeZone,
    now,
    choosableSpaceIds: spaces.map((space) => space.id),
  });
  if ("problems" in checked) throw new SessionChangeError(checked.problems);
  const booking = { ...checked.target, coachIds: session.coachIds };
  const conflicts = bookingConflicts(booking, await otherBookings(tx, [booking], [session.id]));
  if (conflicts.length > 0) throw new SessionChangeError(conflicts);
  const before = await membersOf(tx, {
    groupId: session.groupId,
    localDate: toLocalDate(session.localDate),
  });
  const after = await membersOf(tx, {
    groupId: session.groupId,
    localDate: checked.target.localDate,
  });
  const staysOnList = new Set(after.map((member) => member.personId));
  if (before.some((member) => !staysOnList.has(member.personId))) {
    throw new SessionChangeError(["listChanged"]);
  }

  await tx.session.update({
    where: { id: session.id },
    data: {
      localDate: fromLocalDate(checked.target.localDate),
      startsAt: checked.target.startsAt,
      endsAt: checked.target.endsAt,
      spaceId: checked.target.spaceId,
      clockIssue: null,
      moved: true,
    },
  });
  await notifySessionMoved(tx, { sessionId: session.id, previousStartsAt: session.startsAt, now });
}

/** Group problems that mean the same for a session's coaches. */
const sameCoachProblems: readonly (GroupProblem & SessionProblem)[] = [
  "coachRequired",
  "coachInvalid",
  "coachTaken",
];

function asSessionProblems(problems: readonly GroupProblem[]): SessionProblem[] {
  const mapped = new Set<SessionProblem>();
  for (const problem of problems) {
    const same = sameCoachProblems.find((candidate) => candidate === problem);
    mapped.add(same ?? "groupChangeRefused");
  }
  return [...mapped];
}

export async function setSessionCoaches(
  tx: FacilityTransaction,
  sessionId: string,
  coachIds: readonly string[],
  permanent: boolean,
  now: Date,
): Promise<void> {
  const session = await lockChangeableSession(tx, sessionId, now);
  const unique = [...new Set(coachIds)];
  const facilityCoaches = await tx.facilityRole.findMany({
    where: { kind: "COACH" },
    select: { personId: true },
  });
  const problems = checkCoaches(
    unique,
    facilityCoaches.map((role) => role.personId),
  );
  if (problems.length > 0) throw new SessionChangeError(problems);

  if (permanent) {
    const group = await findGroup(tx, session.groupId, await facilityToday(tx, now));
    if (group === null) throw new SessionChangeError(["notFound"]);
    await tx.session.update({ where: { id: session.id }, data: { ownCoaches: false } });
    try {
      await updateGroup(
        tx,
        group.id,
        {
          name: group.name,
          description: group.description,
          capacity: group.capacity,
          levelId: group.level.id,
          enrollmentMode: group.enrollmentMode,
          coachIds: unique,
          weeklyTimes: group.weeklyTimes.map((time) => ({
            id: time.id,
            dayOfWeek: time.dayOfWeek,
            startMinute: time.startMinute,
            durationMinutes: time.durationMinutes,
            spaceId: time.spaceId,
          })),
        },
        now,
      );
      // updateGroup regenerates only when the coaches changed; this session
      // may have had its own coaches while the group's stayed the same.
      await syncGroupSessions(tx, group.id, now, "refuse");
    } catch (error) {
      if (error instanceof GroupChangeError) {
        throw new SessionChangeError(asSessionProblems(error.problems));
      }
      throw error;
    }
    return;
  }

  const booking = {
    startsAt: session.startsAt,
    endsAt: session.endsAt,
    spaceId: session.spaceId,
    coachIds: unique,
  };
  const conflicts = bookingConflicts(booking, await otherBookings(tx, [booking], [session.id]));
  if (conflicts.length > 0) throw new SessionChangeError(conflicts);

  await deferDoubleBookingChecks(tx);
  await tx.session.update({ where: { id: session.id }, data: { ownCoaches: true } });
  await tx.sessionCoach.deleteMany({ where: { sessionId: session.id } });
  await tx.sessionCoach.createMany({
    data: unique.map((personId) => ({
      sessionId: session.id,
      personId,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      cancelled: false,
    })),
  });
}

export async function setSessionCapacity(
  tx: FacilityTransaction,
  sessionId: string,
  capacity: number,
  now: Date,
): Promise<void> {
  const session = await lockChangeableSession(tx, sessionId, now);
  await lockGroup(tx, session.groupId);
  const list = await placesOf(tx, {
    id: session.id,
    groupId: session.groupId,
    localDate: toLocalDate(session.localDate),
  });
  const problems = checkCapacity(capacity, list.length);
  if (problems.length > 0) throw new SessionChangeError(problems);
  await tx.session.update({
    where: { id: session.id },
    data: { capacity, ownCapacity: true },
  });
}

export async function cancelSession(
  tx: FacilityTransaction,
  sessionId: string,
  now: Date,
  creditMembers = false,
): Promise<void> {
  const session = await lockChangeableSession(tx, sessionId, now);
  const localDate = toLocalDate(session.localDate);
  const memberIds = (await membersOf(tx, { groupId: session.groupId, localDate })).map(
    (member) => member.personId,
  );
  await notifySessionCancelled(tx, { sessionId: session.id, now });
  await tx.session.update({
    where: { id: session.id },
    data: { cancelled: true, cancelledAt: now },
  });
  await releaseSessionPlaces(tx, { sessionIds: [session.id], now });
  if (creditMembers) {
    await giveCancellationCredits(tx, { sessionId: session.id, memberIds, localDate, now });
  }
}
