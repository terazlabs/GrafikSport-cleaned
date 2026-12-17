import type { LocalizedText } from "@/lib/content/localized-text";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { facilityToday, groupCoachIds, isUuid } from "@/lib/groups/groups";
import { addDays, fromLocalDate, type LocalDate, toLocalDate } from "@/lib/groups/local-date";
import { memberMakeUps, type MemberMakeUps } from "@/lib/make-ups/make-up-credits";
import { monthOf } from "@/lib/make-ups/make-up-rules";
import { membersOf, type PlacePerson, placeCount } from "@/lib/sessions/session-places";
import { type FacilityActor, mayActAsCoach } from "@/lib/team/permissions";

import {
  type AbsentFact,
  type AttendeeFact,
  isSubstituteCoach,
  noticeableLaterClasses,
  type LaterClass,
  placesTaken,
  splitAttendance,
} from "./today-rules";

/** How many days ahead a coach may give a notice for a member's later classes. */
export const laterClassWindowDays = 28;

/** A class on the coach's list for today. */
export interface TodayLine {
  readonly sessionId: string;
  readonly groupName: LocalizedText;
  readonly levelName: LocalizedText;
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly spaceName: string;
  readonly capacity: number;
  readonly taken: number;
  readonly cancelled: boolean;
  readonly moved: boolean;
  /** The coach shown is a substitute for this class. */
  readonly substitute: boolean;
}

/** A request to join waiting for a decision, for this class or for its group. */
export interface TodayRequest {
  readonly requestId: string;
  /** "session": the request is for this class; "group": to join the group. */
  readonly scope: "session" | "group";
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly createdAt: Date;
}

/** One class with who is coming, who has a notice, and the requests waiting. */
export interface TodaySession {
  readonly sessionId: string;
  /** The facility's time zone: the class's times are shown in it. */
  readonly timeZone: string;
  readonly groupId: string;
  readonly groupName: LocalizedText;
  readonly levelName: LocalizedText;
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly spaceName: string;
  readonly capacity: number;
  /** Places taken: everyone listed, less the in-time notices (late ones keep theirs). */
  readonly taken: number;
  readonly open: number;
  readonly overCapacity: boolean;
  readonly cancelled: boolean;
  readonly moved: boolean;
  readonly coachesChanged: boolean;
  readonly groupEnded: boolean;
  readonly coaches: readonly PlacePerson[];
  readonly substitute: boolean;
  readonly coming: readonly AttendeeFact[];
  readonly absent: readonly AbsentFact[];
  /** Whether the signed-in person decides requests and gives notices (a group coach or a coordinator). */
  readonly manages: boolean;
  /** Requests waiting for a decision; empty unless the person manages the group. */
  readonly requests: readonly TodayRequest[];
}

/** One person on a class, for their details page. */
export interface TodayPerson {
  /** The class the person is shown for, and what the coach may do there. */
  readonly session: {
    readonly sessionId: string;
    readonly timeZone: string;
    readonly groupName: LocalizedText;
    readonly startsAt: Date;
    readonly cancelled: boolean;
    readonly started: boolean;
    readonly manages: boolean;
  };
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
  /** Their place in the class, if they have one. */
  readonly kind: AttendeeFact["kind"] | null;
  /** Absences and unused credits for the month, when the person may see them. */
  readonly counts: MemberMakeUps | null;
  /** An active late notice for this class, with no credit given for it yet. */
  readonly lateNoticeId: string | null;
  /** Later classes of the group they can be given a notice for. */
  readonly laterClasses: readonly { readonly sessionId: string; readonly localDate: LocalDate }[];
}

const sessionSelect = {
  id: true,
  groupId: true,
  localDate: true,
  startsAt: true,
  endsAt: true,
  capacity: true,
  cancelled: true,
  moved: true,
  ownCoaches: true,
  group: {
    select: {
      namePl: true,
      nameEn: true,
      nameUk: true,
      endedAt: true,
      level: { select: { namePl: true, nameEn: true, nameUk: true } },
    },
  },
  space: { select: { name: true } },
} as const;

