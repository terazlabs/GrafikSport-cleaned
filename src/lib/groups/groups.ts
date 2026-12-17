import type { GroupEnrollmentMode } from "@/generated/prisma/enums";
import type { LocalizedText } from "@/lib/content/localized-text";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { notifyGroupEnded, notifyGroupTimeChanged } from "@/lib/notifications/notification-changes";
import { listChoosableSpaces } from "@/lib/spaces/spaces";

import {
  checkGroupDraft,
  checkLevelChange,
  endsOnWhenGroupEnds,
  GroupChangeError,
  type GroupContext,
  type GroupDraft,
} from "./group-rules";
import {
  announceScheduleChange,
  type GroupScheduleListener,
  groupScheduleListeners,
} from "./group-schedule";
import { addDays, fromLocalDate, type LocalDate, localDateIn, toLocalDate } from "./local-date";
import { compareSlots, type IsoDayOfWeek, isIsoDayOfWeek, type WeeklySlot } from "./weekly-time";

/** One of a group's weekly times, with its space's name. */
export interface GroupWeeklyTime extends WeeklySlot {
  readonly id: string;
  readonly spaceId: string;
  readonly spaceName: string;
}

/** One of a group's coaches. */
export interface GroupCoach {
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
}

/** A group as the screens (and the sessions task) see it. */
export interface Group {
  readonly id: string;
  readonly name: LocalizedText;
  readonly description: LocalizedText | null;
  readonly capacity: number;
  readonly level: { readonly id: string; readonly name: LocalizedText };
  readonly enrollmentMode: GroupEnrollmentMode;
  /** When a coordinator ended it, or null while it runs. */
  readonly endedAt: Date | null;
  /** Through the week, by day and start. */
  readonly weeklyTimes: readonly GroupWeeklyTime[];
  /** By family name, then given name. */
  readonly coaches: readonly GroupCoach[];
  /** Members whose membership hasn't ended (see `isCurrentMembership`). */
  readonly currentMembers: number;
}

/** Someone who can be chosen as a coach: they hold the Coach role here. */
export type CoachChoice = GroupCoach;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids come from URLs and forms; one that can't be a uuid finds nothing. */
export function isUuid(value: string): boolean {
  return uuidPattern.test(value);
}

/** A group's own columns and level. Its lists are read after it (`withGroupLists`). */
const groupSelect = {
  id: true,
  namePl: true,
  nameEn: true,
  nameUk: true,
  descriptionPl: true,
  descriptionEn: true,
  descriptionUk: true,
  capacity: true,
  enrollmentMode: true,
  endedAt: true,
  level: { select: { id: true, namePl: true, nameEn: true, nameUk: true } },
} as const;

const weeklyTimeSelect = {
  groupId: true,
  id: true,
  dayOfWeek: true,
  startMinute: true,
  durationMinutes: true,
  spaceId: true,
  space: { select: { name: true } },
} as const;

const coachSelect = {
  groupId: true,
  role: { select: { person: { select: { id: true, givenName: true, familyName: true } } } },
} as const;

interface GroupBaseRow {
  id: string;
  namePl: string;
  nameEn: string | null;
  nameUk: string | null;
  descriptionPl: string | null;
  descriptionEn: string | null;
  descriptionUk: string | null;
  capacity: number;
  enrollmentMode: GroupEnrollmentMode;
  endedAt: Date | null;
  level: { id: string; namePl: string; nameEn: string | null; nameUk: string | null };
}

interface GroupRow extends GroupBaseRow {
  weeklyTimes: {
    groupId: string;
    id: string;
    dayOfWeek: number;
    startMinute: number;
    durationMinutes: number;
    spaceId: string;
    space: { name: string };
  }[];
  coaches: {
    groupId: string;
    role: { person: { id: string; givenName: string; familyName: string } };
  }[];
}

