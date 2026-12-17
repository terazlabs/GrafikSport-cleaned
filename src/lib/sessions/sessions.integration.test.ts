import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createMembership } from "@/__test-utils__/group-data";
import { createSession } from "@/__test-utils__/session-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { createDatabaseClient } from "@/lib/db/client";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";
import { GroupChangeError, type GroupDraft } from "@/lib/groups/group-rules";
import { createGroup, endGroup, findGroup, updateGroup } from "@/lib/groups/groups";
import { listLevels } from "@/lib/levels/levels";

import { generateAllSessions, generateFacilitySessions } from "./facility-jobs";
import { nextClassDate } from "./next-class";
import { syncGroupSessions } from "./session-generation";
import { SessionChangeError } from "./session-rules";
import { placesOf } from "./session-places";
import { localMinuteOf } from "./session-times";
import {
  cancelSession,
  findSession,
  listSchedule,
  moveSession,
  setSessionCapacity,
  setSessionCoaches,
} from "./sessions";

// 12:00 UTC on Monday 30 November 2026 is 13:00 in Warsaw.
const now = new Date("2026-11-30T12:00:00Z");
const warsaw = "Europe/Warsaw";
const exclusionViolation = /session_(space|coach)_not_double_booked|23P01|conflicting key/;
const rowLevelSecurityViolation = /row-level security/;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function problemsOf(work: Promise<unknown>): Promise<readonly string[] | "succeeded"> {
  try {
    await work;
    return "succeeded";
  } catch (error) {
    if (error instanceof SessionChangeError || error instanceof GroupChangeError) {
      return error.problems;
    }
    throw error;
  }
}