function textOf(row: {
  readonly namePl: string;
  readonly nameEn: string | null;
  readonly nameUk: string | null;
}): LocalizedText {
  return { pl: row.namePl, en: row.nameEn, uk: row.nameUk };
}

function byName(a: PlacePerson, b: PlacePerson): number {
  return (
    a.familyName.localeCompare(b.familyName, "pl") || a.givenName.localeCompare(b.givenName, "pl")
  );
}

/** The session's coaches by session id, read in one query apart from the sessions (no nested to-many reads). */
async function coachesBySession(
  tx: FacilityTransaction,
  sessionIds: readonly string[],
): Promise<Map<string, PlacePerson[]>> {
  const rows = await tx.sessionCoach.findMany({
    where: { sessionId: { in: [...sessionIds] } },
    select: {
      sessionId: true,
      person: { select: { id: true, givenName: true, familyName: true } },
    },
  });
  const bySession = new Map<string, PlacePerson[]>();
  for (const row of rows) {
    const list = bySession.get(row.sessionId) ?? [];
    list.push({
      personId: row.person.id,
      givenName: row.person.givenName,
      familyName: row.person.familyName,
    });
    bySession.set(row.sessionId, list.sort(byName));
  }
  return bySession;
}

/** The person ids of each group's coaches, for the groups given. */
async function coachesOfGroups(
  tx: FacilityTransaction,
  groupIds: readonly string[],
): Promise<Map<string, string[]>> {
  const rows = await tx.groupCoach.findMany({
    where: { groupId: { in: [...groupIds] } },
    select: { groupId: true, personId: true },
  });
  const byGroup = new Map<string, string[]>();
  for (const row of rows) {
    const list = byGroup.get(row.groupId) ?? [];
    list.push(row.personId);
    byGroup.set(row.groupId, list);
  }
  return byGroup;
}

/** Whether the actor may see a class on the today screen: its coach, its group's coach, or a coordinator. */
function mayOpen(
  actor: FacilityActor,
  groupCoaches: readonly string[],
  sessionCoaches: readonly string[],
): boolean {
  return mayActAsCoach(actor, groupCoaches) || sessionCoaches.includes(actor.personId);
}

/**
 * The classes today the person may open: all of them for a coordinator, and
 * otherwise those they coach, or whose group they coach. Cancelled classes stay
 * on the list, marked, as the schedule keeps them.
 */
