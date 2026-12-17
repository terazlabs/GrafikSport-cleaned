import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createMembership } from "@/__test-utils__/group-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import type { FacilityRoleKind } from "@/generated/prisma/client";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { createGroup } from "@/lib/groups/groups";
import { listLevels } from "@/lib/levels/levels";

import {
  cancelSessionAs,
  moveSessionAs,
  scheduleScreen,
  sessionScreen,
  setSessionCapacityAs,
  setSessionCoachesAs,
} from "./session-commands";

const now = new Date("2026-11-30T12:00:00Z");

describe("session screens and changes", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  let facilityId: string;
  let court2: string;
  let coordinator: { personId: string };
  let coach: { personId: string };
  let otherCoach: { personId: string };
  let staff: { personId: string };
  let member: { personId: string };
  let outsider: { personId: string };
  let sessionIds: string[];

  async function personWith(facility: string, ...kinds: FacilityRoleKind[]) {
    const personId = await createPerson(db);
    for (const kind of kinds) await addRole(db, facility, personId, kind);
    return { personId };
  }

  async function sessionInDatabase(id: string) {
    const { rows } = await owner.query<{ cancelled: boolean; capacity: number; moved: boolean }>(
      "select cancelled, capacity, moved from session where id = $1",
      [id],
    );
    return rows[0];
  }

  beforeAll(async () => {
    await owner.connect();
    facilityId = await createFacility(db, "Klub Tenisowy");
    const otherFacility = await createFacility(db, "Other club");
    const levels = await withFacility(db, facilityId, listLevels);
    const court1 = await createSpace(db, facilityId, { name: "Kort 1" });
    court2 = await createSpace(db, facilityId, { name: "Kort 2" });
    coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    coach = { personId: await createCoach(db, facilityId, "Anna") };
    otherCoach = { personId: await createCoach(db, facilityId, "Bartek") };
    staff = await personWith(facilityId, "STAFF");
    member = await personWith(facilityId, "MEMBER");
    outsider = await personWith(otherFacility, "STAFF", "COORDINATOR");

    const { groupId } = await withFacility(db, facilityId, (tx) =>
      createGroup(
        tx,
        {
          name: { pl: "Tenis juniorzy", en: "Junior tennis", uk: null },
          description: null,
          capacity: 8,
          levelId: levels[0]?.id ?? "",
          enrollmentMode: "MEMBERS",
          coachIds: [coach.personId],
          weeklyTimes: [
            { id: null, dayOfWeek: 2, startMinute: 1080, durationMinutes: 60, spaceId: court1 },
          ],
        },
        now,
      ),
    );
    await createMembership(db, facilityId, {
      groupId,
      personId: member.personId,
      startsOn: "2026-11-03",
    });
    const { rows } = await owner.query<{ id: string }>(
      "select id from session where group_id = $1 order by starts_at",
      [groupId],
    );
    sessionIds = rows.map((row) => row.id);
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  const sessionId = (index: number) => sessionIds[index] ?? "";

  describe("the schedule", () => {
    it("shows everyone with a role this week's sessions; staff and coordinators see clock warnings", async () => {
      const forMember = await scheduleScreen(db, member, facilityId, {}, now);
      expect(forMember).toMatchObject({
        from: "2026-11-30",
        today: "2026-11-30",
        timeZone: "Europe/Warsaw",
        canChange: false,
        showClockIssues: false,
      });
      expect(forMember.sessions.map((session) => session.localDate)).toEqual(["2026-12-01"]);
      expect((await scheduleScreen(db, coordinator, facilityId, {}, now)).canChange).toBe(true);
      expect((await scheduleScreen(db, staff, facilityId, {}, now)).showClockIssues).toBe(true);
    });

    it("shows the week of any date, and this week for anything else", async () => {
      const later = await scheduleScreen(db, member, facilityId, { date: "2026-12-10" }, now);
      expect(later.from).toBe("2026-12-07");
      expect(later.sessions.map((session) => session.localDate)).toEqual(["2026-12-08"]);
      expect((await scheduleScreen(db, member, facilityId, { date: "junk" }, now)).from).toBe(
        "2026-11-30",
      );
    });

    it("is not found for someone without a role there, or signed out", async () => {
      await expect(scheduleScreen(db, outsider, facilityId, {}, now)).rejects.toThrow(
        FacilityAccessDeniedError,
      );
      await expect(scheduleScreen(db, null, facilityId, {}, now)).rejects.toThrow(
        FacilityAccessDeniedError,
      );
    });
  });

  describe("a session", () => {
    it("shows its list to its coach and coordinators, not to other coaches, staff or members", async () => {
      const forCoach = await sessionScreen(db, coach, facilityId, sessionId(0), now);
      expect(forCoach?.canSeeList).toBe(true);
      expect(forCoach?.session.list.map((person) => person.personId)).toEqual([member.personId]);
      expect(forCoach?.canChange).toBe(false);

      const forCoordinator = await sessionScreen(db, coordinator, facilityId, sessionId(0), now);
      expect(forCoordinator).toMatchObject({ canSeeList: true, canChange: true });
      expect(forCoordinator?.spaces.length).toBeGreaterThan(0);
      expect(forCoordinator?.coachChoices.map((choice) => choice.givenName).sort()).toEqual([
        "Anna",
        "Bartek",
      ]);

      for (const person of [otherCoach, staff, member]) {
        const screen = await sessionScreen(db, person, facilityId, sessionId(0), now);
        expect(screen).toMatchObject({ canSeeList: false, canChange: false });
        expect(screen?.session.list).toEqual([]);
        expect(screen?.session.onList).toBe(1);
        expect(screen?.spaces).toEqual([]);
      }
      expect(await sessionScreen(db, member, facilityId, "nope", now)).toBeNull();
      await expect(sessionScreen(db, outsider, facilityId, sessionId(0), now)).rejects.toThrow(
        FacilityAccessDeniedError,
      );
    });
  });

  describe("changes", () => {
    it("are refused to everyone but coordinators, with nothing changed", async () => {
      for (const person of [coach, otherCoach, staff, member, outsider, null]) {
        await expect(cancelSessionAs(db, person, facilityId, sessionId(1), now)).rejects.toThrow(
          FacilityAccessDeniedError,
        );
        await expect(
          setSessionCapacityAs(db, person, facilityId, sessionId(1), 3, now),
        ).rejects.toThrow(FacilityAccessDeniedError);
        await expect(
          moveSessionAs(
            db,
            person,
            facilityId,
            sessionId(1),
            { date: "2026-12-09", startMinute: 1080, durationMinutes: 60, spaceId: court2 },
            now,
          ),
        ).rejects.toThrow(FacilityAccessDeniedError);
        await expect(
          setSessionCoachesAs(
            db,
            person,
            facilityId,
            sessionId(1),
            [otherCoach.personId],
            false,
            now,
          ),
        ).rejects.toThrow(FacilityAccessDeniedError);
      }
      expect(await sessionInDatabase(sessionId(1))).toEqual({
        cancelled: false,
        capacity: 8,
        moved: false,
      });
    });

    it("are made by a coordinator, with refusals as problems", async () => {
      expect(await setSessionCapacityAs(db, coordinator, facilityId, sessionId(2), 0, now)).toEqual(
        { ok: false, problems: ["capacityInvalid"] },
      );
      expect(await setSessionCapacityAs(db, coordinator, facilityId, sessionId(2), 5, now)).toEqual(
        { ok: true },
      );
      expect(
        await moveSessionAs(
          db,
          coordinator,
          facilityId,
          sessionId(2),
          { date: "2026-12-16", startMinute: 1080, durationMinutes: 60, spaceId: court2 },
          now,
        ),
      ).toEqual({ ok: true });
      expect(
        await setSessionCoachesAs(
          db,
          coordinator,
          facilityId,
          sessionId(2),
          [otherCoach.personId],
          false,
          now,
        ),
      ).toEqual({ ok: true });
      expect(await cancelSessionAs(db, coordinator, facilityId, sessionId(2), now)).toEqual({
        ok: true,
      });
      expect(await cancelSessionAs(db, coordinator, facilityId, sessionId(2), now)).toEqual({
        ok: false,
        problems: ["cancelled"],
      });
      expect(await sessionInDatabase(sessionId(2))).toEqual({
        cancelled: true,
        capacity: 5,
        moved: true,
      });
    });
  });
});