async function withGroupLists(
  tx: FacilityTransaction,
  rows: readonly GroupBaseRow[],
): Promise<GroupRow[]> {
  if (rows.length === 0) return [];
  const groupId = { in: rows.map((row) => row.id) };
  const weeklyTimes = await tx.groupWeeklyTime.findMany({
    where: { groupId },
    select: weeklyTimeSelect,
  });
  const coaches = await tx.groupCoach.findMany({ where: { groupId }, select: coachSelect });
  return rows.map((row) => ({
    ...row,
    weeklyTimes: weeklyTimes.filter((time) => time.groupId === row.id),
    coaches: coaches.filter((coach) => coach.groupId === row.id),
  }));
}

function dayOfWeek(value: number): IsoDayOfWeek {
  // The database's CHECK constraint keeps it in 1–7.
  if (!isIsoDayOfWeek(value))
    throw new Error(`Invalid day of week in the database: ${String(value)}.`);
  return value;
}

function compareCoaches(a: GroupCoach, b: GroupCoach): number {
  return (
    a.familyName.localeCompare(b.familyName, "pl") || a.givenName.localeCompare(b.givenName, "pl")
  );
}

function toGroup(row: GroupRow, currentMembers: number): Group {
  return {
    id: row.id,
    name: { pl: row.namePl, en: row.nameEn, uk: row.nameUk },
    description:
      row.descriptionPl === null
        ? null
        : { pl: row.descriptionPl, en: row.descriptionEn, uk: row.descriptionUk },
    capacity: row.capacity,
    level: {
      id: row.level.id,
      name: { pl: row.level.namePl, en: row.level.nameEn, uk: row.level.nameUk },
    },
    enrollmentMode: row.enrollmentMode,
    endedAt: row.endedAt,
    weeklyTimes: row.weeklyTimes
      .map((time) => ({
        id: time.id,
        dayOfWeek: dayOfWeek(time.dayOfWeek),
        startMinute: time.startMinute,
        durationMinutes: time.durationMinutes,
        spaceId: time.spaceId,
        spaceName: time.space.name,
      }))
      .sort(compareSlots),
    coaches: row.coaches
      .map(({ role: { person } }) => ({
        personId: person.id,
        givenName: person.givenName,
        familyName: person.familyName,
      }))
      .sort(compareCoaches),
    currentMembers,
  };
}

export async function facilityToday(tx: FacilityTransaction, now: Date): Promise<LocalDate> {
  const facility = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
  return localDateIn(facility.timeZone, now);
}

/**
 * Makes creating, changing and ending groups at the facility wait for each
 * other, so two coordinators can't both put a group in the same space at the
 * same time. Locks the facility row without blocking foreign keys to it, as
 * level changes do (src/lib/levels/levels.ts).
 */
export async function lockGroupSchedules(tx: FacilityTransaction): Promise<void> {
  await tx.$queryRaw`select id from facility where id = current_facility_id() for no key update`;
}

/**
 * Locks the group row until the transaction ends, and says whether it has
 * ended; null if there is no such group at the facility. Lock before
 * counting members or changing the group (see the module comment).
 */
export async function lockGroup(
  tx: FacilityTransaction,
  groupId: string,
): Promise<{ readonly endedAt: Date | null } | null> {
  if (!isUuid(groupId)) return null;
  const [row] = await tx.$queryRaw<{ ended_at: Date | null }[]>`
    select ended_at from "group" where id = ${groupId}::uuid for no key update`;
  return row === undefined ? null : { endedAt: row.ended_at };
}

function currentMembershipWhere(today: LocalDate) {
  return { OR: [{ endsOn: null }, { endsOn: { gt: fromLocalDate(today) } }] };
}

/**
 * How many people are current members of the group on `today` (the
 * facility's date): their membership hasn't ended, even if it starts or ends
 * at a later class. Lock the group first when the count decides anything.
 */
export async function countCurrentMembers(
  tx: FacilityTransaction,
  groupId: string,
  today: LocalDate,
): Promise<number> {
  if (!isUuid(groupId)) return 0;
  return tx.groupMembership.count({ where: { groupId, ...currentMembershipWhere(today) } });
}

async function currentMemberCounts(
  tx: FacilityTransaction,
  today: LocalDate,
): Promise<Map<string, number>> {
  const counts = await tx.groupMembership.groupBy({
    by: ["groupId"],
    where: currentMembershipWhere(today),
    _count: { _all: true },
  });
  return new Map(counts.map((count) => [count.groupId, count._count._all]));
}

