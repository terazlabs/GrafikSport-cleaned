import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFacility } from "@/__test-utils__/facility-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { createDatabaseClient } from "@/lib/db/client";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";

import {
  addSpace,
  archiveSpace,
  findChoosableSpace,
  listChoosableSpaces,
  listSpaces,
  renameSpace,
} from "./spaces";

const now = new Date("2026-11-30T12:00:00Z");

describe("spaces", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  async function ownerSeesSpace(id: string) {
    const { rows } = await owner.query<{ facility_id: string; name: string }>(
      "select facility_id, name from space where id = $1",
      [id],
    );
    return rows[0];
  }

  describe("facility separation", () => {
    let facilityA: string;
    let facilityB: string;
    let spaceAtB: string;

    beforeAll(async () => {
      facilityA = await createFacility(db, "Facility A");
      facilityB = await createFacility(db, "Facility B");
      await createSpace(db, facilityA, { name: "Kort A" });
      spaceAtB = await createSpace(db, facilityB, { name: "Kort B" });
    });

    it("lists only the selected facility's spaces", async () => {
      const [all, choosable] = await withFacility(db, facilityA, async (tx) => [
        await listSpaces(tx),
        await listChoosableSpaces(tx),
      ]);
      expect(all.map((s) => s.name)).toEqual(["Kort A"]);
      expect(choosable.map((s) => s.name)).toEqual(["Kort A"]);
    });

    it("never finds, renames or archives another facility's space", async () => {
      const results = await withFacility(db, facilityA, async (tx) => ({
        found: await findChoosableSpace(tx, spaceAtB),
        renamed: await renameSpace(tx, spaceAtB, "Taken over"),
        archived: await archiveSpace(tx, spaceAtB, now),
        updated: await tx.space.updateMany({ where: { id: spaceAtB }, data: { name: "X" } }),
      }));

      expect(results).toEqual({
        found: null,
        renamed: { ok: false, problem: "notFound" },
        archived: { ok: false, problem: "notFound" },
        updated: { count: 0 },
      });
      expect(await ownerSeesSpace(spaceAtB)).toEqual({ facility_id: facilityB, name: "Kort B" });
    });

    it("can't create a space for another facility", async () => {
      await expect(
        withFacility(db, facilityA, (tx) =>
          tx.space.create({ data: { facilityId: facilityB, name: "Sneaky" } }),
        ),
      ).rejects.toThrow(/row-level security/);
    });

    it("shows no spaces when no facility is selected", async () => {
      expect(await db.space.findMany()).toEqual([]);
    });

    it("doesn't let the app delete a space, so its history stays", async () => {
      await expect(
        withFacility(db, facilityB, (tx) => tx.space.delete({ where: { id: spaceAtB } })),
      ).rejects.toThrow(/permission denied/);
      expect(await ownerSeesSpace(spaceAtB)).toBeDefined();
    });
  });

  describe("adding, renaming and archiving", () => {
    let facility: string;

    beforeAll(async () => {
      facility = await createFacility(db, "Spaces club");
    });

    const inFacility = <T>(work: (tx: FacilityTransaction) => Promise<T>) =>
      withFacility(db, facility, work);

    it("adds a space with a normalized name, active", async () => {
      const result = await inFacility((tx) => addSpace(tx, "  Kort   centralny "));
      expect(result).toEqual({
        ok: true,
        space: { id: expect.any(String) as string, name: "Kort centralny", archivedAt: null },
      });
    });

    it("refuses an empty, too long or already used name, and adds nothing", async () => {
      await inFacility((tx) => addSpace(tx, "Hala"));
      const results = await inFacility(async (tx) => [
        await addSpace(tx, "   "),
        await addSpace(tx, "x".repeat(61)),
        await addSpace(tx, "HALA"),
      ]);
      expect(results).toEqual([
        { ok: false, problem: "empty" },
        { ok: false, problem: "tooLong" },
        { ok: false, problem: "taken" },
      ]);
      const names = (await inFacility(listSpaces)).map((s) => s.name);
      expect(names.filter((n) => n.toLowerCase() === "hala")).toEqual(["Hala"]);
    });

    it("renames an active space, also to the same name in another case", async () => {
      const id = await createSpace(db, facility, { name: "Basen 1" });
      expect(await inFacility((tx) => renameSpace(tx, id, "BASEN 1"))).toMatchObject({
        ok: true,
        space: { name: "BASEN 1" },
      });
      expect(await inFacility((tx) => renameSpace(tx, id, "Tor 1"))).toMatchObject({
        ok: true,
        space: { id, name: "Tor 1" },
      });
    });

    it("refuses renaming to another active space's name, or a bad name", async () => {
      await createSpace(db, facility, { name: "Sala A" });
      const id = await createSpace(db, facility, { name: "Sala B" });
      expect(await inFacility((tx) => renameSpace(tx, id, "sala a"))).toEqual({
        ok: false,
        problem: "taken",
      });
      expect(await inFacility((tx) => renameSpace(tx, id, ""))).toEqual({
        ok: false,
        problem: "empty",
      });
      expect((await ownerSeesSpace(id))?.name).toBe("Sala B");
    });

    it("archives a space: it stays listed but can no longer be chosen or renamed", async () => {
      const id = await createSpace(db, facility, { name: "Kort stary" });
      const archived = await inFacility((tx) => archiveSpace(tx, id, now));
      expect(archived).toEqual({ ok: true, space: { id, name: "Kort stary", archivedAt: now } });

      const after = await inFacility(async (tx) => ({
        listed: (await listSpaces(tx)).find((s) => s.id === id),
        choosable: (await listChoosableSpaces(tx)).some((s) => s.id === id),
        found: await findChoosableSpace(tx, id),
        renamed: await renameSpace(tx, id, "Kort nowy"),
        again: await archiveSpace(tx, id, new Date("2026-12-01T00:00:00Z")),
      }));
      expect(after).toEqual({
        listed: { id, name: "Kort stary", archivedAt: now },
        choosable: false,
        found: null,
        renamed: { ok: false, problem: "notFound" },
        again: { ok: true, space: { id, name: "Kort stary", archivedAt: now } },
      });
    });

    it("lets a new space take an archived space's name", async () => {
      await createSpace(db, facility, { name: "Kort 7", archived: true });
      expect(await inFacility((tx) => addSpace(tx, "Kort 7"))).toMatchObject({ ok: true });
    });

    it("treats an unknown or malformed id as not found", async () => {
      const results = await inFacility(async (tx) => [
        await findChoosableSpace(tx, "not-a-uuid"),
        await renameSpace(tx, randomUUID(), "Name"),
        await archiveSpace(tx, "not-a-uuid", now),
        await archiveSpace(tx, randomUUID(), now),
      ]);
      expect(results).toEqual([
        null,
        { ok: false, problem: "notFound" },
        { ok: false, problem: "notFound" },
        { ok: false, problem: "notFound" },
      ]);
    });

    it("lists active spaces first, each part in natural name order", async () => {
      const club = await createFacility(db, "Order club");
      await createSpace(db, club, { name: "Kort 10" });
      await createSpace(db, club, { name: "Kort 2" });
      await createSpace(db, club, { name: "Archiwum", archived: true });
      await createSpace(db, club, { name: "Basen" });

      const [all, choosable] = await withFacility(db, club, async (tx) => [
        await listSpaces(tx),
        await listChoosableSpaces(tx),
      ]);
      expect(all.map((s) => s.name)).toEqual(["Basen", "Kort 2", "Kort 10", "Archiwum"]);
      expect(choosable).toEqual([
        { id: expect.any(String) as string, name: "Basen" },
        { id: expect.any(String) as string, name: "Kort 2" },
        { id: expect.any(String) as string, name: "Kort 10" },
      ]);
    });
  });

  describe("in the database itself", () => {
    let facility: string;

    beforeAll(async () => {
      facility = await createFacility(db, "Constraint club");
    });

    it("lets only one of two coordinators adding the same name at once succeed", async () => {
      const results = await Promise.all([
        withFacility(db, facility, (tx) => addSpace(tx, "Kort wyścigowy")),
        withFacility(db, facility, (tx) => addSpace(tx, "kort wyścigowy")),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, problem: "taken" }]);

      const { rows } = await owner.query(
        "select 1 from space where facility_id = $1 and lower(name) = 'kort wyścigowy'",
        [facility],
      );
      expect(rows).toHaveLength(1);
    });

    it("lets only one of two renames to the same name at once succeed", async () => {
      const first = await createSpace(db, facility, { name: "Sala 1" });
      const second = await createSpace(db, facility, { name: "Sala 2" });
      const results = await Promise.all([
        withFacility(db, facility, (tx) => renameSpace(tx, first, "Sala główna")),
        withFacility(db, facility, (tx) => renameSpace(tx, second, "Sala główna")),
      ]);
      expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, problem: "taken" }]);
    });

    it("passes on other database errors, such as a facility that doesn't exist", async () => {
      await expect(withFacility(db, randomUUID(), (tx) => addSpace(tx, "Kort"))).rejects.toThrow(
        /foreign key/i,
      );
    });

    it("refuses two active spaces with the same name, even written directly", async () => {
      await createSpace(db, facility, { name: "Hala 1" });
      await expect(createSpace(db, facility, { name: "HALA 1" })).rejects.toThrow();
    });

    it("refuses a name that isn't trimmed, is empty or is too long", async () => {
      for (const name of [" Kort", "", "x".repeat(61)]) {
        await expect(createSpace(db, facility, { name })).rejects.toThrow(/space_name/);
      }
    });

    it("can be referenced together with its facility", async () => {
      const { rows } = await owner.query<{ name: string }>(
        `select indexname as name from pg_catalog.pg_indexes
          where tablename = 'space' and indexdef like 'CREATE UNIQUE INDEX%(facility_id, id)'`,
      );
      expect(rows.map((r) => r.name)).toEqual(["space_facility_id_id_key"]);
    });
  });
});
