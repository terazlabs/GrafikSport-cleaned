import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import {
  createCoach,
  createGroup as buildGroup,
  createMembership,
} from "@/__test-utils__/group-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { createDatabaseClient } from "@/lib/db/client";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";
import { countLevelUse, listLevels, removeLevel } from "@/lib/levels/levels";
import { setTeamRoles, TeamChangeRefusedError } from "@/lib/team/team";

import { GroupChangeError, type GroupDraft, type GroupProblem } from "./group-rules";
import {
  type GroupScheduleChange,
  type GroupScheduleListener,
  groupScheduleListeners,
} from "./group-schedule";
import {
  countCurrentMembers,
  createGroup,
  endGroup,
  findGroup,
  listCoachChoices,
  listGroups,
  lockGroup,
  setGroupLevel,
  updateGroup,
} from "./groups";
import { fromLocalDate } from "./local-date";

// 12:00 UTC on Monday 30 November 2026 is 13:00 in Warsaw: "today" is the 30th.
const now = new Date("2026-11-30T12:00:00Z");
const today = "2026-11-30";
const rowLevelSecurityViolation = /row-level security/;

async function problemsOf(work: Promise<unknown>): Promise<readonly GroupProblem[] | "succeeded"> {
  try {
    await work;
    return "succeeded";
  } catch (error) {
    if (error instanceof GroupChangeError) return error.problems;
    throw error;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Records what listeners are told, like the sessions task's generator will be. */
function recordingListener(): GroupScheduleListener & { changes: GroupScheduleChange[] } {
  const changes: GroupScheduleChange[] = [];
  return {
    name: "recorder",
    changes,
    groupChanged(_tx, _groupId, change) {
      changes.push(change);
      return Promise.resolve();
    },
  };
}

describe("groups", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  const inFacility = <T>(facilityId: string, work: (tx: FacilityTransaction) => Promise<T>) =>
    withFacility(db, facilityId, work);

  /** A facility with its default levels, two coaches and two courts. */
  async function facilityWithTeam() {
    const facilityId = await createFacility(db, "Klub Tenisowy");
    const levels = await inFacility(facilityId, listLevels);
    const coachA = await createCoach(db, facilityId, "Anna");
    const coachB = await createCoach(db, facilityId, "Bartek");
    const court1 = await createSpace(db, facilityId, { name: "Kort 1" });
    const court2 = await createSpace(db, facilityId, { name: "Kort 2" });
    const levelIds = levels.map((level) => level.id);
    const [entry, medium] = levelIds;
    if (entry === undefined || medium === undefined) throw new Error("Missing default levels.");
    return { facilityId, entry, medium, coachA, coachB, court1, court2 };
  }

  type Setup = Awaited<ReturnType<typeof facilityWithTeam>>;

  /** "Junior tennis, Tue & Thu 18:00" on court 1 with coach A. */
  function juniorTennis(setup: Setup, change: Partial<GroupDraft> = {}): GroupDraft {
    return {
      name: { pl: "Tenis juniorzy", en: "Junior tennis", uk: null },
      description: null,
      capacity: 8,
      levelId: setup.entry,
      enrollmentMode: "MEMBERS",
      coachIds: [setup.coachA],
      weeklyTimes: [
        { id: null, dayOfWeek: 2, startMinute: 1080, durationMinutes: 90, spaceId: setup.court1 },
        { id: null, dayOfWeek: 4, startMinute: 1080, durationMinutes: 90, spaceId: setup.court1 },
      ],
      ...change,
    };
  }

  async function rowCounts(facilityId: string) {
    const { rows } = await owner.query<Record<string, number>>(
      `select (select count(*)::int from "group" where facility_id = $1) as groups,
              (select count(*)::int from group_weekly_time where facility_id = $1) as times,
              (select count(*)::int from group_coach where facility_id = $1) as coaches`,
      [facilityId],
    );
    return rows[0];
  }

  describe("creating a group", () => {
    it("lists it with both weekly times in local clock time, its level and coaches", async () => {
      const setup = await facilityWithTeam();
      const listener = recordingListener();

      const { groupId } = await inFacility(setup.facilityId, (tx) =>
        createGroup(tx, juniorTennis(setup), now, [listener]),
      );

      const groups = await inFacility(setup.facilityId, (tx) => listGroups(tx, today));
      expect(groups).toHaveLength(1);
      const [group] = groups;
      expect(group).toMatchObject({
        id: groupId,
        name: { pl: "Tenis juniorzy", en: "Junior tennis", uk: null },
        description: null,
        capacity: 8,
        level: { id: setup.entry, name: { pl: "Poziom podstawowy" } },
        enrollmentMode: "MEMBERS",
        endedAt: null,
        currentMembers: 0,
        coaches: [{ personId: setup.coachA, givenName: "Anna" }],
      });
      expect(
        group?.weeklyTimes.map((time) => [time.dayOfWeek, time.startMinute, time.spaceName]),
      ).toEqual([
        [2, 1080, "Kort 1"],
        [4, 1080, "Kort 1"],
      ]);
      expect(listener.changes).toEqual([{ kind: "created" }]);
    });

    it("stores what was written in each language, and nothing for missing translations", async () => {
      const setup = await facilityWithTeam();

      const { groupId } = await inFacility(setup.facilityId, (tx) =>
        createGroup(
          tx,
          juniorTennis(setup, {
            name: { pl: "Pływanie", en: null, uk: "Плавання" },
            description: { pl: "Dla dzieci 7–10 lat", en: null, uk: null },
          }),
          now,
        ),
      );

      const { rows } = await owner.query(
        `select name_pl, name_en, name_uk, description_pl, description_en, description_uk
           from "group" where id = $1`,
        [groupId],
      );
      expect(rows).toEqual([
        {
          name_pl: "Pływanie",
          name_en: null,
          name_uk: "Плавання",
          description_pl: "Dla dzieci 7–10 lat",
          description_en: null,
          description_uk: null,
        },
      ]);
    });

    it("refuses a group breaking the rules, and writes nothing", async () => {
      const setup = await facilityWithTeam();
      const archived = await createSpace(db, setup.facilityId, { archived: true });
      const member = await createPerson(db, "Maja");
      await addRole(db, setup.facilityId, member, "MEMBER");

      const problems = await problemsOf(
        inFacility(setup.facilityId, (tx) =>
          createGroup(
            tx,
            juniorTennis(setup, {
              coachIds: [member],
              weeklyTimes: [
                {
                  id: null,
                  dayOfWeek: 1,
                  startMinute: 600,
                  durationMinutes: 60,
                  spaceId: archived,
                },
              ],
            }),
            now,
          ),
        ),
      );

      expect(problems).toEqual(["coachInvalid", "spaceInvalid"]);
      expect(await rowCounts(setup.facilityId)).toEqual({ groups: 0, times: 0, coaches: 0 });
    });

    it("refuses a court or coach another running group has at that time; an ended group's are free", async () => {
      const setup = await facilityWithTeam();
      await buildGroup(db, setup.facilityId, {
        coachIds: [setup.coachB],
        weeklyTimes: [{ dayOfWeek: 2, startMinute: 1110, spaceId: setup.court1 }],
      });
      await buildGroup(db, setup.facilityId, {
        coachIds: [setup.coachA],
        weeklyTimes: [{ dayOfWeek: 4, startMinute: 1080, spaceId: setup.court2 }],
      });
      await buildGroup(db, setup.facilityId, {
        coachIds: [setup.coachA, setup.coachB],
        weeklyTimes: [{ dayOfWeek: 6, startMinute: 600, spaceId: setup.court1 }],
        ended: true,
      });

      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) => createGroup(tx, juniorTennis(setup), now)),
        ),
      ).toEqual(["spaceTaken", "coachTaken"]);

      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) =>
            createGroup(
              tx,
              juniorTennis(setup, {
                weeklyTimes: [
                  {
                    id: null,
                    dayOfWeek: 6,
                    startMinute: 600,
                    durationMinutes: 60,
                    spaceId: setup.court1,
                  },
                ],
              }),
              now,
            ),
          ),
        ),
      ).toBe("succeeded");
    });

    it("lets only one of two coordinators put a group on the same court at the same time", async () => {
      const setup = await facilityWithTeam();
      // The first creation pauses after writing, before it commits, while the
      // second starts. With the facility lock, the second waits and then sees
      // the first group; without it, it would see nothing and both would
      // succeed.
      let written: () => void = () => undefined;
      const firstWritten = new Promise<void>((resolve) => {
        written = resolve;
      });
      const pausing: GroupScheduleListener = {
        name: "pause",
        async groupChanged() {
          written();
          await sleep(400);
        },
      };

      const first = problemsOf(
        inFacility(setup.facilityId, (tx) => createGroup(tx, juniorTennis(setup), now, [pausing])),
      );
      await firstWritten;
      const second = problemsOf(
        inFacility(setup.facilityId, (tx) =>
          createGroup(tx, juniorTennis(setup, { coachIds: [setup.coachB] }), now, []),
        ),
      );

      expect(await Promise.all([first, second])).toEqual(["succeeded", ["spaceTaken"]]);
      expect((await rowCounts(setup.facilityId))?.["groups"]).toBe(1);
    });

    it("offers everyone with the Coach role as a coach, by surname", async () => {
      const setup = await facilityWithTeam();
      const staff = await createPerson(db, "Stefan");
      await addRole(db, setup.facilityId, staff, "STAFF");

      const choices = await inFacility(setup.facilityId, listCoachChoices);

      expect(choices.map((choice) => choice.personId).sort()).toEqual(
        [setup.coachA, setup.coachB].sort(),
      );
    });
  });

  describe("changing a group", () => {
    async function runningGroup() {
      const setup = await facilityWithTeam();
      const { groupId } = await inFacility(setup.facilityId, (tx) =>
        createGroup(tx, juniorTennis(setup), now),
      );
      const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today));
      if (group === null) throw new Error("The group wasn't created.");
      const [tuesday, thursday] = group.weeklyTimes;
      if (tuesday === undefined || thursday === undefined) throw new Error("Missing times.");
      return { setup, groupId, tuesday, thursday };
    }

    it("changes everything, keeping a weekly time's id when it moves, and says what changed", async () => {
      const { setup, groupId, tuesday, thursday } = await runningGroup();
      const listener = recordingListener();

      await inFacility(setup.facilityId, (tx) =>
        updateGroup(
          tx,
          groupId,
          juniorTennis(setup, {
            name: { pl: "Tenis młodzież", en: null, uk: null },
            capacity: 10,
            levelId: setup.medium,
            enrollmentMode: "BOTH",
            coachIds: [setup.coachB],
            weeklyTimes: [
              { ...tuesday, startMinute: 17 * 60, spaceId: setup.court2 },
              {
                id: null,
                dayOfWeek: 5,
                startMinute: 1080,
                durationMinutes: 60,
                spaceId: setup.court1,
              },
            ],
          }),
          now,
          [listener],
        ),
      );

      const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today));
      expect(group).toMatchObject({
        name: { pl: "Tenis młodzież", en: null },
        capacity: 10,
        level: { id: setup.medium },
        enrollmentMode: "BOTH",
        coaches: [{ personId: setup.coachB }],
      });
      expect(
        group?.weeklyTimes.map((time) => [
          time.id === tuesday.id,
          time.dayOfWeek,
          time.startMinute,
        ]),
      ).toEqual([
        [true, 2, 1020],
        [false, 5, 1080],
      ]);
      expect(group?.weeklyTimes.map((time) => time.id)).not.toContain(thursday.id);
      expect(listener.changes).toEqual([
        { kind: "changed", weeklyTimes: true, coaches: true, capacity: true },
      ]);
    });

    it("tells listeners nothing when only names change", async () => {
      const { setup, groupId, tuesday, thursday } = await runningGroup();
      const listener = recordingListener();

      await inFacility(setup.facilityId, (tx) =>
        updateGroup(
          tx,
          groupId,
          juniorTennis(setup, {
            name: { pl: "Nowa nazwa", en: null, uk: null },
            weeklyTimes: [tuesday, thursday],
          }),
          now,
          [listener],
        ),
      );

      expect(listener.changes).toEqual([]);
    });

    it("swaps two weekly times' days in place", async () => {
      const { setup, groupId, tuesday, thursday } = await runningGroup();

      await inFacility(setup.facilityId, (tx) =>
        updateGroup(
          tx,
          groupId,
          juniorTennis(setup, {
            weeklyTimes: [
              { ...tuesday, dayOfWeek: 4 },
              { ...thursday, dayOfWeek: 2 },
            ],
          }),
          now,
        ),
      );

      const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today));
      expect(group?.weeklyTimes.map((time) => time.id)).toEqual([thursday.id, tuesday.id]);
    });

    it("can't lower the capacity below the current members; ended memberships don't count", async () => {
      const { setup, groupId, tuesday, thursday } = await runningGroup();
      await createMembership(db, setup.facilityId, { groupId, startsOn: "2026-11-03" });
      await createMembership(db, setup.facilityId, { groupId, startsOn: "2026-12-08" });
      await createMembership(db, setup.facilityId, {
        groupId,
        startsOn: "2026-11-03",
        endsOn: "2026-12-03",
      });
      await createMembership(db, setup.facilityId, {
        groupId,
        startsOn: "2026-10-06",
        endsOn: "2026-11-24",
      });
      const times = [tuesday, thursday];

      expect(
        await inFacility(setup.facilityId, (tx) => countCurrentMembers(tx, groupId, today)),
      ).toBe(3);
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) =>
            updateGroup(tx, groupId, juniorTennis(setup, { capacity: 2, weeklyTimes: times }), now),
          ),
        ),
      ).toEqual(["capacityBelowMembers"]);
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) =>
            updateGroup(tx, groupId, juniorTennis(setup, { capacity: 3, weeklyTimes: times }), now),
          ),
        ),
      ).toBe("succeeded");
    });

    it("keeps capacity and members consistent when a member is accepted at the same moment", async () => {
      const { setup, groupId, tuesday, thursday } = await runningGroup();
      const times = [tuesday, thursday];
      await inFacility(setup.facilityId, (tx) =>
        updateGroup(tx, groupId, juniorTennis(setup, { capacity: 2, weeklyTimes: times }), now),
      );
      await createMembership(db, setup.facilityId, { groupId });
      const newcomer = await createPerson(db, "Nowy");

      let added: () => void = () => undefined;
      const memberAdded = new Promise<void>((resolve) => {
        added = resolve;
      });
      const accept = inFacility(setup.facilityId, async (tx) => {
        await lockGroup(tx, groupId);
        const group = await tx.group.findUniqueOrThrow({ where: { id: groupId } });
        if ((await countCurrentMembers(tx, groupId, today)) >= group.capacity) return "full";
        await tx.groupMembership.create({
          data: { groupId, personId: newcomer, startsOn: fromLocalDate("2026-12-01") },
        });
        added();
        await sleep(400);
        return "accepted";
      });
      await memberAdded;
      const lower = problemsOf(
        inFacility(setup.facilityId, (tx) =>
          updateGroup(tx, groupId, juniorTennis(setup, { capacity: 1, weeklyTimes: times }), now),
        ),
      );

      expect(await Promise.all([accept, lower])).toEqual(["accepted", ["capacityBelowMembers"]]);
      const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today));
      expect(group).toMatchObject({ capacity: 2, currentMembers: 2 });
    });

    it("undoes the change when a listener fails", async () => {
      const { setup, groupId, tuesday } = await runningGroup();
      const failing: GroupScheduleListener = {
        name: "failing",
        groupChanged: () => Promise.reject(new Error("generation failed")),
      };

      await expect(
        inFacility(setup.facilityId, (tx) =>
          updateGroup(tx, groupId, juniorTennis(setup, { weeklyTimes: [tuesday] }), now, [failing]),
        ),
      ).rejects.toThrow("generation failed");

      const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today));
      expect(group?.weeklyTimes).toHaveLength(2);
    });

    it("finds nothing to change for an unknown or malformed id", async () => {
      const setup = await facilityWithTeam();
      for (const groupId of [randomUUID(), "not-an-id"]) {
        expect(
          await problemsOf(
            inFacility(setup.facilityId, (tx) =>
              updateGroup(tx, groupId, juniorTennis(setup), now),
            ),
          ),
        ).toEqual(["notFound"]);
        expect(
          await problemsOf(
            inFacility(setup.facilityId, (tx) => setGroupLevel(tx, groupId, setup.medium)),
          ),
        ).toEqual(["notFound"]);
        expect(
          await problemsOf(inFacility(setup.facilityId, (tx) => endGroup(tx, groupId, now))),
        ).toEqual(["notFound"]);
        expect(
          await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today)),
        ).toBeNull();
      }
    });

    it("sets the level only to one of the facility's levels", async () => {
      const { setup, groupId } = await runningGroup();
      const other = await facilityWithTeam();

      await inFacility(setup.facilityId, (tx) => setGroupLevel(tx, groupId, setup.medium));
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) => setGroupLevel(tx, groupId, other.medium)),
        ),
      ).toEqual(["levelInvalid"]);

      const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today));
      expect(group?.level.id).toBe(setup.medium);
    });
  });

  describe("ending a group", () => {
    it("ends it and its memberships after today, frees its court, and can't be undone", async () => {
      const setup = await facilityWithTeam();
      const { groupId } = await inFacility(setup.facilityId, (tx) =>
        createGroup(tx, juniorTennis(setup), now),
      );
      const open = await createMembership(db, setup.facilityId, {
        groupId,
        startsOn: "2026-11-03",
      });
      const later = await createMembership(db, setup.facilityId, {
        groupId,
        startsOn: "2026-12-08",
      });
      const left = await createMembership(db, setup.facilityId, {
        groupId,
        startsOn: "2026-10-06",
        endsOn: "2026-11-24",
      });
      const listener = recordingListener();
      // The real listeners too: session generation cancels its sessions, freeing the court.
      const listeners = [...groupScheduleListeners, listener];

      await inFacility(setup.facilityId, (tx) => endGroup(tx, groupId, now, listeners));
      await inFacility(setup.facilityId, (tx) => endGroup(tx, groupId, now, listeners));

      const { rows } = await owner.query<{ id: string; ends_on: string }>(
        "select id, to_char(ends_on, 'YYYY-MM-DD') as ends_on from group_membership where group_id = $1",
        [groupId],
      );
      expect(Object.fromEntries(rows.map((row) => [row.id, row.ends_on]))).toEqual({
        [open.membershipId]: "2026-12-01",
        [later.membershipId]: "2026-12-08",
        [left.membershipId]: "2026-11-24",
      });
      const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today));
      expect(group?.endedAt).toEqual(now);
      expect(group?.currentMembers).toBe(2);
      expect(listener.changes).toEqual([{ kind: "ended" }]);

      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) => updateGroup(tx, groupId, juniorTennis(setup), now)),
        ),
      ).toEqual(["ended"]);
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) => setGroupLevel(tx, groupId, setup.medium)),
        ),
      ).toEqual(["ended"]);
      // Its court and coach are free for a new group at the same times.
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) => createGroup(tx, juniorTennis(setup), now)),
        ),
      ).toBe("succeeded");
    });
  });

  describe("levels", () => {
    it("removing a level moves its groups to the replacement, ended ones too", async () => {
      const setup = await facilityWithTeam();
      const running = await buildGroup(db, setup.facilityId, { levelId: setup.medium });
      const ended = await buildGroup(db, setup.facilityId, { levelId: setup.medium, ended: true });
      const untouched = await buildGroup(db, setup.facilityId, { levelId: setup.entry });

      expect(await inFacility(setup.facilityId, (tx) => countLevelUse(tx, setup.medium))).toBe(2);
      await expect(
        inFacility(setup.facilityId, (tx) =>
          removeLevel(tx, { levelId: setup.medium, replacementLevelId: null }),
        ),
      ).rejects.toMatchObject({ problem: "replacement-required" });

      const result = await inFacility(setup.facilityId, (tx) =>
        removeLevel(tx, { levelId: setup.medium, replacementLevelId: setup.entry }),
      );

      expect(result).toEqual({ moved: 2 });
      const { rows } = await owner.query<{ id: string; level_id: string }>(
        'select id, level_id from "group" where facility_id = $1',
        [setup.facilityId],
      );
      expect(Object.fromEntries(rows.map((row) => [row.id, row.level_id]))).toEqual({
        [running.groupId]: setup.entry,
        [ended.groupId]: setup.entry,
        [untouched.groupId]: setup.entry,
      });
    });

    it("can't delete a level, space or Coach role a group uses directly", async () => {
      const setup = await facilityWithTeam();
      const group = await buildGroup(db, setup.facilityId, {
        levelId: setup.medium,
        coachIds: [setup.coachA],
        weeklyTimes: [{ dayOfWeek: 1, spaceId: setup.court1 }],
      });

      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.proficiencyLevel.delete({ where: { id: setup.medium } }),
        ),
      ).rejects.toThrow();
      await expect(owner.query("delete from space where id = $1", [setup.court1])).rejects.toThrow(
        /foreign key/,
      );
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.facilityRole.deleteMany({ where: { personId: setup.coachA, kind: "COACH" } }),
        ),
      ).rejects.toThrow();
      expect(
        (await inFacility(setup.facilityId, (tx) => findGroup(tx, group.groupId, today)))?.coaches,
      ).toHaveLength(1);
    });
  });

  describe("a coach's Coach role", () => {
    it("can't be removed on the team screen while they coach a running group, and can after it ends", async () => {
      const setup = await facilityWithTeam();
      const coordinator = await createPerson(db, "Kora");
      await addRole(db, setup.facilityId, coordinator, "COORDINATOR");
      await addRole(db, setup.facilityId, coordinator, "STAFF");
      const actor = { facilityId: setup.facilityId, personId: coordinator };
      const { groupId } = await buildGroup(db, setup.facilityId, { coachIds: [setup.coachA] });

      await expect(setTeamRoles(db, actor, setup.coachA, ["STAFF"])).rejects.toThrow(
        new TeamChangeRefusedError("coaches-groups"),
      );

      await inFacility(setup.facilityId, (tx) => endGroup(tx, groupId, now));
      await setTeamRoles(db, actor, setup.coachA, ["STAFF"]);

      const { rows } = await owner.query<{ kind: string }>(
        "select kind::text from facility_role where facility_id = $1 and person_id = $2",
        [setup.facilityId, setup.coachA],
      );
      expect(rows).toEqual([{ kind: "STAFF" }]);
      const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, today));
      expect(group?.coaches).toEqual([]);
    });
  });

  describe("memberships", () => {
    it("allow one open membership per person and group, even when added twice at once", async () => {
      const setup = await facilityWithTeam();
      const { groupId } = await buildGroup(db, setup.facilityId);
      const personId = await createPerson(db, "Maja");
      await addRole(db, setup.facilityId, personId, "MEMBER");

      const outcomes = await Promise.allSettled([
        createMembership(db, setup.facilityId, { groupId, personId }),
        createMembership(db, setup.facilityId, { groupId, personId }),
      ]);

      expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["fulfilled", "rejected"]);
      // After leaving, they can join again.
      await owner.query("update group_membership set ends_on = '2026-12-15' where group_id = $1", [
        groupId,
      ]);
      await createMembership(db, setup.facilityId, { groupId, personId, startsOn: "2027-01-05" });
      expect(
        await inFacility(setup.facilityId, (tx) => countCurrentMembers(tx, groupId, today)),
      ).toBe(2);
    });

    it("can't end before they start, and the app can't delete them", async () => {
      const setup = await facilityWithTeam();
      const { groupId } = await buildGroup(db, setup.facilityId);

      await expect(
        createMembership(db, setup.facilityId, {
          groupId,
          startsOn: "2026-12-08",
          endsOn: "2026-12-01",
        }),
      ).rejects.toThrow(/group_membership_ends_after_start/);
      const { membershipId } = await createMembership(db, setup.facilityId, { groupId });
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.groupMembership.delete({ where: { id: membershipId } }),
        ),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe("database rules", () => {
    it("refuse a capacity below 1, a class past midnight, and a coach without the Coach role", async () => {
      const setup = await facilityWithTeam();
      const { groupId } = await buildGroup(db, setup.facilityId);
      const member = await createPerson(db, "Maja");
      await addRole(db, setup.facilityId, member, "MEMBER");

      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.group.update({ where: { id: groupId }, data: { capacity: 0 } }),
        ),
      ).rejects.toThrow(/group_capacity_positive/);
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.groupWeeklyTime.create({
            data: {
              groupId,
              dayOfWeek: 7,
              startMinute: 1380,
              durationMinutes: 61,
              spaceId: setup.court1,
            },
          }),
        ),
      ).rejects.toThrow(/group_weekly_time_duration/);
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.groupCoach.create({ data: { groupId, personId: member } }),
        ),
      ).rejects.toThrow();
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.groupCoach.create({ data: { groupId, personId: member, coachRole: "MEMBER" } }),
        ),
      ).rejects.toThrow(/group_coach_role_is_coach/);
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.group.update({ where: { id: groupId }, data: { nameEn: "  " } }),
        ),
      ).rejects.toThrow(/group_name_en_not_blank/);
    });

    it("don't let the app delete a group: groups are ended", async () => {
      const setup = await facilityWithTeam();
      const { groupId } = await buildGroup(db, setup.facilityId);

      await expect(
        inFacility(setup.facilityId, (tx) => tx.group.delete({ where: { id: groupId } })),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe("facility separation", () => {
    it("shows and changes nothing of another facility's groups", async () => {
      const a = await facilityWithTeam();
      const b = await facilityWithTeam();
      const groupOfB = await buildGroup(db, b.facilityId, { coachIds: [b.coachA] });

      const seenFromA = await inFacility(a.facilityId, async (tx) => ({
        listed: await listGroups(tx, today),
        found: await findGroup(tx, groupOfB.groupId, today),
        members: await countCurrentMembers(tx, groupOfB.groupId, today),
      }));
      expect(seenFromA).toEqual({ listed: [], found: null, members: 0 });

      expect(
        await problemsOf(
          inFacility(a.facilityId, (tx) => updateGroup(tx, groupOfB.groupId, juniorTennis(a), now)),
        ),
      ).toEqual(["notFound"]);
      expect(
        await problemsOf(inFacility(a.facilityId, (tx) => endGroup(tx, groupOfB.groupId, now))),
      ).toEqual(["notFound"]);
      const { rows } = await owner.query<{ ended_at: Date | null }>(
        'select ended_at from "group" where id = $1',
        [groupOfB.groupId],
      );
      expect(rows).toEqual([{ ended_at: null }]);
    });

    it("refuses another facility's level, court or coach, by the rules and by the foreign keys", async () => {
      const a = await facilityWithTeam();
      const b = await facilityWithTeam();

      expect(
        await problemsOf(
          inFacility(a.facilityId, (tx) =>
            createGroup(
              tx,
              juniorTennis(a, {
                levelId: b.entry,
                coachIds: [b.coachA],
                weeklyTimes: [
                  {
                    id: null,
                    dayOfWeek: 1,
                    startMinute: 600,
                    durationMinutes: 60,
                    spaceId: b.court1,
                  },
                ],
              }),
              now,
            ),
          ),
        ),
      ).toEqual(["levelInvalid", "coachInvalid", "spaceInvalid"]);

      // Even written straight to the tables, the facility is part of each key.
      await expect(
        inFacility(a.facilityId, (tx) =>
          tx.group.create({ data: { namePl: "X", capacity: 5, levelId: b.entry } }),
        ),
      ).rejects.toThrow(/foreign key/i);
      const { groupId } = await buildGroup(db, a.facilityId, { coachIds: [a.coachA] });
      await expect(
        inFacility(a.facilityId, (tx) =>
          tx.groupWeeklyTime.create({
            data: {
              groupId,
              dayOfWeek: 1,
              startMinute: 600,
              durationMinutes: 60,
              spaceId: b.court1,
            },
          }),
        ),
      ).rejects.toThrow(/foreign key/i);
      await expect(
        inFacility(a.facilityId, (tx) =>
          tx.groupCoach.create({ data: { groupId, personId: b.coachA } }),
        ),
      ).rejects.toThrow(/foreign key/i);
    });

    it("can't write a group, or a membership, into another facility", async () => {
      const a = await facilityWithTeam();
      const b = await facilityWithTeam();
      const groupOfB = await buildGroup(db, b.facilityId, { coachIds: [b.coachA] });
      const person = await createPerson(db);

      await expect(
        inFacility(a.facilityId, (tx) =>
          tx.group.create({
            data: { facilityId: b.facilityId, namePl: "X", capacity: 5, levelId: b.entry },
          }),
        ),
      ).rejects.toThrow(rowLevelSecurityViolation);
      await expect(
        inFacility(a.facilityId, (tx) =>
          tx.groupMembership.create({
            data: {
              groupId: groupOfB.groupId,
              personId: person,
              startsOn: fromLocalDate("2026-12-01"),
            },
          }),
        ),
      ).rejects.toThrow(/foreign key/i);
    });

    it("shows no groups, times, coaches or memberships with no facility selected", async () => {
      const setup = await facilityWithTeam();
      const { groupId } = await buildGroup(db, setup.facilityId);
      await createMembership(db, setup.facilityId, { groupId });

      expect(await db.group.findMany()).toEqual([]);
      expect(await db.groupWeeklyTime.findMany()).toEqual([]);
      expect(await db.groupCoach.findMany()).toEqual([]);
      expect(await db.groupMembership.findMany()).toEqual([]);
    });
  });
});
