import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createGroup as buildGroup } from "@/__test-utils__/group-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import type { FacilityRoleKind } from "@/generated/prisma/client";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { listLevels } from "@/lib/levels/levels";

import {
  createGroupAs,
  endGroupAs,
  groupFormScreen,
  groupScreen,
  groupsScreen,
  setGroupLevelAs,
  updateGroupAs,
} from "./group-commands";
import type { GroupDraft } from "./group-rules";

const now = new Date("2026-11-30T12:00:00Z");

describe("group screens and changes", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  let facilityId: string;
  let entry: string;
  let medium: string;
  let court1: string;
  let coordinator: { personId: string };
  let coach: { personId: string };
  let otherCoach: { personId: string };
  let groupId: string;
  const people: Record<string, { personId: string } | null> = {};

  async function personWith(facility: string, ...kinds: FacilityRoleKind[]) {
    const personId = await createPerson(db);
    for (const kind of kinds) await addRole(db, facility, personId, kind);
    return { personId };
  }

  function draft(change: Partial<GroupDraft> = {}): GroupDraft {
    return {
      name: { pl: "Tenis juniorzy", en: "Junior tennis", uk: null },
      description: null,
      capacity: 8,
      levelId: entry,
      enrollmentMode: "MEMBERS",
      coachIds: [coach.personId],
      weeklyTimes: [
        { id: null, dayOfWeek: 2, startMinute: 1080, durationMinutes: 60, spaceId: court1 },
      ],
      ...change,
    };
  }

  async function groupInDatabase(id: string) {
    const { rows } = await owner.query<{ name_pl: string; level_id: string; ended: boolean }>(
      'select name_pl, level_id, ended_at is not null as ended from "group" where id = $1',
      [id],
    );
    return rows[0];
  }

  beforeAll(async () => {
    await owner.connect();
    facilityId = await createFacility(db, "Klub Tenisowy");
    const otherFacility = await createFacility(db, "Other club");
    const levels = await withFacility(db, facilityId, listLevels);
    entry = levels[0]?.id ?? "";
    medium = levels[1]?.id ?? "";
    court1 = await createSpace(db, facilityId, { name: "Kort 1" });
    coordinator = await personWith(facilityId, "COORDINATOR", "STAFF");
    coach = { personId: await createCoach(db, facilityId, "Cezary") };
    otherCoach = { personId: await createCoach(db, facilityId, "Olga") };
    ({ groupId } = await buildGroup(db, facilityId, {
      name: "Grupa Cezarego",
      levelId: entry,
      coachIds: [coach.personId],
      weeklyTimes: [{ dayOfWeek: 3, spaceId: court1 }],
    }));
    await buildGroup(db, facilityId, {
      coachIds: [otherCoach.personId],
      weeklyTimes: [{ dayOfWeek: 5 }],
    });

    people["a coach of another group"] = otherCoach;
    people["staff without coordinator rights"] = await personWith(facilityId, "STAFF");
    people["a member"] = await personWith(facilityId, "MEMBER");
    people["a parent"] = await personWith(facilityId, "PARENT");
    people["another facility's coordinator"] = await personWith(otherFacility, "COORDINATOR");
    people["someone signed out"] = null;
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  describe("a coordinator", () => {
    it("creates “Junior tennis, Tue & Thu 18:00” and sees it in the list in local time", async () => {
      const space = await createSpace(db, facilityId, { name: "Kort centralny" });
      const created = await createGroupAs(
        db,
        coordinator,
        facilityId,
        draft({
          weeklyTimes: [
            { id: null, dayOfWeek: 2, startMinute: 1080, durationMinutes: 90, spaceId: space },
            { id: null, dayOfWeek: 4, startMinute: 1080, durationMinutes: 90, spaceId: space },
          ],
        }),
        now,
      );
      if (!created.ok) throw new Error(`Refused: ${created.problems.join(", ")}`);

      const { canManage, groups } = await groupsScreen(db, coordinator, facilityId, now);
      expect(canManage).toBe(true);
      const listed = groups.find((group) => group.id === created.value.groupId);
      expect(listed?.name.en).toBe("Junior tennis");
      expect(listed?.weeklyTimes.map((time) => [time.dayOfWeek, time.startMinute])).toEqual([
        [2, 1080],
        [4, 1080],
      ]);
    });

    it("gets the problems back, not an error, for a group breaking the rules", async () => {
      expect(
        await createGroupAs(db, coordinator, facilityId, draft({ coachIds: [] }), now),
      ).toEqual({ ok: false, problems: ["coachRequired"] });
    });

    it("changes everything about a group, and ends it", async () => {
      const { groupId: id } = await buildGroup(db, facilityId, {
        coachIds: [coach.personId],
        weeklyTimes: [{ dayOfWeek: 6 }],
      });
      const screen = await groupFormScreen(db, coordinator, facilityId, id, now);
      expect(screen.group?.id).toBe(id);
      expect(screen.choices.coaches.map((choice) => choice.personId)).toContain(coach.personId);
      expect(screen.choices.spaces.map((space) => space.id)).toContain(court1);

      const space = await createSpace(db, facilityId);
      expect(
        await updateGroupAs(
          db,
          coordinator,
          facilityId,
          id,
          draft({
            name: { pl: "Zmieniona", en: null, uk: null },
            coachIds: [otherCoach.personId],
            weeklyTimes: [
              { id: null, dayOfWeek: 7, startMinute: 600, durationMinutes: 60, spaceId: space },
            ],
          }),
          now,
        ),
      ).toEqual({ ok: true, value: undefined });
      expect(await groupInDatabase(id)).toMatchObject({ name_pl: "Zmieniona" });

      expect(await endGroupAs(db, coordinator, facilityId, id, now)).toEqual({
        ok: true,
        value: undefined,
      });
      expect(await groupInDatabase(id)).toMatchObject({ ended: true });
      const ended = await groupScreen(db, coordinator, facilityId, id, now);
      expect(ended).toMatchObject({ canManage: false, canSetLevel: false });
    });

    it("sets the level of any group", async () => {
      expect(await setGroupLevelAs(db, coordinator, facilityId, groupId, medium)).toEqual({
        ok: true,
        value: undefined,
      });
      await setGroupLevelAs(db, coordinator, facilityId, groupId, entry);
    });
  });

  describe("the group's coach", () => {
    it("sees the group with the level form, but not the coordinator's", async () => {
      const screen = await groupScreen(db, coach, facilityId, groupId, now);
      expect(screen).toMatchObject({ canManage: false, canSetLevel: true });
      expect(screen?.levels.map((level) => level.id)).toContain(medium);
      expect((await groupsScreen(db, coach, facilityId, now)).canManage).toBe(false);
    });

    it("changes its level", async () => {
      expect(await setGroupLevelAs(db, coach, facilityId, groupId, medium)).toEqual({
        ok: true,
        value: undefined,
      });
      expect(await groupInDatabase(groupId)).toMatchObject({ level_id: medium });
      expect(await setGroupLevelAs(db, coach, facilityId, groupId, "not-a-level")).toEqual({
        ok: false,
        problems: ["levelInvalid"],
      });
      await setGroupLevelAs(db, coach, facilityId, groupId, entry);
    });

    it("can't change its coaches or times, create a group or end it", async () => {
      const before = await groupInDatabase(groupId);
      await expect(
        updateGroupAs(db, coach, facilityId, groupId, draft(), now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(createGroupAs(db, coach, facilityId, draft(), now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      await expect(endGroupAs(db, coach, facilityId, groupId, now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      await expect(groupFormScreen(db, coach, facilityId, groupId, now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      expect(await groupInDatabase(groupId)).toEqual(before);
    });

    it("can't change the level once the group has ended", async () => {
      const { groupId: id } = await buildGroup(db, facilityId, {
        coachIds: [coach.personId],
        weeklyTimes: [{ dayOfWeek: 1 }],
        ended: true,
      });
      expect(await setGroupLevelAs(db, coach, facilityId, id, medium)).toEqual({
        ok: false,
        problems: ["ended"],
      });
    });
  });

  describe("everyone else", () => {
    it.each([
      "a coach of another group",
      "staff without coordinator rights",
      "a member",
      "a parent",
      "another facility's coordinator",
      "someone signed out",
    ])("can't change anything: %s", async (who) => {
      const person = people[who] ?? null;
      const before = await groupInDatabase(groupId);

      for (const attempt of [
        () => setGroupLevelAs(db, person, facilityId, groupId, medium),
        () => updateGroupAs(db, person, facilityId, groupId, draft(), now),
        () => endGroupAs(db, person, facilityId, groupId, now),
        () => createGroupAs(db, person, facilityId, draft(), now),
        () => groupFormScreen(db, person, facilityId, null, now),
      ]) {
        await expect(attempt()).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      }
      expect(await groupInDatabase(groupId)).toEqual(before);
    });

    it("at the facility sees its groups and each group's page, read-only", async () => {
      const member = people["a member"] ?? null;

      const list = await groupsScreen(db, member, facilityId, now);
      expect(list.canManage).toBe(false);
      expect(list.groups.map((group) => group.id)).toContain(groupId);
      expect(await groupScreen(db, member, facilityId, groupId, now)).toMatchObject({
        canManage: false,
        canSetLevel: false,
        levels: [],
      });
      expect(await groupScreen(db, member, facilityId, "not-an-id", now)).toBeNull();
    });

    it("outside the facility sees nothing", async () => {
      for (const who of ["another facility's coordinator", "someone signed out"]) {
        const person = people[who] ?? null;
        await expect(groupsScreen(db, person, facilityId, now)).rejects.toBeInstanceOf(
          FacilityAccessDeniedError,
        );
        await expect(groupScreen(db, person, facilityId, groupId, now)).rejects.toBeInstanceOf(
          FacilityAccessDeniedError,
        );
      }
    });
  });
});