describe("sessions", () => {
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
    const entry = levels[0]?.id ?? "";
    return { facilityId, entry, coachA, coachB, court1, court2 };
  }

  type Setup = Awaited<ReturnType<typeof facilityWithTeam>>;

  /** "Junior tennis, Tue & Thu 18:00–19:30" on court 1 with coach A. */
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

  async function newGroup(setup: Setup, change: Partial<GroupDraft> = {}) {
    const { groupId } = await inFacility(setup.facilityId, (tx) =>
      createGroup(tx, juniorTennis(setup, change), now),
    );
    return groupId;
  }

  /** The group as a draft, with its weekly times' ids, to change it. */
  async function draftOf(setup: Setup, groupId: string): Promise<GroupDraft> {
    const group = await inFacility(setup.facilityId, (tx) => findGroup(tx, groupId, "2026-11-30"));
    if (group === null) throw new Error("No such group.");
    return {
      name: group.name,
      description: group.description,
      capacity: group.capacity,
      levelId: group.level.id,
      enrollmentMode: group.enrollmentMode,
      coachIds: group.coaches.map((coach) => coach.personId),
      weeklyTimes: group.weeklyTimes.map((time) => ({
        id: time.id,
        dayOfWeek: time.dayOfWeek,
        startMinute: time.startMinute,
        durationMinutes: time.durationMinutes,
        spaceId: time.spaceId,
      })),
    };
  }

  interface SessionInDatabase {
    id: string;
    local_date: string;
    starts_at: Date;
    ends_at: Date;
    space_id: string;
    capacity: number;
    cancelled: boolean;
    clock_issue: string | null;
    coaches: string[];
  }

  async function sessionsOf(groupId: string): Promise<SessionInDatabase[]> {
    const { rows } = await owner.query<SessionInDatabase>(
      `select s.id, to_char(s.local_date, 'YYYY-MM-DD') as local_date, s.starts_at, s.ends_at,
              s.space_id, s.capacity, s.cancelled, s.clock_issue::text as clock_issue,
              coalesce(array_agg(c.person_id::text order by c.person_id)
                       filter (where c.person_id is not null), '{}') as coaches
         from session s left join session_coach c on c.session_id = s.id
        where s.group_id = $1
        group by s.id order by s.starts_at`,
      [groupId],
    );
    return rows;
  }

  const live = (sessions: SessionInDatabase[]) => sessions.filter((session) => !session.cancelled);

  describe("generation", () => {
    it("gives a new group eight weeks of sessions at 18:00 local time, with its coach and capacity", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);

      const sessions = await sessionsOf(groupId);
      // Tuesdays 1 December – 19 January and Thursdays 3 December – 21 January.
      expect(sessions).toHaveLength(16);
      expect(sessions[0]).toMatchObject({
        local_date: "2026-12-01",
        starts_at: new Date("2026-12-01T17:00:00Z"),
        ends_at: new Date("2026-12-01T18:30:00Z"),
        space_id: setup.court1,
        capacity: 8,
        cancelled: false,
        clock_issue: null,
        coaches: [setup.coachA],
      });
      expect(sessions.at(-1)?.local_date).toBe("2027-01-21");
      expect(sessions.every((session) => localMinuteOf(warsaw, session.starts_at) === 1080)).toBe(
        true,
      );
      expect(await inFacility(setup.facilityId, (tx) => nextClassDate(tx, groupId, now))).toBe(
        "2026-12-01",
      );
    });

    it("is idempotent: generating again, from a group change or the job, adds nothing", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      const before = await sessionsOf(groupId);

      const again = await inFacility(setup.facilityId, (tx) =>
        syncGroupSessions(tx, groupId, now, "refuse"),
      );
      const job = await inFacility(setup.facilityId, (tx) => generateFacilitySessions(tx, now));

      expect(again).toEqual({ created: 0, moved: 0, cancelled: 0, skipped: 0 });
      expect(job).toEqual({ created: 0, moved: 0, cancelled: 0, skipped: 0 });
      expect(await sessionsOf(groupId)).toEqual(before);
    });

    it("rolls the window forward a day at a time, without touching sessions that started", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      // A week later, on Monday 7 December.
      const weekLater = new Date("2026-12-07T12:00:00Z");

      const counts = await inFacility(setup.facilityId, (tx) =>
        generateFacilitySessions(tx, weekLater),
      );

      expect(counts).toEqual({ created: 2, moved: 0, cancelled: 0, skipped: 0 });
      const sessions = await sessionsOf(groupId);
      expect(sessions).toHaveLength(18);
      expect(sessions.at(-1)?.local_date).toBe("2027-01-28");
    });

    it("moves future sessions when a weekly time changes, cancels them when one is removed", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      const before = await sessionsOf(groupId);
      const draft = await draftOf(setup, groupId);
      const [tuesday, thursday] = draft.weeklyTimes;
      if (tuesday === undefined || thursday === undefined) throw new Error("Missing weekly times.");

      // Tuesday becomes Wednesday 19:00 on court 2; Thursday is removed.
      await inFacility(setup.facilityId, (tx) =>
        updateGroup(
          tx,
          groupId,
          {
            ...draft,
            weeklyTimes: [{ ...tuesday, dayOfWeek: 3, startMinute: 1140, spaceId: setup.court2 }],
          },
          now,
        ),
      );

      const after = await sessionsOf(groupId);
      const moved = after.filter((session) => !session.cancelled);
      expect(moved).toHaveLength(8);
      expect(moved[0]).toMatchObject({
        local_date: "2026-12-02",
        starts_at: new Date("2026-12-02T18:00:00Z"),
        space_id: setup.court2,
      });
      // The same sessions, moved: everyone on them keeps their place.
      const tuesdayIds = before
        .filter((session) => session.starts_at.getUTCDay() === 2)
        .map((session) => session.id);
      expect(moved.every((session) => tuesdayIds.includes(session.id))).toBe(true);
      expect(after.filter((session) => session.cancelled)).toHaveLength(8);
    });

    it("swaps two weekly times' days on one court without a double booking in between", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup, {
        weeklyTimes: [
          { id: null, dayOfWeek: 2, startMinute: 1080, durationMinutes: 60, spaceId: setup.court1 },
          { id: null, dayOfWeek: 2, startMinute: 1140, durationMinutes: 60, spaceId: setup.court1 },
        ],
      });
      const draft = await draftOf(setup, groupId);
      const [early, late] = draft.weeklyTimes;
      if (early === undefined || late === undefined) throw new Error("Missing weekly times.");

      await inFacility(setup.facilityId, (tx) =>
        updateGroup(
          tx,
          groupId,
          {
            ...draft,
            weeklyTimes: [
              { ...early, startMinute: 1140 },
              { ...late, startMinute: 1080 },
            ],
          },
          now,
        ),
      );

      const sessions = live(await sessionsOf(groupId));
      expect(sessions).toHaveLength(16);
    });

    it("keeps future sessions' coaches and capacity with the group's, except where changed for one", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      const [first, second] = await sessionsOf(groupId);
      if (first === undefined || second === undefined) throw new Error("Missing sessions.");
      await inFacility(setup.facilityId, (tx) =>
        setSessionCoaches(tx, first.id, [setup.coachA, setup.coachB], false, now),
      );
      await inFacility(setup.facilityId, (tx) => setSessionCapacity(tx, second.id, 3, now));

      const draft = await draftOf(setup, groupId);
      await inFacility(setup.facilityId, (tx) =>
        updateGroup(tx, groupId, { ...draft, coachIds: [setup.coachB], capacity: 10 }, now),
      );

      const sessions = await sessionsOf(groupId);
      const byId = new Map(sessions.map((session) => [session.id, session]));
      expect(byId.get(first.id)?.coaches).toEqual([setup.coachA, setup.coachB].sort());
      expect(byId.get(first.id)?.capacity).toBe(10);
      expect(byId.get(second.id)?.coaches).toEqual([setup.coachB]);
      expect(byId.get(second.id)?.capacity).toBe(3);
      const others = sessions.filter((session) => ![first.id, second.id].includes(session.id));
      expect(others.every((session) => session.capacity === 10)).toBe(true);
      expect(others.every((session) => session.coaches.join() === setup.coachB)).toBe(true);
    });

    it("cancels a group's future sessions when it ends, keeping those that started", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      // Wednesday 2 December: Tuesday's class has happened.
      const wednesday = new Date("2026-12-02T12:00:00Z");

      await inFacility(setup.facilityId, (tx) => endGroup(tx, groupId, wednesday));

      const sessions = await sessionsOf(groupId);
      expect(sessions.filter((session) => !session.cancelled).map((s) => s.local_date)).toEqual([
        "2026-12-01",
      ]);
      expect(
        await inFacility(setup.facilityId, (tx) => nextClassDate(tx, groupId, now)),
      ).toBeNull();
      // Their court is free again: a new group can take Thursday 18:00.
      await newGroup(setup, {
        weeklyTimes: [
          { id: null, dayOfWeek: 4, startMinute: 1080, durationMinutes: 90, spaceId: setup.court1 },
        ],
      });
    });

    it("flags a weekly time that doesn't exist on the spring-forward night", async () => {
      const setup = await facilityWithTeam();
      // Sunday 02:30, created on Monday 15 March 2027: the window covers 28 March.
      const march = new Date("2027-03-15T12:00:00Z");
      const { groupId } = await inFacility(setup.facilityId, (tx) =>
        createGroup(
          tx,
          juniorTennis(setup, {
            weeklyTimes: [
              {
                id: null,
                dayOfWeek: 7,
                startMinute: 150,
                durationMinutes: 60,
                spaceId: setup.court1,
              },
            ],
          }),
          march,
        ),
      );

      const sessions = await sessionsOf(groupId);
      expect(
        sessions
          .filter((session) => session.clock_issue !== null)
          .map((session) => [session.local_date, session.clock_issue]),
      ).toEqual([["2027-03-28", "NONEXISTENT"]]);
    });

    it("refuses a group change whose sessions would double-book a session moved there by hand", async () => {
      const setup = await facilityWithTeam();
      const groupA = await newGroup(setup);
      const [first] = await sessionsOf(groupA);
      if (first === undefined) throw new Error("Missing sessions.");
      // Group A's first class moves to Wednesday 2 December, 18:00 on court 2.
      await inFacility(setup.facilityId, (tx) =>
        moveSession(
          tx,
          first.id,
          { date: "2026-12-02", startMinute: 1080, durationMinutes: 60, spaceId: setup.court2 },
          now,
        ),
      );

      // A new group on Wednesdays 18:00, court 2, with coach B.
      expect(
        await problemsOf(
          newGroup(setup, {
            coachIds: [setup.coachB],
            weeklyTimes: [
              {
                id: null,
                dayOfWeek: 3,
                startMinute: 1080,
                durationMinutes: 60,
                spaceId: setup.court2,
              },
            ],
          }),
        ),
      ).toEqual(["spaceTaken"]);

      // The job leaves that one session out instead, and creates the rest.
      const { groupId: groupB } = await inFacility(setup.facilityId, async (tx) => {
        const group = await tx.group.create({
          data: { namePl: "Grupa B", capacity: 8, levelId: setup.entry },
        });
        await tx.groupCoach.create({ data: { groupId: group.id, personId: setup.coachB } });
        await tx.groupWeeklyTime.create({
          data: {
            groupId: group.id,
            dayOfWeek: 3,
            startMinute: 1080,
            durationMinutes: 60,
            spaceId: setup.court2,
          },
        });
        return { groupId: group.id };
      });
      const counts = await inFacility(setup.facilityId, (tx) => generateFacilitySessions(tx, now));
      expect(counts.skipped).toBe(1);
      expect((await sessionsOf(groupB)).map((session) => session.local_date)[0]).toBe("2026-12-09");
    });
  });

  describe("no double bookings, in the database", () => {
    it("refuses a second session in the same space or with the same coach at an overlapping time", async () => {
      const setup = await facilityWithTeam();
      const groupA = await newGroup(setup, {
        weeklyTimes: [
          { id: null, dayOfWeek: 1, startMinute: 600, durationMinutes: 60, spaceId: setup.court1 },
        ],
      });
      const groupB = await newGroup(setup, {
        coachIds: [setup.coachB],
        weeklyTimes: [
          { id: null, dayOfWeek: 1, startMinute: 660, durationMinutes: 60, spaceId: setup.court2 },
        ],
      });
      const at = new Date("2026-12-24T09:00:00Z"); // Thursday 10:00 in Warsaw

      await createSession(db, setup.facilityId, { groupId: groupA, startsAt: at });
      // Same court 1, half an hour later; group B's coach.
      await expect(
        createSession(db, setup.facilityId, {
          groupId: groupB,
          startsAt: new Date(at.getTime() + 30 * 60_000),
          spaceId: setup.court1,
        }),
      ).rejects.toThrow(exclusionViolation);
      // Court 2, but coach A again.
      await expect(
        createSession(db, setup.facilityId, {
          groupId: groupB,
          startsAt: at,
          spaceId: setup.court2,
          coachIds: [setup.coachA],
        }),
      ).rejects.toThrow(exclusionViolation);
      // Straight after on court 1 is fine: [start, end) ranges touch, not overlap.
      await createSession(db, setup.facilityId, {
        groupId: groupB,
        startsAt: new Date(at.getTime() + 60 * 60_000),
        spaceId: setup.court1,
      });
    });

    it.each([
      [
        "space",
        (setup: Setup) => ({ spaceA: setup.court1, spaceB: setup.court1, coachB: setup.coachB }),
      ],
      [
        "coach",
        (setup: Setup) => ({ spaceA: setup.court1, spaceB: setup.court2, coachB: setup.coachA }),
      ],
    ] as const)(
      "lets only one of two concurrent overlapping sessions in (same %s)",
      async (_kind, choose) => {
        const setup = await facilityWithTeam();
        const { spaceA, spaceB, coachB } = choose(setup);
        const groupA = await newGroup(setup, {
          weeklyTimes: [
            {
              id: null,
              dayOfWeek: 6,
              startMinute: 600,
              durationMinutes: 60,
              spaceId: setup.court1,
            },
          ],
        });
        const groupB = await newGroup(setup, {
          coachIds: [setup.coachB],
          weeklyTimes: [
            {
              id: null,
              dayOfWeek: 6,
              startMinute: 600,
              durationMinutes: 60,
              spaceId: setup.court2,
            },
          ],
        });
        const at = new Date("2026-12-23T09:00:00Z"); // a Wednesday: no generated sessions

        const insert = (groupId: string, spaceId: string, coachId: string) =>
          inFacility(setup.facilityId, async (tx) => {
            const id = randomUUID();
            await tx.session.create({
              data: {
                id,
                groupId,
                weeklyTimeId: randomUUID(),
                weekOf: new Date("2026-12-21T00:00:00Z"),
                localDate: new Date("2026-12-23T00:00:00Z"),
                startsAt: at,
                endsAt: new Date(at.getTime() + 3_600_000),
                spaceId,
                capacity: 8,
              },
            });
            await tx.sessionCoach.create({
              data: {
                sessionId: id,
                personId: coachId,
                startsAt: at,
                endsAt: new Date(at.getTime() + 3_600_000),
                cancelled: false,
              },
            });
            // Give the other transaction time to write its own session.
            await sleep(200);
          });

        const results = await Promise.allSettled([
          insert(groupA, spaceA, setup.coachA),
          insert(groupB, spaceB, coachB),
        ]);

        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        const rejected = results.find((result) => result.status === "rejected");
        expect(String(rejected?.reason)).toMatch(exclusionViolation);
      },
    );

    it("lets a cancelled session's space and coach be used again", async () => {
      const setup = await facilityWithTeam();
      const groupA = await newGroup(setup);
      const groupB = await newGroup(setup, {
        coachIds: [setup.coachB],
        weeklyTimes: [
          { id: null, dayOfWeek: 1, startMinute: 600, durationMinutes: 60, spaceId: setup.court2 },
        ],
      });
      const [first] = await sessionsOf(groupA);
      if (first === undefined) throw new Error("Missing sessions.");

      await inFacility(setup.facilityId, (tx) => cancelSession(tx, first.id, now));

      await createSession(db, setup.facilityId, {
        groupId: groupB,
        startsAt: first.starts_at,
        spaceId: setup.court1,
        coachIds: [setup.coachA],
      });
      const { rows } = await owner.query<{ cancelled: boolean }>(
        "select cancelled from session_coach where session_id = $1",
        [first.id],
      );
      expect(rows).toEqual([{ cancelled: true }]);
    });
  });

  describe("changing one session", () => {
    async function groupWithSessions() {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      const sessions = await sessionsOf(groupId);
      const [first, second] = sessions;
      if (first === undefined || second === undefined) throw new Error("Missing sessions.");
      return { setup, groupId, first, second };
    }

    it("moves it, keeps it there when the weekly times are regenerated, and clears its flag", async () => {
      const { setup, groupId, first } = await groupWithSessions();
      await owner.query("update session set clock_issue = 'AMBIGUOUS' where id = $1", [first.id]);

      await inFacility(setup.facilityId, (tx) =>
        moveSession(
          tx,
          first.id,
          { date: "2026-12-02", startMinute: 1020, durationMinutes: 60, spaceId: setup.court2 },
          now,
        ),
      );
      await inFacility(setup.facilityId, (tx) => syncGroupSessions(tx, groupId, now, "refuse"));

      const moved = (await sessionsOf(groupId)).find((session) => session.id === first.id);
      expect(moved).toMatchObject({
        local_date: "2026-12-02",
        starts_at: new Date("2026-12-02T16:00:00Z"),
        ends_at: new Date("2026-12-02T17:00:00Z"),
        space_id: setup.court2,
        clock_issue: null,
        cancelled: false,
      });
      expect(await inFacility(setup.facilityId, (tx) => nextClassDate(tx, groupId, now))).toBe(
        "2026-12-02",
      );
    });

    it("refuses moves into a taken space or coach, the past, a clock change or an archived space", async () => {
      const { setup, first, second } = await groupWithSessions();
      const archived = await createSpace(db, setup.facilityId, { archived: true });
      await newGroup(setup, {
        coachIds: [setup.coachB],
        weeklyTimes: [
          { id: null, dayOfWeek: 3, startMinute: 1080, durationMinutes: 60, spaceId: setup.court2 },
        ],
      });
      const move = (change: Partial<Parameters<typeof moveSession>[2]>, id = first.id) =>
        problemsOf(
          inFacility(setup.facilityId, (tx) =>
            moveSession(
              tx,
              id,
              {
                date: "2026-12-02",
                startMinute: 1080,
                durationMinutes: 60,
                spaceId: setup.court1,
                ...change,
              },
              now,
            ),
          ),
        );

      // Wednesday 18:00: the other group is on court 2 with coach B.
      expect(await move({ spaceId: setup.court2 })).toEqual(["spaceTaken"]);
      // Onto Thursday's own session: same court and coach.
      expect(await move({ date: "2026-12-03" })).toEqual(["coachTaken", "spaceTaken"]);
      expect(await move({ date: "2026-11-30", startMinute: 600 })).toEqual(["timeInPast"]);
      expect(await move({ date: "2027-03-28", startMinute: 150 })).toEqual(["timeOnClockChange"]);
      expect(await move({ spaceId: archived })).toEqual(["spaceInvalid"]);
      expect(await move({ durationMinutes: 0 })).toEqual(["timeInvalid"]);
      expect(await move({ date: "2026-02-30" })).toEqual(["timeInvalid"]);
      expect(await move({}, randomUUID())).toEqual(["notFound"]);
      expect(await move({}, "not-an-id")).toEqual(["notFound"]);
      // Its own Thursday session moved to Wednesday 18:00 on court 1 is fine.
      expect(await move({}, second.id)).toBe("succeeded");
    });

    it("changes its coaches for this class only, or for the group", async () => {
      const { setup, groupId, first, second } = await groupWithSessions();
      const member = await createPerson(db);
      await addRole(db, setup.facilityId, member, "MEMBER");
      const change = (coachIds: string[], permanent: boolean, id = first.id) =>
        problemsOf(
          inFacility(setup.facilityId, (tx) => setSessionCoaches(tx, id, coachIds, permanent, now)),
        );

      expect(await change([], false)).toEqual(["coachRequired"]);
      expect(await change([member], false)).toEqual(["coachInvalid"]);
      expect(await change([setup.coachB], false)).toBe("succeeded");
      const after = await sessionsOf(groupId);
      expect(after.find((session) => session.id === first.id)?.coaches).toEqual([setup.coachB]);
      expect(after.find((session) => session.id === second.id)?.coaches).toEqual([setup.coachA]);

      // Permanently: the group's coach becomes B, and every future session follows.
      expect(await change([setup.coachB], true, second.id)).toBe("succeeded");
      const group = await inFacility(setup.facilityId, (tx) =>
        findGroup(tx, groupId, "2026-11-30"),
      );
      expect(group?.coaches.map((coach) => coach.personId)).toEqual([setup.coachB]);
      const sessions = await sessionsOf(groupId);
      expect(sessions.every((session) => session.coaches.join() === setup.coachB)).toBe(true);
    });

    it("refuses a coach who has another class at that time", async () => {
      const { setup, first } = await groupWithSessions();
      await newGroup(setup, {
        coachIds: [setup.coachB],
        weeklyTimes: [
          { id: null, dayOfWeek: 2, startMinute: 1080, durationMinutes: 60, spaceId: setup.court2 },
        ],
      });

      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) =>
            setSessionCoaches(tx, first.id, [setup.coachA, setup.coachB], false, now),
          ),
        ),
      ).toEqual(["coachTaken"]);
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) =>
            setSessionCoaches(tx, first.id, [setup.coachB], true, now),
          ),
        ),
      ).toEqual(["coachTaken"]);
    });

    it("refuses a capacity below the people on its list", async () => {
      const { setup, groupId, first } = await groupWithSessions();
      await createMembership(db, setup.facilityId, { groupId, startsOn: "2026-11-03" });
      await createMembership(db, setup.facilityId, { groupId, startsOn: "2026-11-03" });
      // Joins from the next week: not on the first session's list.
      await createMembership(db, setup.facilityId, { groupId, startsOn: "2026-12-08" });
      const resize = (capacity: number) =>
        problemsOf(
          inFacility(setup.facilityId, (tx) => setSessionCapacity(tx, first.id, capacity, now)),
        );

      expect(await resize(1)).toEqual(["capacityBelowList"]);
      expect(await resize(0)).toEqual(["capacityInvalid"]);
      expect(await resize(501)).toEqual(["capacityInvalid"]);
      expect(await resize(2)).toBe("succeeded");
      expect((await sessionsOf(groupId))[0]?.capacity).toBe(2);
    });

    it("cancels it, and then nothing about it can change; a started session can't change", async () => {
      const { setup, groupId, first } = await groupWithSessions();

      await inFacility(setup.facilityId, (tx) => cancelSession(tx, first.id, now));
      expect(
        await problemsOf(inFacility(setup.facilityId, (tx) => cancelSession(tx, first.id, now))),
      ).toEqual(["cancelled"]);
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) => setSessionCapacity(tx, first.id, 3, now)),
        ),
      ).toEqual(["cancelled"]);
      expect(await inFacility(setup.facilityId, (tx) => nextClassDate(tx, groupId, now))).toBe(
        "2026-12-03",
      );

      const later = new Date("2026-12-03T17:30:00Z"); // Thursday's class has started
      const thursday = (await sessionsOf(groupId))[1];
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) => cancelSession(tx, thursday?.id ?? "", later)),
        ),
      ).toEqual(["started"]);

      await inFacility(setup.facilityId, (tx) => endGroup(tx, groupId, now));
      const anyLater = (await sessionsOf(groupId)).at(-1);
      expect(
        await problemsOf(
          inFacility(setup.facilityId, (tx) => setSessionCapacity(tx, anyLater?.id ?? "", 3, now)),
        ),
      ).toEqual(["cancelled"]);
    });

    it("lets only one of two coordinators move a session into the same slot at once", async () => {
      const setup = await facilityWithTeam();
      const groupA = await newGroup(setup);
      const groupB = await newGroup(setup, {
        coachIds: [setup.coachB],
        weeklyTimes: [
          { id: null, dayOfWeek: 1, startMinute: 600, durationMinutes: 60, spaceId: setup.court2 },
        ],
      });
      const [a] = await sessionsOf(groupA);
      const [b] = await sessionsOf(groupB);
      const target = {
        date: "2026-12-05",
        startMinute: 600,
        durationMinutes: 60,
        spaceId: setup.court1,
      };

      const results = await Promise.all([
        problemsOf(
          inFacility(setup.facilityId, async (tx) => {
            await moveSession(tx, a?.id ?? "", target, now);
            await sleep(200);
          }),
        ),
        problemsOf(
          (async () => {
            await sleep(50);
            await inFacility(setup.facilityId, (tx) => moveSession(tx, b?.id ?? "", target, now));
          })(),
        ),
      ]);

      expect(results).toEqual(["succeeded", ["spaceTaken"]]);
    });
  });

  describe("lists and the schedule", () => {
    it("lists the members whose membership covers the session's date", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      const [first, second] = await sessionsOf(groupId);
      const all = await createMembership(db, setup.facilityId, { groupId, startsOn: "2026-11-03" });
      const fromThursday = await createMembership(db, setup.facilityId, {
        groupId,
        startsOn: "2026-12-03",
      });
      // Left before Tuesday's class: on no list from then.
      await createMembership(db, setup.facilityId, {
        groupId,
        startsOn: "2026-11-03",
        endsOn: "2026-12-01",
      });

      const listOf = (session: SessionInDatabase | undefined) =>
        inFacility(setup.facilityId, (tx) =>
          placesOf(tx, {
            id: session?.id ?? "",
            groupId,
            localDate: session?.local_date ?? "",
          }),
        );
      const firstList = await listOf(first);
      const secondList = await listOf(second);
      expect(firstList.map((person) => person.personId)).toEqual([all.personId]);
      expect(secondList.map((person) => person.personId).sort()).toEqual(
        [all.personId, fromThursday.personId].sort(),
      );

      const details = await inFacility(setup.facilityId, (tx) => findSession(tx, second?.id ?? ""));
      expect(details).toMatchObject({
        onList: 2,
        capacity: 8,
        groupName: { pl: "Tenis juniorzy", en: "Junior tennis", uk: null },
        spaceName: "Kort 1",
        groupEnded: false,
        groupCoachIds: [setup.coachA],
      });
      expect(details?.coaches.map((coach) => coach.givenName)).toEqual(["Anna"]);
    });

    it("shows a week of sessions by start, cancelled ones too, with how many are on each list", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      await createMembership(db, setup.facilityId, { groupId, startsOn: "2026-12-03" });
      const [first] = await sessionsOf(groupId);
      await inFacility(setup.facilityId, (tx) => cancelSession(tx, first?.id ?? "", now));

      const week = await inFacility(setup.facilityId, (tx) => listSchedule(tx, "2026-11-30", 7));
      expect(week.map((session) => [session.localDate, session.cancelled, session.onList])).toEqual(
        [
          ["2026-12-01", true, 0],
          ["2026-12-03", false, 1],
        ],
      );
      expect(await inFacility(setup.facilityId, (tx) => listSchedule(tx, "2026-11-23", 7))).toEqual(
        [],
      );
    });
  });

  describe("the daily job", () => {
    it("selects each facility in turn and generates its sessions", async () => {
      const first = await facilityWithTeam();
      const second = await facilityWithTeam();
      // Groups written straight to the tables, so they have no sessions yet.
      const groups = [];
      for (const setup of [first, second]) {
        groups.push(
          await inFacility(setup.facilityId, async (tx) => {
            const group = await tx.group.create({
              data: { namePl: "Grupa", capacity: 8, levelId: setup.entry },
            });
            await tx.groupCoach.create({ data: { groupId: group.id, personId: setup.coachA } });
            await tx.groupWeeklyTime.create({
              data: {
                groupId: group.id,
                dayOfWeek: 5,
                startMinute: 1080,
                durationMinutes: 60,
                spaceId: setup.court1,
              },
            });
            return group.id;
          }),
        );
      }
      const failures: string[] = [];

      const results = await generateAllSessions(db, now, (facilityId) => failures.push(facilityId));

      expect(failures).toEqual([]);
      for (const setup of [first, second]) {
        expect(results).toContainEqual({
          facilityId: setup.facilityId,
          ok: true,
          created: 8,
          moved: 0,
          cancelled: 0,
          skipped: 0,
        });
      }
      for (const groupId of groups) expect(await sessionsOf(groupId)).toHaveLength(8);
    });

    it("reports a facility that fails and carries on with the others", async () => {
      const failing = await facilityWithTeam();
      const fine = await facilityWithTeam();
      const failures: string[] = [];
      // The database, except that selecting the failing facility throws.
      type RawQuery = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
      const failWhenSelected = (tx: FacilityTransaction) =>
        new Proxy(tx, {
          get(target, property, receiver) {
            if (property !== "$executeRaw")
              return Reflect.get(target, property, receiver) as unknown;
            const executeRaw = target.$executeRaw.bind(target) as RawQuery;
            return (strings: TemplateStringsArray, ...values: unknown[]) =>
              values.includes(failing.facilityId)
                ? Promise.reject(new Error("boom"))
                : executeRaw(strings, ...values);
          },
        });
      const runTransaction = db.$transaction.bind(db) as unknown as (
        work: (tx: FacilityTransaction) => Promise<unknown>,
        options: unknown,
      ) => Promise<unknown>;
      const broken = {
        $queryRaw: db.$queryRaw.bind(db),
        $transaction: ((work: (tx: FacilityTransaction) => Promise<unknown>, options: unknown) =>
          runTransaction((tx) => work(failWhenSelected(tx)), options)) as typeof db.$transaction,
      };

      const results = await generateAllSessions(broken, now, (facilityId) =>
        failures.push(facilityId),
      );

      expect(failures).toEqual([failing.facilityId]);
      expect(results).toContainEqual({ facilityId: failing.facilityId, ok: false });
      expect(results.find((result) => result.facilityId === fine.facilityId)?.ok).toBe(true);
    });

    it("lists facility ids only while no facility is selected", async () => {
      const setup = await facilityWithTeam();
      const { rows } = await owner.query<{ count: number }>(
        "select count(*)::int as count from facility",
      );
      const ids = await db.$queryRaw<{ id: string }[]>`select facility_ids_for_jobs() as id`;
      expect(ids).toHaveLength(rows[0]?.count ?? -1);
      expect(ids.map((row) => row.id)).toContain(setup.facilityId);

      await expect(
        inFacility(setup.facilityId, (tx) => tx.$queryRaw`select facility_ids_for_jobs()`),
      ).rejects.toThrow(/runs with no facility selected/);
      // The facility table itself stays hidden without a facility.
      expect(await db.facility.findMany()).toEqual([]);
    });
  });

  describe("facility separation", () => {
    it("shows and changes only the selected facility's sessions", async () => {
      const setup = await facilityWithTeam();
      const other = await facilityWithTeam();
      const groupId = await newGroup(setup);
      const [first] = await sessionsOf(groupId);
      const id = first?.id ?? "";

      expect(await inFacility(other.facilityId, (tx) => findSession(tx, id))).toBeNull();
      expect(
        await inFacility(other.facilityId, (tx) =>
          placesOf(tx, { id, groupId, localDate: first?.local_date ?? "" }),
        ),
      ).toEqual([]);
      expect(await inFacility(other.facilityId, (tx) => listSchedule(tx, "2026-11-30", 7))).toEqual(
        [],
      );
      expect(
        await problemsOf(inFacility(other.facilityId, (tx) => cancelSession(tx, id, now))),
      ).toEqual(["notFound"]);
      expect(await inFacility(other.facilityId, (tx) => tx.sessionCoach.count())).toBe(0);
      expect(await db.session.count()).toBe(0);
      expect(await db.sessionCoach.count()).toBe(0);
    });

    it("can't point a session at another facility's group or space, or write one into it", async () => {
      const setup = await facilityWithTeam();
      const other = await facilityWithTeam();
      const groupId = await newGroup(setup);
      const otherGroup = await newGroup(other);
      const at = new Date("2026-12-25T09:00:00Z");
      const row = (change: Record<string, unknown>) => ({
        groupId,
        weeklyTimeId: randomUUID(),
        weekOf: new Date("2026-12-21T00:00:00Z"),
        localDate: new Date("2026-12-25T00:00:00Z"),
        startsAt: at,
        endsAt: new Date(at.getTime() + 3_600_000),
        spaceId: setup.court2,
        capacity: 8,
        ...change,
      });

      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.session.create({ data: row({ groupId: otherGroup }) }),
        ),
      ).rejects.toThrow(/foreign key|Foreign key/);
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.session.create({ data: row({ spaceId: other.court1 }) }),
        ),
      ).rejects.toThrow(/foreign key|Foreign key/);
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.session.create({ data: row({ facilityId: other.facilityId }) }),
        ),
      ).rejects.toThrow(rowLevelSecurityViolation);
      // A coach row for another facility's session.
      const [theirs] = await sessionsOf(otherGroup);
      await expect(
        inFacility(setup.facilityId, (tx) =>
          tx.sessionCoach.create({
            data: {
              sessionId: theirs?.id ?? "",
              personId: setup.coachA,
              startsAt: theirs?.starts_at ?? at,
              endsAt: theirs?.ends_at ?? at,
              cancelled: false,
            },
          }),
        ),
      ).rejects.toThrow(/foreign key|Foreign key/);
    });

    it("never deletes sessions as the application, and keeps the database's checks", async () => {
      const setup = await facilityWithTeam();
      const groupId = await newGroup(setup);
      const [first] = await sessionsOf(groupId);

      await expect(
        inFacility(setup.facilityId, (tx) => tx.session.delete({ where: { id: first?.id ?? "" } })),
      ).rejects.toThrow(/permission denied/);
      await expect(
        owner.query("update session set capacity = 0 where id = $1", [first?.id]),
      ).rejects.toThrow(/session_capacity_positive/);
      await expect(
        owner.query("update session set ends_at = starts_at where id = $1", [first?.id]),
      ).rejects.toThrow(/session_ends_after_start/);
      await expect(
        owner.query("update session set cancelled = true where id = $1", [first?.id]),
      ).rejects.toThrow(/session_cancelled_when/);
      await expect(
        owner.query("update session set week_of = '2026-12-01' where id = $1", [first?.id]),
      ).rejects.toThrow(/session_week_of_monday/);
      // The coach rows follow their session's times through the foreign key.
      await owner.query(
        "update session set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = $1",
        [first?.id],
      );
      const { rows } = await owner.query<{ same: boolean }>(
        `select bool_and(c.starts_at = s.starts_at and c.ends_at = s.ends_at) as same
           from session_coach c join session s on s.id = c.session_id where s.id = $1`,
        [first?.id],
      );
      expect(rows[0]?.same).toBe(true);
    });
  });
});
