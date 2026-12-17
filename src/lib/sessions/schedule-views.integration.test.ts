import { afterAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createGroup, createMembership } from "@/__test-utils__/group-data";
import { createSession } from "@/__test-utils__/session-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl } from "@/__test-utils__/test-database-url";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";
import { listLevels } from "@/lib/levels/levels";

import { moveSessionAs, type ScheduleScreen, scheduleScreen } from "./session-commands";
import { sessionProblems, tallyByDate } from "./schedule-views";
import type { ScheduledSession } from "./sessions";

// 12:00 UTC on Monday 30 November 2026 is 13:00 in Warsaw.
const now = new Date("2026-11-30T12:00:00Z");

/** The local date of a session as the database stores it, read back as "YYYY-MM-DD". */
function localDateOf(value: Date): string {
  return value.toISOString().slice(0, 10);
}

describe("the schedule views and the blocked move", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());

  afterAll(async () => {
    await db.$disconnect();
  });

  const inFacility = <T>(facilityId: string, work: (tx: FacilityTransaction) => Promise<T>) =>
    withFacility(db, facilityId, work);

  /**
   * A club on Tuesday 1 December 2026 (Warsaw time): junior tennis at 18:00 on
   * court 1 with coach A, its member Zofia (who has given a late absence notice
   * for it), a request to join waiting; senior tennis at 18:00 on court 2 with
   * coach B, full at one place; and a class with no coach at 20:00 on court 3.
   * Junior tennis also meets on Thursday 3 December at 18:00 on court 1.
   */
  async function club() {
    const facilityId = await createFacility(db, "Klub Tenisowy");
    const coordinatorId = await createPerson(db, "Koordynator");
    await addRole(db, facilityId, coordinatorId, "STAFF");
    await addRole(db, facilityId, coordinatorId, "COORDINATOR");
    const coachA = await createCoach(db, facilityId, "Anna");
    const coachB = await createCoach(db, facilityId, "Bartek");
    const levels = await inFacility(facilityId, listLevels);
    const juniorLevel = levels[0]?.id ?? "";
    const seniorLevel = levels[1]?.id ?? juniorLevel;
    const court1 = await createSpace(db, facilityId, { name: "Kort 1" });
    const court2 = await createSpace(db, facilityId, { name: "Kort 2" });
    const court3 = await createSpace(db, facilityId, { name: "Kort 3" });

    const junior = await createGroup(db, facilityId, {
      name: "Tenis juniorzy",
      levelId: juniorLevel,
      capacity: 8,
      coachIds: [coachA],
      weeklyTimes: [{ dayOfWeek: 2, startMinute: 1080, durationMinutes: 90, spaceId: court1 }],
    });
    const senior = await createGroup(db, facilityId, {
      name: "Tenis dorosli",
      levelId: seniorLevel,
      capacity: 1,
      coachIds: [coachB],
      weeklyTimes: [{ dayOfWeek: 2, startMinute: 1080, durationMinutes: 60, spaceId: court2 }],
    });
    const loose = await createGroup(db, facilityId, {
      name: "Bez trenera",
      capacity: 8,
      coachIds: [coachB],
      weeklyTimes: [{ dayOfWeek: 2, startMinute: 1200, durationMinutes: 60, spaceId: court3 }],
    });

    const juniorTuesday = await createSession(db, facilityId, {
      groupId: junior.groupId,
      startsAt: new Date("2026-12-01T17:00:00Z"),
      durationMinutes: 90,
      spaceId: court1,
      coachIds: [coachA],
    });
    const juniorThursday = await createSession(db, facilityId, {
      groupId: junior.groupId,
      startsAt: new Date("2026-12-03T17:00:00Z"),
      durationMinutes: 90,
      spaceId: court1,
      coachIds: [coachA],
    });
    const seniorTuesday = await createSession(db, facilityId, {
      groupId: senior.groupId,
      startsAt: new Date("2026-12-01T17:00:00Z"),
      durationMinutes: 60,
      spaceId: court2,
      coachIds: [coachB],
    });
    const looseTuesday = await createSession(db, facilityId, {
      groupId: loose.groupId,
      startsAt: new Date("2026-12-01T19:00:00Z"),
      durationMinutes: 60,
      spaceId: court3,
      coachIds: [],
    });

    const zofia = await createMembership(db, facilityId, {
      groupId: junior.groupId,
      startsOn: "2026-11-03",
    });
    await createMembership(db, facilityId, { groupId: senior.groupId, startsOn: "2026-11-03" });
    const applicant = await createPerson(db, "Kandydat");
    await inFacility(facilityId, (tx) =>
      tx.joinRequest.create({
        data: { groupId: junior.groupId, personId: applicant, status: "WAITING" },
      }),
    );
    await inFacility(facilityId, (tx) =>
      tx.absenceNotice.create({
        data: {
          sessionId: juniorTuesday,
          personId: zofia.personId,
          givenById: zofia.personId,
          givenAt: now,
          inTime: false,
          status: "ACTIVE",
        },
      }),
    );

    return {
      facilityId,
      coordinator: { personId: coordinatorId },
      zofia: zofia.personId,
      coachA,
      coachB,
      juniorLevel,
      seniorLevel,
      court1,
      court2,
      court3,
      juniorTuesday,
      juniorThursday,
      seniorTuesday,
      looseTuesday,
    };
  }

  /** Another club, with one class on Tuesday 1 December and its own coordinator. */
  async function otherClub() {
    const facilityId = await createFacility(db, "Inny klub");
    const coordinatorId = await createPerson(db, "Koordynator innego klubu");
    await addRole(db, facilityId, coordinatorId, "STAFF");
    await addRole(db, facilityId, coordinatorId, "COORDINATOR");
    const coach = await createCoach(db, facilityId, "Cezary");
    const court = await createSpace(db, facilityId, { name: "Kort 1" });
    const group = await createGroup(db, facilityId, {
      name: "Inna grupa",
      coachIds: [coach],
      weeklyTimes: [{ dayOfWeek: 2, startMinute: 1080, durationMinutes: 60, spaceId: court }],
    });
    const session = await createSession(db, facilityId, {
      groupId: group.groupId,
      startsAt: new Date("2026-12-01T17:00:00Z"),
      spaceId: court,
      coachIds: [coach],
    });
    return { facilityId, coordinator: { personId: coordinatorId }, session };
  }

  /** The move the coordinator asks for: a local date, a start, a length and a space. */
  const moveTo = (date: string, startMinute: number, spaceId: string) => ({
    date,
    startMinute,
    durationMinutes: 60,
    spaceId,
  });

  /** The session's date, time and space as the database holds them now. */
  async function placeOf(facilityId: string, sessionId: string) {
    return inFacility(facilityId, async (tx) => {
      const session = await tx.session.findUniqueOrThrow({
        where: { id: sessionId },
        select: { localDate: true, startsAt: true, spaceId: true, moved: true },
      });
      return {
        localDate: localDateOf(session.localDate),
        startsAt: session.startsAt.toISOString(),
        spaceId: session.spaceId,
        moved: session.moved,
      };
    });
  }

  describe("a busy space or coach blocks a move", () => {
    it("refuses a move onto a busy space, a busy coach, or both, and changes nothing", async () => {
      const setup = await club();
      const before = await placeOf(setup.facilityId, setup.juniorTuesday);
      const move = (draft: ReturnType<typeof moveTo>) =>
        moveSessionAs(db, setup.coordinator, setup.facilityId, setup.juniorTuesday, draft, now);

      // Court 2 is taken at 18:00 on Tuesday by the senior class.
      expect(await move(moveTo("2026-12-01", 1080, setup.court2))).toEqual({
        ok: false,
        problems: ["spaceTaken"],
      });
      // On Thursday at 18:00 Anna coaches the junior class already.
      expect(await move(moveTo("2026-12-03", 1080, setup.court2))).toEqual({
        ok: false,
        problems: ["coachTaken"],
      });
      // Court 1 and Anna are both taken at that time on Thursday.
      expect(await move(moveTo("2026-12-03", 1080, setup.court1))).toEqual({
        ok: false,
        problems: ["coachTaken", "spaceTaken"],
      });

      expect(await placeOf(setup.facilityId, setup.juniorTuesday)).toEqual(before);
    });

    it("moves the class to a free court and time, and records it as moved", async () => {
      const setup = await club();

      expect(
        await moveSessionAs(
          db,
          setup.coordinator,
          setup.facilityId,
          setup.juniorTuesday,
          moveTo("2026-12-04", 1080, setup.court3),
          now,
        ),
      ).toEqual({ ok: true });
      expect(await placeOf(setup.facilityId, setup.juniorTuesday)).toMatchObject({
        localDate: "2026-12-04",
        spaceId: setup.court3,
        moved: true,
      });
    });
  });

  describe("what the schedule shows", () => {
    it("gives each class its places, coaches, level and problems, and the inbox counter for a coordinator", async () => {
      const setup = await club();
      const screen = await scheduleScreen(
        db,
        setup.coordinator,
        setup.facilityId,
        { view: "day", date: "2026-12-01" },
        now,
      );
      const classOf = (id: string): ScheduledSession => {
        const found = screen.sessions.find((session) => session.id === id);
        if (found === undefined) throw new Error(`No class ${id} on the schedule.`);
        return found;
      };

      expect(screen.sessions).toHaveLength(3);
      expect(screen.waitingRequests).toBe(1);
      expect(classOf(setup.juniorTuesday)).toMatchObject({
        onList: 1,
        capacity: 8,
        waitingRequests: 1,
        lateAbsences: 1,
        levelId: setup.juniorLevel,
      });
      expect(sessionProblems(classOf(setup.juniorTuesday))).toEqual([
        "waitingRequests",
        "lateAbsence",
      ]);
      expect(sessionProblems(classOf(setup.seniorTuesday))).toEqual(["full"]);
      expect(sessionProblems(classOf(setup.looseTuesday))).toEqual(["noCoach"]);
    });

    it("keeps the inbox counter and the late notices to people who change sessions", async () => {
      const setup = await club();
      const asMember: ScheduleScreen = await scheduleScreen(
        db,
        { personId: setup.zofia },
        setup.facilityId,
        { view: "day", date: "2026-12-01" },
        now,
      );

      expect(asMember).toMatchObject({ canChange: false, waitingRequests: 0 });
      // A member sees the class and its problems, which are facts about the class.
      expect(asMember.sessions.find((s) => s.id === setup.juniorTuesday)?.lateAbsences).toBe(1);
    });

    it("filters every view by coach, space and level, and ignores a filter that is not an id", async () => {
      const setup = await club();
      const ids = async (query: Parameters<typeof scheduleScreen>[3]) =>
        (await scheduleScreen(db, setup.coordinator, setup.facilityId, query, now)).sessions.map(
          (session) => session.id,
        );

      expect(await ids({ view: "day", date: "2026-12-01", coach: setup.coachA })).toEqual([
        setup.juniorTuesday,
      ]);
      expect(await ids({ view: "week", date: "2026-12-01", space: setup.court2 })).toEqual([
        setup.seniorTuesday,
      ]);
      expect(await ids({ view: "month", date: "2026-12-15", level: setup.seniorLevel })).toEqual([
        setup.seniorTuesday,
      ]);
      expect(await ids({ view: "month", date: "2026-12-15", coach: setup.coachB })).toEqual([
        setup.seniorTuesday,
      ]);
      expect(await ids({ view: "day", date: "2026-12-01", coach: "not-an-id" })).toHaveLength(3);
    });

    it("gives the month its weeks from the Monday before the 1st, and counts each local date's classes and problems", async () => {
      const setup = await club();
      const screen = await scheduleScreen(
        db,
        setup.coordinator,
        setup.facilityId,
        { view: "month", date: "2026-12-15" },
        now,
      );
      const tallies = tallyByDate(screen.sessions);

      expect(screen).toMatchObject({ from: "2026-11-30", days: 35, view: "month" });
      // Tuesday: three classes, each with a problem (waiting, full, no coach).
      expect(tallies.get("2026-12-01")).toEqual({ sessions: 3, cancelled: 0, needAttention: 3 });
      // Thursday: the junior class, which has a request waiting.
      expect(tallies.get("2026-12-03")).toEqual({ sessions: 1, cancelled: 0, needAttention: 1 });
      expect(tallies.has("2026-12-02")).toBe(false);
    });
  });

  describe("facility separation", () => {
    it("refuses someone with no role at the facility, and shows nothing of another facility", async () => {
      const setup = await club();
      const other = await otherClub();

      await expect(
        scheduleScreen(db, other.coordinator, setup.facilityId, {}, now),
      ).rejects.toThrow(FacilityAccessDeniedError);
      await expect(
        scheduleScreen(db, setup.coordinator, other.facilityId, {}, now),
      ).rejects.toThrow(FacilityAccessDeniedError);

      const screen = await scheduleScreen(
        db,
        other.coordinator,
        other.facilityId,
        { view: "day", date: "2026-12-01" },
        now,
      );
      expect(screen.sessions.map((session) => session.id)).toEqual([other.session]);
      expect(screen.waitingRequests).toBe(0);
    });

    it("refuses a move from another facility's coordinator, and finds no class of another facility", async () => {
      const setup = await club();
      const other = await otherClub();
      const draft = moveTo("2026-12-04", 1080, setup.court1);

      await expect(
        moveSessionAs(db, setup.coordinator, other.facilityId, other.session, draft, now),
      ).rejects.toThrow(FacilityAccessDeniedError);
      expect(
        await moveSessionAs(db, setup.coordinator, setup.facilityId, other.session, draft, now),
      ).toEqual({ ok: false, problems: ["notFound"] });
    });
  });
});