/**
 * The facility's groups: running ones first, then ended ones, each by Polish
 * name. `today` is the facility's date, for the member counts.
 */
export async function listGroups(tx: FacilityTransaction, today: LocalDate): Promise<Group[]> {
  const rows = await withGroupLists(tx, await tx.group.findMany({ select: groupSelect }));
  const counts = await currentMemberCounts(tx, today);
  return rows
    .map((row) => toGroup(row, counts.get(row.id) ?? 0))
    .sort(
      (a, b) =>
        Number(a.endedAt !== null) - Number(b.endedAt !== null) ||
        a.name.pl.localeCompare(b.name.pl, "pl", { numeric: true }),
    );
}

/** One of the facility's groups, or null. */
export async function findGroup(
  tx: FacilityTransaction,
  groupId: string,
  today: LocalDate,
): Promise<Group | null> {
  if (!isUuid(groupId)) return null;
  const found = await tx.group.findUnique({ where: { id: groupId }, select: groupSelect });
  if (found === null) return null;
  const [row] = await withGroupLists(tx, [found]);
  return row === undefined ? null : toGroup(row, await countCurrentMembers(tx, groupId, today));
}

/** The person ids of a group's coaches (none for an unknown group). */
export async function groupCoachIds(tx: FacilityTransaction, groupId: string): Promise<string[]> {
  if (!isUuid(groupId)) return [];
  const coaches = await tx.groupCoach.findMany({ where: { groupId }, select: { personId: true } });
  return coaches.map((coach) => coach.personId);
}

/** People who can be chosen as coaches: everyone holding the Coach role here. */
export async function listCoachChoices(tx: FacilityTransaction): Promise<CoachChoice[]> {
  const roles = await tx.facilityRole.findMany({
    where: { kind: "COACH" },
    select: { person: { select: { id: true, givenName: true, familyName: true } } },
  });
  return roles
    .map(({ person }) => ({
      personId: person.id,
      givenName: person.givenName,
      familyName: person.familyName,
    }))
    .sort(compareCoaches);
}

/** What `checkGroupDraft` needs, for a new group (null) or an existing one. */
async function groupContext(
  tx: FacilityTransaction,
  groupId: string | null,
  today: LocalDate,
): Promise<GroupContext> {
  // One query at a time: they share the transaction's connection.
  const levels = await tx.proficiencyLevel.findMany({ select: { id: true } });
  const spaces = await listChoosableSpaces(tx);
  const coaches = await tx.facilityRole.findMany({
    where: { kind: "COACH" },
    select: { personId: true },
  });
  const others = await tx.groupWeeklyTime.findMany({
    where: { group: { endedAt: null, ...(groupId !== null && { id: { not: groupId } }) } },
    select: {
      dayOfWeek: true,
      startMinute: true,
      durationMinutes: true,
      spaceId: true,
      group: { select: { coaches: { select: { personId: true } } } },
    },
  });
  const ownTimes =
    groupId === null
      ? []
      : await tx.groupWeeklyTime.findMany({ where: { groupId }, select: { id: true } });
  const currentMembers = groupId === null ? 0 : await countCurrentMembers(tx, groupId, today);
  return {
    levelIds: levels.map((level) => level.id),
    choosableSpaceIds: spaces.map((space) => space.id),
    coachIds: coaches.map((coach) => coach.personId),
    otherGroupTimes: others.map((time) => ({
      dayOfWeek: dayOfWeek(time.dayOfWeek),
      startMinute: time.startMinute,
      durationMinutes: time.durationMinutes,
      spaceId: time.spaceId,
      coachIds: time.group.coaches.map((coach) => coach.personId),
    })),
    currentMembers,
    weeklyTimeIds: ownTimes.map((time) => time.id),
  };
}

