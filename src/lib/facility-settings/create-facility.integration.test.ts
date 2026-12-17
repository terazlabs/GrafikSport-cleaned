import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { createDatabaseClient } from "@/lib/db/client";

import { createFacilityWithCoordinator, CreateFacilityError } from "./create-facility";

describe("creating a facility", () => {
  const db = createDatabaseClient(testDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  async function newPerson(email: string): Promise<string> {
    const person = await db.person.create({
      data: { givenName: "Kora", familyName: "Nowak", email },
    });
    return person.id;
  }

  /** How many facilities have this name. Other test files add facilities meanwhile. */
  async function facilitiesNamed(name: string): Promise<number> {
    const { rows } = await owner.query<{ count: number }>(
      "select count(*)::int as count from facility where name = $1",
      [name],
    );
    return rows[0]?.count ?? 0;
  }

  async function rolesOf(personId: string): Promise<number> {
    const { rows } = await owner.query<{ count: number }>(
      "select count(*)::int as count from facility_role where person_id = $1",
      [personId],
    );
    return rows[0]?.count ?? 0;
  }

  it("creates the facility with its time zone, and makes the person Coordinator and Staff", async () => {
    const email = `kora-${randomUUID()}@example.test`;
    const personId = await newPerson(email);

    const created = await createFacilityWithCoordinator(db, {
      name: "  Klub   Sportowy ",
      timeZone: "Europe/Kyiv",
      coordinatorEmail: ` ${email.toUpperCase()} `,
    });

    expect(created.personId).toBe(personId);
    const facility = await owner.query<{ name: string; time_zone: string }>(
      "select name, time_zone from facility where id = $1",
      [created.facilityId],
    );
    expect(facility.rows).toEqual([{ name: "Klub Sportowy", time_zone: "Europe/Kyiv" }]);
    const roles = await owner.query<{ person_id: string; kind: string }>(
      "select person_id, kind::text as kind from facility_role where facility_id = $1 order by 2",
      [created.facilityId],
    );
    expect(roles.rows).toEqual([
      { person_id: personId, kind: "COORDINATOR" },
      { person_id: personId, kind: "STAFF" },
    ]);
  });

  it.each([
    [{ name: " ", timeZone: "Europe/Warsaw" }, "invalidName"],
    [{ name: "Refused club", timeZone: "Europe/Warszawa" }, "invalidTimeZone"],
    [{ name: "Refused club", timeZone: "+01:00" }, "invalidTimeZone"],
  ] as const)("refuses %o before writing anything (%s)", async (input, problem) => {
    const email = `ola-${randomUUID()}@example.test`;
    const personId = await newPerson(email);

    await expect(
      createFacilityWithCoordinator(db, { ...input, coordinatorEmail: email }),
    ).rejects.toMatchObject({ name: "CreateFacilityError", problem });
    expect(await facilitiesNamed(input.name.trim())).toBe(0);
    expect(await rolesOf(personId)).toBe(0);
  });

  it("refuses an e-mail nobody has, before writing anything", async () => {
    const name = `Club ${randomUUID()}`;
    const attempt = createFacilityWithCoordinator(db, {
      name,
      timeZone: "Europe/Warsaw",
      coordinatorEmail: `nobody-${randomUUID()}@example.test`,
    });

    await expect(attempt).rejects.toBeInstanceOf(CreateFacilityError);
    await expect(attempt).rejects.toMatchObject({ problem: "personNotFound" });
    expect(await facilitiesNamed(name)).toBe(0);
  });

  it("refuses an e-mail two people share in different case", async () => {
    const id = randomUUID();
    await newPerson(`Twins-${id}@example.test`);
    await newPerson(`twins-${id}@example.test`);

    await expect(
      createFacilityWithCoordinator(db, {
        name: "Club",
        timeZone: "Europe/Warsaw",
        coordinatorEmail: `twins-${id}@example.test`,
      }),
    ).rejects.toMatchObject({ problem: "ambiguousPerson" });
  });
});
