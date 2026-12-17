import { randomUUID } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { PrismaClient } from "@/generated/prisma/client";

import { createDatabaseClient } from "./client";
import { withFacility } from "./facility-scope";

const rowLevelSecurityViolation = /row-level security/;

describe("facility separation", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  let facilityA: string;
  let facilityB: string;
  let roleAtB: string;
  let personAtA: string;
  let personAtB: string;
  let personAtBoth: string;

  beforeAll(async () => {
    await owner.connect();
    facilityA = await createFacility(db, "Facility A");
    facilityB = await createFacility(db, "Facility B");
    personAtA = await createPerson(db, "Ada");
    personAtB = await createPerson(db, "Bea");
    personAtBoth = await createPerson(db, "Cyd");
    await addRole(db, facilityA, personAtA, "MEMBER");
    roleAtB = await addRole(db, facilityB, personAtB, "COACH");
    await addRole(db, facilityA, personAtBoth, "COACH");
    await addRole(db, facilityB, personAtBoth, "PARENT");
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  async function ownerSees(table: "facility" | "facility_role", id: string) {
    const { rows } = await owner.query<Record<string, unknown>>(
      `select * from ${table} where id = $1`,
      [id],
    );
    return rows[0];
  }

  it("connects as a role that can't bypass row-level security", async () => {
    const [role] = await db.$queryRaw<
      { user: string; superuser: boolean; bypass: boolean; owns: number }[]
    >`select current_user as user, rolsuper as superuser, rolbypassrls as bypass,
             (select count(*)::int from pg_catalog.pg_class c where c.relowner = r.oid) as owns
        from pg_catalog.pg_roles r where rolname = current_user`;
    expect(role).toEqual({ user: "grafiksport_app", superuser: false, bypass: false, owns: 0 });
  });

  describe("given facility A is selected", () => {
    it("reads only facility A's own rows", async () => {
      const { facilities, roles } = await withFacility(db, facilityA, async (tx) => ({
        facilities: await tx.facility.findMany(),
        roles: await tx.facilityRole.findMany(),
      }));

      expect(facilities.map((f) => f.id)).toEqual([facilityA]);
      expect(roles.length).toBe(2);
      expect(roles.every((r) => r.facilityId === facilityA)).toBe(true);
    });

    it("finds nothing of facility B's, even by id", async () => {
      const found = await withFacility(db, facilityA, async (tx) => ({
        facility: await tx.facility.findUnique({ where: { id: facilityB } }),
        role: await tx.facilityRole.findUnique({ where: { id: roleAtB } }),
        raw: await tx.$queryRaw<
          unknown[]
        >`select * from facility_role where facility_id = ${facilityB}::uuid`,
      }));

      expect(found).toEqual({ facility: null, role: null, raw: [] });
    });

    it("changes and deletes nothing of facility B's", async () => {
      const changed = await withFacility(db, facilityA, async (tx) => ({
        renamed: await tx.facility.updateMany({
          where: { id: facilityB },
          data: { name: "Hacked" },
        }),
        deletedFacility: await tx.facility.deleteMany({ where: { id: facilityB } }),
        roleChanged: await tx.facilityRole.updateMany({
          where: { id: roleAtB },
          data: { kind: "STAFF" },
        }),
        roleDeleted: await tx.facilityRole.deleteMany({ where: { id: roleAtB } }),
      }));

      expect(changed).toEqual({
        renamed: { count: 0 },
        deletedFacility: { count: 0 },
        roleChanged: { count: 0 },
        roleDeleted: { count: 0 },
      });
      expect(await ownerSees("facility", facilityB)).toMatchObject({ name: "Facility B" });
      expect(await ownerSees("facility_role", roleAtB)).toMatchObject({ kind: "COACH" });
    });

    it("can't write a row into facility B", async () => {
      await expect(
        withFacility(db, facilityA, (tx) =>
          tx.facilityRole.create({
            data: { facilityId: facilityB, personId: personAtA, kind: "MEMBER" },
          }),
        ),
      ).rejects.toThrow(rowLevelSecurityViolation);
      await expect(
        withFacility(db, facilityA, (tx) =>
          tx.facility.create({ data: { id: facilityB, name: "Duplicate of B" } }),
        ),
      ).rejects.toThrow(rowLevelSecurityViolation);
    });

    it("can't move its own rows into facility B", async () => {
      const ownRole = await withFacility(db, facilityA, (tx) =>
        tx.facilityRole.findFirstOrThrow({ where: { personId: personAtA } }),
      );

      await expect(
        withFacility(db, facilityA, (tx) =>
          tx.facilityRole.update({ where: { id: ownRole.id }, data: { facilityId: facilityB } }),
        ),
      ).rejects.toThrow(rowLevelSecurityViolation);
      expect(await ownerSees("facility_role", ownRole.id)).toMatchObject({
        facility_id: facilityA,
      });
    });

    it("writes new facility rows into facility A without naming it", async () => {
      const newcomer = await createPerson(db, "Dot");
      const role = await withFacility(db, facilityA, (tx) =>
        tx.facilityRole.create({ data: { personId: newcomer, kind: "MEMBER" } }),
      );

      expect(role.facilityId).toBe(facilityA);
    });

    it("sees only the people with a role at facility A", async () => {
      const people = await withFacility(db, facilityA, (tx) =>
        tx.person.findMany({ where: { id: { in: [personAtA, personAtB, personAtBoth] } } }),
      );

      expect(people.map((p) => p.id).sort()).toEqual([personAtA, personAtBoth].sort());
    });

    it("doesn't reveal a shared person's roles at facility B", async () => {
      const roles = await withFacility(db, facilityA, (tx) =>
        tx.facilityRole.findMany({ where: { personId: personAtBoth } }),
      );

      expect(roles.map((r) => r.kind)).toEqual(["COACH"]);
    });

    it("can't create, change or delete people", async () => {
      const result = await withFacility(db, facilityA, async (tx) => ({
        changed: await tx.person.updateMany({
          where: { id: personAtA },
          data: { givenName: "Changed" },
        }),
        deleted: await tx.person.deleteMany({ where: { id: personAtA } }),
      }));
      expect(result).toEqual({ changed: { count: 0 }, deleted: { count: 0 } });

      await expect(
        withFacility(db, facilityA, (tx) =>
          tx.person.create({ data: { givenName: "New", familyName: "Person" } }),
        ),
      ).rejects.toThrow(rowLevelSecurityViolation);
    });
  });

  describe("given no facility is selected", () => {
    it("returns no rows from facility-owned tables", async () => {
      const result = {
        facilities: await db.facility.findMany(),
        roles: await db.facilityRole.findMany(),
        byId: await db.facility.findUnique({ where: { id: facilityA } }),
        raw: await db.$queryRaw<unknown[]>`select * from facility_role`,
      };

      expect(result).toEqual({ facilities: [], roles: [], byId: null, raw: [] });
    });

    it("changes and deletes nothing in facility-owned tables", async () => {
      const result = {
        renamed: await db.facility.updateMany({ data: { name: "Hacked" } }),
        deleted: await db.facilityRole.deleteMany(),
      };

      expect(result).toEqual({ renamed: { count: 0 }, deleted: { count: 0 } });
      expect(await ownerSees("facility", facilityA)).toMatchObject({ name: "Facility A" });
    });

    it("can't write facility-owned rows", async () => {
      await expect(
        db.facility.create({ data: { id: randomUUID(), name: "Unscoped" } }),
      ).rejects.toThrow(rowLevelSecurityViolation);
      await expect(
        db.facilityRole.create({
          data: { facilityId: facilityA, personId: personAtA, kind: "STAFF" },
        }),
      ).rejects.toThrow(rowLevelSecurityViolation);
    });

    it("works with people's global records", async () => {
      const person = await db.person.update({
        where: { id: personAtB },
        data: { phone: "+48 600 000 000" },
      });

      expect(person.phone).toBe("+48 600 000 000");
    });
  });

  describe("the selected facility", () => {
    it("ends with its transaction, even on a reused connection", async () => {
      // One connection, so the next query must reuse the scoped one.
      const single = new PrismaClient({
        adapter: new PrismaPg({ connectionString: testAppDatabaseUrl(), max: 1 }),
      });
      try {
        const inside = await withFacility(single, facilityA, (tx) => tx.facility.count());
        const after = await single.facility.count();
        expect({ inside, after }).toEqual({ inside: 1, after: 0 });
      } finally {
        await single.$disconnect();
      }
    });

    it("rolls back the work when it fails", async () => {
      const failed = withFacility(db, facilityA, async (tx) => {
        await tx.facility.update({ where: { id: facilityA }, data: { name: "Half-done" } });
        throw new Error("rule broken");
      });

      await expect(failed).rejects.toThrow("rule broken");
      expect(await ownerSees("facility", facilityA)).toMatchObject({ name: "Facility A" });
    });

    it("can't be widened to all facilities with a crafted value", async () => {
      await expect(
        db.$transaction(async (tx) => {
          await tx.$executeRaw`select set_config('app.facility_id', 'all', true)`;
          return tx.facility.findMany();
        }),
      ).rejects.toThrow(/invalid input syntax for type uuid/);
    });
  });
});