function groupColumns(draft: GroupDraft) {
  return {
    namePl: draft.name.pl,
    nameEn: draft.name.en,
    nameUk: draft.name.uk,
    descriptionPl: draft.description?.pl ?? null,
    descriptionEn: draft.description?.en ?? null,
    descriptionUk: draft.description?.uk ?? null,
    capacity: draft.capacity,
    levelId: draft.levelId,
    enrollmentMode: draft.enrollmentMode,
  };
}

function slotColumns(time: GroupDraft["weeklyTimes"][number]) {
  return {
    dayOfWeek: time.dayOfWeek,
    startMinute: time.startMinute,
    durationMinutes: time.durationMinutes,
    spaceId: time.spaceId,
  };
}

/**
 * Creates a group with its coaches and weekly times, if the draft keeps
 * every rule (`checkGroupDraft`); otherwise throws `GroupChangeError` and
 * writes nothing. Tells the schedule listeners ("created") before returning.
 */
export async function createGroup(
  tx: FacilityTransaction,
  draft: GroupDraft,
  now: Date,
  listeners: readonly GroupScheduleListener[] = groupScheduleListeners,
): Promise<{ readonly groupId: string }> {
  await lockGroupSchedules(tx);
  const problems = checkGroupDraft(
    draft,
    await groupContext(tx, null, await facilityToday(tx, now)),
  );
  if (problems.length > 0) throw new GroupChangeError(problems);

  const { id: groupId } = await tx.group.create({
    data: groupColumns(draft),
    select: { id: true },
  });
  await tx.groupCoach.createMany({
    data: draft.coachIds.map((personId) => ({ groupId, personId })),
  });
  await tx.groupWeeklyTime.createMany({
    data: draft.weeklyTimes.map((time) => ({ groupId, ...slotColumns(time) })),
  });
  await announceScheduleChange(tx, listeners, groupId, { kind: "created" }, now);
  return { groupId };
}

export async function updateGroup(
  tx: FacilityTransaction,
  groupId: string,
  draft: GroupDraft,
  now: Date,
  listeners: readonly GroupScheduleListener[] = groupScheduleListeners,
): Promise<void> {
  await lockGroupSchedules(tx);
  const locked = await lockGroup(tx, groupId);
  if (locked === null) throw new GroupChangeError(["notFound"]);
  if (locked.endedAt !== null) throw new GroupChangeError(["ended"]);

  // The lists are read one after another (see `withGroupLists`).
  const before = await tx.group.findUniqueOrThrow({
    where: { id: groupId },
    select: { capacity: true },
  });
  const beforeCoaches = await tx.groupCoach.findMany({
    where: { groupId },
    select: { personId: true },
  });
  const beforeTimes = await tx.groupWeeklyTime.findMany({
    where: { groupId },
    select: { id: true, dayOfWeek: true, startMinute: true, durationMinutes: true, spaceId: true },
  });
  const problems = checkGroupDraft(
    draft,
    await groupContext(tx, groupId, await facilityToday(tx, now)),
  );
  if (problems.length > 0) throw new GroupChangeError(problems);

  await tx.group.update({ where: { id: groupId }, data: groupColumns(draft) });

  const coachesBefore = beforeCoaches.map((coach) => coach.personId);
  const removedCoaches = coachesBefore.filter((id) => !draft.coachIds.includes(id));
  const addedCoaches = draft.coachIds.filter((id) => !coachesBefore.includes(id));
  if (removedCoaches.length > 0) {
    await tx.groupCoach.deleteMany({ where: { groupId, personId: { in: removedCoaches } } });
  }
  if (addedCoaches.length > 0) {
    await tx.groupCoach.createMany({
      data: addedCoaches.map((personId) => ({ groupId, personId })),
    });
  }

  const kept = new Set(draft.weeklyTimes.flatMap((time) => (time.id === null ? [] : [time.id])));
  const removedTimes = beforeTimes.filter((time) => !kept.has(time.id));
  if (removedTimes.length > 0) {
    await tx.groupWeeklyTime.deleteMany({
      where: { id: { in: removedTimes.map((time) => time.id) } },
    });
  }
  let timesChanged = removedTimes.length > 0;
  for (const time of draft.weeklyTimes) {
    if (time.id === null) {
      await tx.groupWeeklyTime.create({ data: { groupId, ...slotColumns(time) } });
      timesChanged = true;
      continue;
    }
    const old = beforeTimes.find((candidate) => candidate.id === time.id);
    const columns = slotColumns(time);
    if (
      old !== undefined &&
      old.dayOfWeek === columns.dayOfWeek &&
      old.startMinute === columns.startMinute &&
      old.durationMinutes === columns.durationMinutes &&
      old.spaceId === columns.spaceId
    ) {
      continue;
    }
    await tx.groupWeeklyTime.update({ where: { id: time.id }, data: columns });
    timesChanged = true;
  }

  if (timesChanged) await notifyGroupTimeChanged(tx, { groupId, now });

  const change = {
    kind: "changed",
    weeklyTimes: timesChanged,
    coaches: removedCoaches.length > 0 || addedCoaches.length > 0,
    capacity: before.capacity !== draft.capacity,
  } as const;
  if (change.weeklyTimes || change.coaches || change.capacity) {
    await announceScheduleChange(tx, listeners, groupId, change, now);
  }
}

