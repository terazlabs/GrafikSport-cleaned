import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import type { FacilityRoleKind } from "@/generated/prisma/client";
import { catalogs } from "@/i18n/messages";
import { createDatabaseClient } from "@/lib/db/client";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";

import { requireLevelManager } from "./level-access";
import { LevelChangeError, type LevelChangeProblem } from "./level-rules";
import type { LevelUser } from "./level-users";
import {
  addLevel,
  countLevelUse,
  findLevel,
  listLevels,
  moveLevel,
  removeLevel,
  renameLevel,
} from "./levels";

const rowLevelSecurityViolation = /row-level security/;

const fixtureSchemaSql = `
  create schema level_fixture;
  grant usage on schema level_fixture to grafiksport_app;
  create table level_fixture.thing (
    id uuid primary key default gen_random_uuid(),
    facility_id uuid not null default current_facility_id(),
    level_id uuid not null,
    foreign key (facility_id, level_id)
      references public.proficiency_level (facility_id, id) on delete restrict
  );
  alter table level_fixture.thing enable row level security;
  alter table level_fixture.thing force row level security;
  create policy thing_current_facility on level_fixture.thing
    using (facility_id = current_facility_id())
    with check (facility_id = current_facility_id());
  grant select, insert, update, delete on level_fixture.thing to grafiksport_app;
`;

const fixtureGroups: LevelUser = {
  name: "group",
  async countUsing(tx, levelId) {
    const [row] = await tx.$queryRaw<{ count: number }[]>`
      select count(*)::int as count from level_fixture.thing where level_id = ${levelId}::uuid`;
    return row?.count ?? 0;
  },
  moveToLevel(tx, fromLevelId, toLevelId) {
    return tx.$executeRaw`
      update level_fixture.thing set level_id = ${toLevelId}::uuid where level_id = ${fromLevelId}::uuid`;
  },
};

async function addFixtureGroups(tx: FacilityTransaction, levelId: string, count: number) {
  for (let i = 0; i < count; i += 1) {
    await tx.$executeRaw`insert into level_fixture.thing (level_id) values (${levelId}::uuid)`;
  }
}

async function problemOf(work: Promise<unknown>): Promise<LevelChangeProblem | "succeeded"> {
  try {
    await work;
    return "succeeded";
  } catch (error) {
    if (error instanceof LevelChangeError) return error.problem;
    throw error;
  }
}

