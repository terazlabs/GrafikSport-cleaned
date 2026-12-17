import type { GroupEnrollmentMode, PrismaClient } from "@/generated/prisma/client";
import { withFacility } from "@/lib/db/facility-scope";
import { fromLocalDate, type LocalDate } from "@/lib/groups/local-date";
import type { IsoDayOfWeek } from "@/lib/groups/weekly-time";

import { addRole, createPerson } from "./facility-data";
import { createSpace } from "./space-data";

export interface TestWeeklyTime {
  readonly dayOfWeek: IsoDayOfWeek;
  /** Minutes after midnight; defaults to 18:00. */
  readonly startMinute?: number;
  /** Defaults to 60. */
  readonly durationMinutes?: number;
  /** Defaults to a new space. */
  readonly spaceId?: string;
}

export interface TestGroupOptions {
  readonly name?: string;
  /** Defaults to the facility's first level. */
  readonly levelId?: string;
  /** Defaults to 12. */
  readonly capacity?: number;
  readonly enrollmentMode?: GroupEnrollmentMode;
  /** People already holding the Coach role; defaults to one new coach. */
  readonly coachIds?: readonly string[];
  /** Defaults to Tuesday 18:00 for an hour, in a new space. */
  readonly weeklyTimes?: readonly TestWeeklyTime[];
  readonly ended?: boolean;
}

export interface TestGroup {
  readonly groupId: string;
  readonly levelId: string;
  readonly coachIds: readonly string[];
  readonly spaceIds: readonly string[];
}

/** A coach at the facility: a new person with the Coach role. */
export async function createCoach(
  db: PrismaClient,
  facilityId: string,
  givenName = "Coach",
): Promise<string> {
  const personId = await createPerson(db, givenName);
  await addRole(db, facilityId, personId, "COACH");
  return personId;
}

/** A group with its coaches and weekly times. */
export async function createGroup(
  db: PrismaClient,
  facilityId: string,
  options: TestGroupOptions = {},
): Promise<TestGroup> {
  const coachIds = options.coachIds ?? [await createCoach(db, facilityId)];
  const weeklyTimes: Required<TestWeeklyTime>[] = [];
  for (const time of options.weeklyTimes ?? [{ dayOfWeek: 2 as const }]) {
    weeklyTimes.push({
      dayOfWeek: time.dayOfWeek,
      startMinute: time.startMinute ?? 18 * 60,
      durationMinutes: time.durationMinutes ?? 60,
      spaceId: time.spaceId ?? (await createSpace(db, facilityId)),
    });
  }

  return withFacility(db, facilityId, async (tx) => {
    const levelId =
      options.levelId ??
      (await tx.proficiencyLevel.findFirstOrThrow({ orderBy: { position: "asc" } })).id;
    const { id: groupId } = await tx.group.create({
      data: {
        namePl: options.name ?? "Grupa testowa",
        capacity: options.capacity ?? 12,
        levelId,
        enrollmentMode: options.enrollmentMode ?? "MEMBERS",
        endedAt: options.ended === true ? new Date("2026-11-30T10:00:00Z") : null,
      },
    });
    await tx.groupCoach.createMany({ data: coachIds.map((personId) => ({ groupId, personId })) });
    await tx.groupWeeklyTime.createMany({
      data: weeklyTimes.map((time) => ({ groupId, ...time })),
    });
    return {
      groupId,
      levelId,
      coachIds,
      spaceIds: weeklyTimes.map((time) => time.spaceId),
    };
  });
}

export interface TestMembershipOptions {
  readonly groupId: string;
  /** Defaults to a new person with the Member role. */
  readonly personId?: string;
  /** The date of the first class it covers; defaults to 2026-12-01. */
  readonly startsOn?: LocalDate;
  /** The date of the first class it no longer covers; defaults to null (open). */
  readonly endsOn?: LocalDate | null;
}

/**
 * A group membership, for the sessions and requests-to-join tasks' tests
 * too. Returns its id and the member's person id.
 */
export async function createMembership(
  db: PrismaClient,
  facilityId: string,
  options: TestMembershipOptions,
): Promise<{ readonly membershipId: string; readonly personId: string }> {
  let personId = options.personId;
  if (personId === undefined) {
    personId = await createPerson(db, "Member");
    await addRole(db, facilityId, personId, "MEMBER");
  }
  const member = personId;
  const membership = await withFacility(db, facilityId, (tx) =>
    tx.groupMembership.create({
      data: {
        groupId: options.groupId,
        personId: member,
        startsOn: fromLocalDate(options.startsOn ?? "2026-12-01"),
        endsOn:
          options.endsOn === undefined || options.endsOn === null
            ? null
            : fromLocalDate(options.endsOn),
      },
    }),
  );
  return { membershipId: membership.id, personId: member };
}