export async function setGroupLevel(
  tx: FacilityTransaction,
  groupId: string,
  levelId: string,
): Promise<void> {
  const locked = await lockGroup(tx, groupId);
  if (locked === null) throw new GroupChangeError(["notFound"]);
  if (locked.endedAt !== null) throw new GroupChangeError(["ended"]);
  const levels = await tx.proficiencyLevel.findMany({ select: { id: true } });
  const problems = checkLevelChange(
    levelId,
    levels.map((level) => level.id),
  );
  if (problems.length > 0) throw new GroupChangeError(problems);
  await tx.group.update({ where: { id: groupId }, data: { levelId } });
}

export async function endGroup(
  tx: FacilityTransaction,
  groupId: string,
  now: Date,
  listeners: readonly GroupScheduleListener[] = groupScheduleListeners,
): Promise<void> {
  await lockGroupSchedules(tx);
  const locked = await lockGroup(tx, groupId);
  if (locked === null) throw new GroupChangeError(["notFound"]);
  if (locked.endedAt !== null) return;

  const today = await facilityToday(tx, now);
  // Before the change: its roll is the one that held until now.
  await notifyGroupEnded(tx, { groupId, now });
  await tx.group.update({ where: { id: groupId }, data: { endedAt: now } });
  const memberships = await tx.groupMembership.findMany({
    where: {
      groupId,
      OR: [{ endsOn: null }, { endsOn: { gt: fromLocalDate(addDays(today, 1)) } }],
    },
    select: { id: true, startsOn: true, endsOn: true },
  });
  for (const membership of memberships) {
    const endsOn = endsOnWhenGroupEnds(
      {
        startsOn: toLocalDate(membership.startsOn),
        endsOn: membership.endsOn === null ? null : toLocalDate(membership.endsOn),
      },
      today,
    );
    if (endsOn === null) continue;
    await tx.groupMembership.update({
      where: { id: membership.id },
      data: { endsOn: fromLocalDate(endsOn) },
    });
  }
  await announceScheduleChange(tx, listeners, groupId, { kind: "ended" }, now);
}

/**
 * The running groups a person coaches at the facility, by id. For the team
 * screen: someone's Coach role can't be removed while they coach a running
 * group (the group_coach foreign key refuses it).
 */
export async function runningGroupsCoachedBy(
  tx: FacilityTransaction,
  personId: string,
): Promise<string[]> {
  if (!isUuid(personId)) return [];
  const rows = await tx.groupCoach.findMany({
    where: { personId, group: { endedAt: null } },
    select: { groupId: true },
  });
  return rows.map((row) => row.groupId);
}

/**
 * Takes the person off the coach lists of ended groups, so their Coach role
 * can be removed (an ended group's sessions keep their own coaches).
 */
export async function releaseEndedGroupCoaching(
  tx: FacilityTransaction,
  personId: string,
): Promise<void> {
  if (!isUuid(personId)) return;
  await tx.groupCoach.deleteMany({ where: { personId, group: { endedAt: { not: null } } } });
}
