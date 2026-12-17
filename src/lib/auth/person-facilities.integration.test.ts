import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { testAppDatabaseUrl } from "@/__test-utils__/test-database-url";
import { createDatabaseClient } from "@/lib/db/client";

import { personFacilities } from "./person-facilities";

// The home page's list of facilities (migration 20261201150000_person_facilities):
// only the signed-in login's person's facilities, by name, through the
// application's own role.
describe("personFacilities", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());

  afterAll(async () => {
    await db.$disconnect();
  });

  async function loginFor(personId: string, name: string): Promise<string> {
    const user = await db.authUser.create({
      data: { name, email: `${randomUUID()}@example.test`, emailVerified: true, personId },
    });
    return user.id;
  }

  it("lists each facility where the person has a role, by name, once", async () => {
    const alpha = await createFacility(db, "Alpha club");
    const beta = await createFacility(db, "Beta club");
    const person = await createPerson(db, "Tomasz");
    await addRole(db, beta, person, "MEMBER");
    await addRole(db, beta, person, "COACH");
    await addRole(db, alpha, person, "MEMBER");

    const list = await personFacilities(db, await loginFor(person, "Tomasz"));

    expect(list).toEqual([
      { id: alpha, name: "Alpha club" },
      { id: beta, name: "Beta club" },
    ]);
  });

  it("never shows facilities where someone else has the roles", async () => {
    const mine = await createFacility(db, "Mine club");
    const theirs = await createFacility(db, "Theirs club");
    const person = await createPerson(db, "Anna");
    const other = await createPerson(db, "Piotr");
    await addRole(db, mine, person, "MEMBER");
    await addRole(db, theirs, other, "MEMBER");

    const list = await personFacilities(db, await loginFor(person, "Anna"));

    expect(list.map((facility) => facility.id)).toEqual([mine]);
  });

  it("gives an empty list to a person with no roles, and to an unknown login", async () => {
    const person = await createPerson(db, "Ewa");

    expect(await personFacilities(db, await loginFor(person, "Ewa"))).toEqual([]);
    expect(await personFacilities(db, randomUUID())).toEqual([]);
  });
});