describe("proficiency levels", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
    await owner.query(fixtureSchemaSql);
  });

  afterAll(async () => {
    await owner.query("drop schema level_fixture cascade");
    await db.$disconnect();
    await owner.end();
  });

  const inFacility = <T>(facilityId: string, work: (tx: FacilityTransaction) => Promise<T>) =>
    withFacility(db, facilityId, work);

  async function levelNames(facilityId: string): Promise<string[]> {
    const levels = await inFacility(facilityId, listLevels);
    return levels.map((level) => level.name.pl);
  }

  describe("a new facility", () => {
    it("starts with Entry level, Medium level and Advanced, named in all three languages", async () => {
      const facilityId = await createFacility(db, "New facility");

      const levels = await inFacility(facilityId, listLevels);

      // The app's translations of the default names are the reference.
      const defaults = (locale: "pl" | "en" | "uk") => {
        const { entry, medium, advanced } = catalogs[locale].Levels.defaultNames;
        return [entry, medium, advanced];
      };
      const [en, uk] = [defaults("en"), defaults("uk")];
      expect(levels.map((level) => level.name)).toEqual(
        defaults("pl").map((pl, index) => ({ pl, en: en[index], uk: uk[index] })),
      );
    });

    it("gets the defaults however it is created, also by the database owner", async () => {
      const facilityId = randomUUID();
      await owner.query(
        "insert into facility (id, name, updated_at) values ($1, 'Made by a script', now())",
        [facilityId],
      );

      expect(await levelNames(facilityId)).toEqual([
        "Poziom podstawowy",
        "Poziom średni",
        "Poziom zaawansowany",
      ]);
    });

    it("can't be given another facility's defaults by the app", async () => {
      const facilityA = await createFacility(db);
      const facilityB = await createFacility(db);

      await expect(
        inFacility(
          facilityA,
          (tx) => tx.$executeRaw`select insert_default_proficiency_levels(${facilityB}::uuid)`,
        ),
      ).rejects.toThrow(rowLevelSecurityViolation);
      expect(await levelNames(facilityB)).toHaveLength(3);
    });
  });

  describe("a coordinator", () => {
    it("adds a level at the end, with only a Polish name", async () => {
      const facilityId = await createFacility(db);

      const added = await inFacility(facilityId, (tx) =>
        addLevel(tx, { pl: "Mistrzowski", en: null, uk: null }),
      );

      expect(added.name).toEqual({ pl: "Mistrzowski", en: null, uk: null });
      expect((await levelNames(facilityId)).at(-1)).toBe("Mistrzowski");
      expect(await inFacility(facilityId, (tx) => findLevel(tx, added.id))).toEqual(added);
    });

    it("renames a level in every language at once", async () => {
      const facilityId = await createFacility(db);
      const [first] = await inFacility(facilityId, listLevels);
      if (first === undefined) throw new Error("No default level.");

      await inFacility(facilityId, (tx) =>
        renameLevel(tx, first.id, { pl: "Początkujący", en: "Beginners", uk: null }),
      );

      expect(await inFacility(facilityId, (tx) => findLevel(tx, first.id))).toEqual({
        id: first.id,
        name: { pl: "Początkujący", en: "Beginners", uk: null },
      });
    });

    it("moves levels up and down, and the order stays", async () => {
      const facilityId = await createFacility(db);
      const [entry, medium, advanced] = await inFacility(facilityId, listLevels);
      if (entry === undefined || medium === undefined || advanced === undefined) {
        throw new Error("Missing default levels.");
      }

      await inFacility(facilityId, (tx) => moveLevel(tx, advanced.id, "up"));
      expect(await levelNames(facilityId)).toEqual([
        "Poziom podstawowy",
        "Poziom zaawansowany",
        "Poziom średni",
      ]);

      await inFacility(facilityId, (tx) => moveLevel(tx, entry.id, "down"));
      await inFacility(facilityId, (tx) => moveLevel(tx, medium.id, "down"));
      expect(await levelNames(facilityId)).toEqual([
        "Poziom zaawansowany",
        "Poziom podstawowy",
        "Poziom średni",
      ]);
    });

    it("removes a level nothing uses, without a replacement", async () => {
      const facilityId = await createFacility(db);
      const [, medium] = await inFacility(facilityId, listLevels);
      if (medium === undefined) throw new Error("Missing default level.");

      const result = await inFacility(facilityId, (tx) =>
        removeLevel(tx, { levelId: medium.id, replacementLevelId: null }),
      );

      expect(result).toEqual({ moved: 0 });
      expect(await levelNames(facilityId)).toEqual(["Poziom podstawowy", "Poziom zaawansowany"]);
    });

    it("finds nothing for an id that isn't a level's", async () => {
      const facilityId = await createFacility(db);

      expect(await inFacility(facilityId, (tx) => findLevel(tx, "not-an-id"))).toBeNull();
      expect(await inFacility(facilityId, (tx) => findLevel(tx, randomUUID()))).toBeNull();
      for (const levelId of ["not-an-id", randomUUID()]) {
        expect(
          await problemOf(
            inFacility(facilityId, (tx) =>
              renameLevel(tx, levelId, { pl: "X", en: null, uk: null }),
            ),
          ),
        ).toBe("not-found");
        expect(await problemOf(inFacility(facilityId, (tx) => moveLevel(tx, levelId, "up")))).toBe(
          "not-found",
        );
        expect(
          await problemOf(
            inFacility(facilityId, (tx) => removeLevel(tx, { levelId, replacementLevelId: null })),
          ),
        ).toBe("not-found");
      }
    });
  });

  describe("removing a level that groups use", () => {
    async function facilityWithGroups() {
      const facilityId = await createFacility(db);
      const [entry, medium, advanced] = await inFacility(facilityId, listLevels);
      if (entry === undefined || medium === undefined || advanced === undefined) {
        throw new Error("Missing default levels.");
      }
      await inFacility(facilityId, async (tx) => {
        await addFixtureGroups(tx, medium.id, 2);
        await addFixtureGroups(tx, advanced.id, 1);
      });
      return { facilityId, entry, medium, advanced };
    }

    async function groupLevels(facilityId: string): Promise<string[]> {
      const { rows } = await owner.query<{ level_id: string }>(
        "select level_id from level_fixture.thing where facility_id = $1 order by level_id",
        [facilityId],
      );
      return rows.map((row) => row.level_id);
    }

    it("counts the groups that use it", async () => {
      const { facilityId, entry, medium } = await facilityWithGroups();

      const counts = await inFacility(facilityId, async (tx) => ({
        entry: await countLevelUse(tx, entry.id, [fixtureGroups]),
        medium: await countLevelUse(tx, medium.id, [fixtureGroups]),
        withNoUsers: await countLevelUse(tx, medium.id),
        // Ids from a URL: a malformed one never reaches the users' queries.
        malformed: await countLevelUse(tx, "not-an-id", [fixtureGroups]),
      }));

      expect(counts).toEqual({ entry: 0, medium: 2, withNoUsers: 0, malformed: 0 });
    });

    it("needs a replacement, and changes nothing without one", async () => {
      const { facilityId, medium } = await facilityWithGroups();
      const before = await groupLevels(facilityId);

      const problem = await problemOf(
        inFacility(facilityId, (tx) =>
          removeLevel(tx, { levelId: medium.id, replacementLevelId: null }, [fixtureGroups]),
        ),
      );

      expect(problem).toBe("replacement-required");
      expect(await levelNames(facilityId)).toHaveLength(3);
      expect(await groupLevels(facilityId)).toEqual(before);
    });

    it("moves its groups to the replacement and removes it, together", async () => {
      const { facilityId, entry, medium, advanced } = await facilityWithGroups();

      const result = await inFacility(facilityId, (tx) =>
        removeLevel(tx, { levelId: medium.id, replacementLevelId: entry.id }, [fixtureGroups]),
      );

      expect(result).toEqual({ moved: 2 });
      expect(await levelNames(facilityId)).toEqual(["Poziom podstawowy", "Poziom zaawansowany"]);
      expect((await groupLevels(facilityId)).sort()).toEqual(
        [entry.id, entry.id, advanced.id].sort(),
      );
    });

    it("keeps the level and its groups when moving them fails", async () => {
      const { facilityId, entry, medium } = await facilityWithGroups();
      const before = await groupLevels(facilityId);
      const failing: LevelUser = {
        ...fixtureGroups,
        async moveToLevel(tx, from, to) {
          await fixtureGroups.moveToLevel(tx, from, to);
          throw new Error("moving failed half-way");
        },
      };

      await expect(
        inFacility(facilityId, (tx) =>
          removeLevel(tx, { levelId: medium.id, replacementLevelId: entry.id }, [
            fixtureGroups,
            failing,
          ]),
        ),
      ).rejects.toThrow("moving failed half-way");

      expect(await levelNames(facilityId)).toHaveLength(3);
      expect(await groupLevels(facilityId)).toEqual(before);
    });

    it("can't be done by deleting the level directly while groups use it", async () => {
      const { facilityId, medium } = await facilityWithGroups();

      await expect(
        inFacility(facilityId, (tx) => tx.proficiencyLevel.delete({ where: { id: medium.id } })),
      ).rejects.toThrow();
      expect(await levelNames(facilityId)).toHaveLength(3);
    });

    it("refuses the level itself as its own replacement", async () => {
      const { facilityId, medium } = await facilityWithGroups();

      expect(
        await problemOf(
          inFacility(facilityId, (tx) =>
            removeLevel(tx, { levelId: medium.id, replacementLevelId: medium.id }, [fixtureGroups]),
          ),
        ),
      ).toBe("invalid-replacement");
    });
  });

  describe("the last level", () => {
    async function facilityWithLevels(count: number) {
      const facilityId = await createFacility(db);
      const levels = await inFacility(facilityId, listLevels);
      for (const level of levels.slice(count)) {
        await inFacility(facilityId, (tx) =>
          removeLevel(tx, { levelId: level.id, replacementLevelId: null }),
        );
      }
      return { facilityId, levels: levels.slice(0, count) };
    }

    it("can't be removed", async () => {
      const { facilityId, levels } = await facilityWithLevels(1);
      const [only] = levels;
      if (only === undefined) throw new Error("No level left.");

      expect(
        await problemOf(
          inFacility(facilityId, (tx) =>
            removeLevel(tx, { levelId: only.id, replacementLevelId: null }),
          ),
        ),
      ).toBe("last-level");
      expect(await levelNames(facilityId)).toEqual(["Poziom podstawowy"]);
    });

    it("stays when two coordinators remove the last two levels at the same time", async () => {
      const { facilityId, levels } = await facilityWithLevels(2);
      // Each removal pauses after reading the levels, until the other one
      // has too, or 500 ms have passed (when the other waits for a lock).
      // Without the lock, both would see two levels and remove one each.
      let arrived = 0;
      let bothArrived: () => void = () => undefined;
      const barrier = new Promise<void>((resolve) => {
        bothArrived = resolve;
      });
      const pausing: LevelUser = {
        name: "pause",
        async countUsing() {
          arrived += 1;
          if (arrived === 2) bothArrived();
          await Promise.race([barrier, new Promise((resolve) => setTimeout(resolve, 500))]);
          return 0;
        },
        moveToLevel: () => Promise.resolve(0),
      };

      const outcomes = await Promise.all(
        levels.map((level) =>
          problemOf(
            inFacility(facilityId, (tx) =>
              removeLevel(tx, { levelId: level.id, replacementLevelId: null }, [pausing]),
            ),
          ),
        ),
      );

      expect(outcomes.sort()).toEqual(["last-level", "succeeded"]);
      expect(await levelNames(facilityId)).toHaveLength(1);
    });
  });

  describe("facility separation", () => {
    it("shows, changes and accepts nothing of another facility's levels", async () => {
      const facilityA = await createFacility(db, "Facility A");
      const facilityB = await createFacility(db, "Facility B");
      const [levelOfB] = await inFacility(facilityB, listLevels);
      const [entryOfA, mediumOfA] = await inFacility(facilityA, listLevels);
      if (levelOfB === undefined || entryOfA === undefined || mediumOfA === undefined) {
        throw new Error("Missing default levels.");
      }

      const seenFromA = await inFacility(facilityA, async (tx) => ({
        listed: (await listLevels(tx)).map((level) => level.id),
        found: await findLevel(tx, levelOfB.id),
      }));
      expect(seenFromA.listed).not.toContain(levelOfB.id);
      expect(seenFromA.found).toBeNull();

      const attempts = {
        rename: await problemOf(
          inFacility(facilityA, (tx) =>
            renameLevel(tx, levelOfB.id, { pl: "Hacked", en: null, uk: null }),
          ),
        ),
        move: await problemOf(inFacility(facilityA, (tx) => moveLevel(tx, levelOfB.id, "down"))),
        remove: await problemOf(
          inFacility(facilityA, (tx) =>
            removeLevel(tx, { levelId: levelOfB.id, replacementLevelId: null }),
          ),
        ),
        replaceWithB: await problemOf(
          inFacility(facilityA, (tx) =>
            removeLevel(tx, { levelId: mediumOfA.id, replacementLevelId: levelOfB.id }),
          ),
        ),
      };
      expect(attempts).toEqual({
        rename: "not-found",
        move: "not-found",
        remove: "not-found",
        replaceWithB: "invalid-replacement",
      });

      const { rows } = await owner.query<{ name_pl: string }>(
        "select name_pl from proficiency_level where id = $1",
        [levelOfB.id],
      );
      expect(rows).toEqual([{ name_pl: "Poziom podstawowy" }]);
      expect(await levelNames(facilityA)).toHaveLength(3);
    });

    it("can't write a level into another facility", async () => {
      const facilityA = await createFacility(db);
      const facilityB = await createFacility(db);

      await expect(
        inFacility(facilityA, (tx) =>
          tx.proficiencyLevel.create({
            data: { facilityId: facilityB, namePl: "Wtrącony", position: 9 },
          }),
        ),
      ).rejects.toThrow(rowLevelSecurityViolation);
      expect(await levelNames(facilityB)).toHaveLength(3);
    });

    it("shows no levels with no facility selected", async () => {
      await createFacility(db);

      expect(await db.proficiencyLevel.findMany()).toEqual([]);
    });
  });

  describe("who may manage levels", () => {
    async function personWith(facilityId: string, kinds: readonly FacilityRoleKind[]) {
      const personId = await createPerson(db);
      for (const kind of kinds) await addRole(db, facilityId, personId, kind);
      return { personId };
    }

    it("lets a coordinator in, whatever other role they hold", async () => {
      const facilityId = await createFacility(db);
      const coachCoordinator = await personWith(facilityId, ["COACH", "COORDINATOR"]);

      const access = await requireLevelManager(db, coachCoordinator, facilityId);

      expect(access.roles).toContain("COORDINATOR");
    });

    it.each<FacilityRoleKind>(["STAFF", "COACH", "MEMBER", "PARENT"])(
      "refuses someone who is only %s",
      async (kind) => {
        const facilityId = await createFacility(db);
        const person = await personWith(facilityId, [kind]);

        await expect(requireLevelManager(db, person, facilityId)).rejects.toMatchObject({
          reason: "role-not-allowed",
        });
      },
    );

    it("refuses a coordinator of another facility", async () => {
      const facilityA = await createFacility(db);
      const facilityB = await createFacility(db);
      const coordinatorOfB = await personWith(facilityB, ["COORDINATOR"]);

      await expect(requireLevelManager(db, coordinatorOfB, facilityA)).rejects.toMatchObject({
        reason: "no-role",
      });
    });
  });
});
