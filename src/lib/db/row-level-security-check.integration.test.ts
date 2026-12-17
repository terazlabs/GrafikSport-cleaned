import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { testDatabaseUrl } from "@/__test-utils__/test-database-url";

import { findRowLevelSecurityProblems } from "./row-level-security-check";

describe("row-level security check", () => {
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
  });

  /** Runs `change` and the check in a transaction that is always rolled back. */
  async function problemsAfter(change: string) {
    await owner.query("begin");
    try {
      await owner.query(change);
      return await findRowLevelSecurityProblems(owner);
    } finally {
      await owner.query("rollback");
    }
  }

  it("finds every table in the migrated database protected", async () => {
    expect(await findRowLevelSecurityProblems(owner)).toEqual([]);
  });

  it("fails when a facility-owned table has row-level security switched off", async () => {
    expect(await problemsAfter("alter table facility_role disable row level security")).toEqual([
      { table: "facility_role", problem: "not enabled" },
    ]);
  });

  it("fails when row-level security isn't forced, so the owner would bypass it", async () => {
    expect(await problemsAfter("alter table facility no force row level security")).toEqual([
      { table: "facility", problem: "not forced" },
    ]);
  });

  it("fails when a table has row-level security but no policies", async () => {
    expect(
      await problemsAfter(
        "create table sneaky (id int); alter table sneaky enable row level security;" +
          "alter table sneaky force row level security",
      ),
    ).toEqual([{ table: "sneaky", problem: "no policies" }]);
  });

  it("fails for a new table added without row-level security", async () => {
    expect(await problemsAfter("create table forgotten (facility_id uuid)")).toEqual([
      { table: "forgotten", problem: "not enabled" },
    ]);
  });
});

describe("the test database", () => {
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
  });

  it("was created fresh for this run", async () => {
    const { rows } = await owner.query<{ oid: number }>(
      "select oid::int as oid from pg_catalog.pg_database where datname = current_database()",
    );
    expect(rows[0]?.oid).toBe(inject("testDatabaseOid"));
  });

  it("has every migration applied, with no manual steps", async () => {
    const migrations = await owner.query<{ name: string; finished: boolean }>(
      "select migration_name as name, finished_at is not null and rolled_back_at is null as finished from _prisma_migrations",
    );
    const tables = await owner.query<{ name: string }>(
      "select tablename as name from pg_catalog.pg_tables where schemaname = 'public' order by 1",
    );

    expect(migrations.rows.length).toBeGreaterThan(0);
    expect(migrations.rows.every((m) => m.finished)).toBe(true);
    expect(tables.rows.map((t) => t.name)).toEqual(
      expect.arrayContaining(["facility", "facility_role", "person", "space"]),
    );
  });
});