export async function todayList(
  tx: FacilityTransaction,
  actor: FacilityActor,
  now: Date,
): Promise<{
  readonly today: LocalDate;
  readonly timeZone: string;
  readonly sessions: TodayLine[];
}> {
  const today = await facilityToday(tx, now);
  const { timeZone } = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
  const rows = await tx.session.findMany({
    where: { localDate: fromLocalDate(today) },
    select: sessionSelect,
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  const sessionCoaches = await coachesBySession(
    tx,
    rows.map((row) => row.id),
  );
  const groupCoaches = await coachesOfGroups(tx, [...new Set(rows.map((row) => row.groupId))]);
  const sessions: TodayLine[] = [];
  for (const row of rows) {
    const coaches = (sessionCoaches.get(row.id) ?? []).map((coach) => coach.personId);
    const groupCoachIds = groupCoaches.get(row.groupId) ?? [];
    if (!actor.roles.includes("COORDINATOR") && !mayOpen(actor, groupCoachIds, coaches)) continue;
    sessions.push({
      sessionId: row.id,
      groupName: textOf(row.group),
      levelName: textOf(row.group.level),
      localDate: toLocalDate(row.localDate),
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      spaceName: row.space.name,
      capacity: row.capacity,
      taken: (await placeCount(tx, { ...row, localDate: toLocalDate(row.localDate) })).taken,
      cancelled: row.cancelled,
      moved: row.moved,
      substitute: isSubstituteCoach({
        personId: actor.personId,
        sessionCoachIds: coaches,
        groupCoachIds,
      }),
    });
  }
  return { today, timeZone, sessions };
}

/**
 * One class for the coach, with who is coming, who has a notice and the
 * requests waiting. Null for a class that isn't at the facility or that the
 * person may not open (the caller shows "not found").
 */
export async function todaySession(
  tx: FacilityTransaction,
  actor: FacilityActor,
  sessionId: string,
): Promise<TodaySession | null> {
  if (!isUuid(sessionId)) return null;
  const row = await tx.session.findUnique({ where: { id: sessionId }, select: sessionSelect });
  if (row === null) return null;
  const sessionCoaches = (await coachesBySession(tx, [row.id])).get(row.id) ?? [];
  const groupCoachIdList = await groupCoachIds(tx, row.groupId);
  const coachIds = sessionCoaches.map((coach) => coach.personId);
  if (!actor.roles.includes("COORDINATOR") && !mayOpen(actor, groupCoachIdList, coachIds))
    return null;

  const manages = mayActAsCoach(actor, groupCoachIdList);
  const members = await membersOf(tx, {
    groupId: row.groupId,
    localDate: toLocalDate(row.localDate),
  });
  const enrolments = await tx.sessionEnrolment.findMany({
    where: { sessionId: row.id, cancelledAt: null },
    select: {
      kind: true,
      person: { select: { id: true, givenName: true, familyName: true } },
    },
  });
  const notices = await tx.absenceNotice.findMany({
    where: { sessionId: row.id, status: "ACTIVE" },
    orderBy: [{ givenAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      personId: true,
      inTime: true,
      person: { select: { givenName: true, familyName: true } },
    },
  });
  const names = new Map<string, { givenName: string; familyName: string }>();
  for (const member of members) names.set(member.personId, member);
  for (const place of enrolments) names.set(place.person.id, place.person);
  for (const notice of notices) names.set(notice.personId, notice.person);

  // Drop-ins and make-ups are listed with their badge; a make-up place is booked by a credit.
  const enrolled = enrolments.map((place) => ({
    personId: place.person.id,
    givenName: place.person.givenName,
    familyName: place.person.familyName,
    makeUp: place.kind === "MAKE_UP",
  }));
  const split = splitAttendance({
    members,
    enrolments: enrolled,
    notices: notices.map((notice) => ({
      noticeId: notice.id,
      personId: notice.personId,
      inTime: notice.inTime,
    })),
    names,
  });
  const coming = split.coming;
  const inTimeNotices = split.absent.filter((notice) => notice.inTime).length;
  const taken = placesTaken({ listed: coming.length + split.absent.length, inTimeNotices });
  const requests = manages ? await waitingRequests(tx, row.id, row.groupId) : [];

  const { timeZone } = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
  return {
    sessionId: row.id,
    timeZone,
    groupId: row.groupId,
    groupName: textOf(row.group),
    levelName: textOf(row.group.level),
    localDate: toLocalDate(row.localDate),
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    spaceName: row.space.name,
    capacity: row.capacity,
    taken,
    open: row.capacity - taken,
    overCapacity: taken > row.capacity,
    cancelled: row.cancelled,
    moved: row.moved,
    coachesChanged: row.ownCoaches,
    groupEnded: row.group.endedAt !== null,
    coaches: sessionCoaches,
    substitute: isSubstituteCoach({
      personId: actor.personId,
      sessionCoachIds: coachIds,
      groupCoachIds: groupCoachIdList,
    }),
    coming,
    absent: split.absent,
    manages,
    requests,
  };
}

/** The requests waiting for this class and for its group, earliest first. */
async function waitingRequests(
  tx: FacilityTransaction,
  sessionId: string,
  groupId: string,
): Promise<TodayRequest[]> {
  const rows = await tx.joinRequest.findMany({
    where: {
      status: "WAITING",
      OR: [{ sessionId }, { groupId, sessionId: null }],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      sessionId: true,
      personId: true,
      createdAt: true,
      person: { select: { givenName: true, familyName: true } },
    },
  });
  return rows.map((row) => ({
    requestId: row.id,
    scope: row.sessionId === null ? "group" : "session",
    personId: row.personId,
    givenName: row.person.givenName,
    familyName: row.person.familyName,
    createdAt: row.createdAt,
  }));
}

/**
 * A person on a class, for the coach's details page: their place, their counts
 * for the month (when the person may see them), a late notice for this class
 * with no credit yet, and the group's later classes they can be given a notice
 * for. Null when the class isn't open to the person or the person isn't on it.
 */
export async function todayPerson(
  tx: FacilityTransaction,
  actor: FacilityActor,
  input: { readonly sessionId: string; readonly personId: string; readonly now: Date },
): Promise<TodayPerson | null> {
  const session = await todaySession(tx, actor, input.sessionId);
  if (session === null || !isUuid(input.personId)) return null;

  const person = await tx.person.findUnique({
    where: { id: input.personId },
    select: { givenName: true, familyName: true },
  });
  if (person === null) return null;
  const listed = (
    await membersOf(tx, { groupId: session.groupId, localDate: session.localDate })
  ).some((member) => member.personId === input.personId);
  const place = await tx.sessionEnrolment.findFirst({
    where: { sessionId: session.sessionId, personId: input.personId, cancelledAt: null },
    select: { kind: true },
  });
  const notice = await tx.absenceNotice.findFirst({
    where: { sessionId: session.sessionId, personId: input.personId, status: "ACTIVE" },
    select: { id: true, inTime: true },
  });
  if (!listed && place === null && notice === null) return null;

  const today = await facilityToday(tx, input.now);
  const counts = await memberMakeUps(tx, {
    personId: input.personId,
    actor,
    month: monthOf(today),
    now: input.now,
  });
  const credit =
    notice === null || notice.inTime
      ? null
      : await tx.makeUpCredit.findFirst({
          where: { absenceNoticeId: notice.id },
          select: { id: true },
        });

  const laterClasses: LaterClass[] = [];
  if (session.manages) {
    const until = fromLocalDate(addDays(session.localDate, laterClassWindowDays));
    const later = await tx.session.findMany({
      where: {
        groupId: session.groupId,
        localDate: { gte: fromLocalDate(session.localDate), lt: until },
      },
      select: { id: true, localDate: true, startsAt: true, cancelled: true },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    });
    for (const candidate of later) {
      const members = await membersOf(tx, {
        groupId: session.groupId,
        localDate: toLocalDate(candidate.localDate),
      });
      const noticed = await tx.absenceNotice.count({
        where: { sessionId: candidate.id, personId: input.personId, status: "ACTIVE" },
      });
      laterClasses.push({
        sessionId: candidate.id,
        localDate: toLocalDate(candidate.localDate),
        startsAt: candidate.startsAt,
        cancelled: candidate.cancelled,
        onList: members.some((member) => member.personId === input.personId),
        noticed: noticed > 0,
      });
    }
  }

  return {
    session: {
      sessionId: session.sessionId,
      timeZone: session.timeZone,
      groupName: session.groupName,
      startsAt: session.startsAt,
      cancelled: session.cancelled,
      started: session.startsAt.getTime() <= input.now.getTime(),
      manages: session.manages,
    },
    personId: input.personId,
    givenName: person.givenName,
    familyName: person.familyName,
    kind:
      place === null ? (listed ? "member" : null) : place.kind === "MAKE_UP" ? "makeUp" : "dropIn",
    counts,
    lateNoticeId:
      notice !== null && !notice.inTime && credit === null && session.manages ? notice.id : null,
    laterClasses: session.manages
      ? noticeableLaterClasses(laterClasses, {
          now: input.now,
          exceptSessionId: session.sessionId,
        }).map((candidate) => ({ sessionId: candidate.sessionId, localDate: candidate.localDate }))
      : [],
  };
}
