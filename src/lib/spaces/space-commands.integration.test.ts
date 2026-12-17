import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";

import {
  addSpaceAsCoordinator,
  archiveSpaceAsCoordinator,
  renameSpaceAsCoordinator,
  spacesScreen,
} from "./space-commands";

const now = new Date("2026-11-30T12:00:00Z");

describe("managing spaces", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  let facility: string;
  let otherFacility: string;
  let coordinator: { personId: string };
  let coordinatorElsewhere: { personId: string };
  let space: string;

  const refused: Record<string, () => { personId: string } | null> = {};

  beforeAll(async () => {
    await owner.connect();
    facility = await createFacility(db, "Klub Tenisowy");
    otherFacility = await createFacility(db, "Other club");
    coordinator = { personId: await createPerson(db, "Kora") };
    await addRole(db, facility, coordinator.personId, "COORDINATOR");
    await addRole(db, facility, coordinator.personId, "STAFF");
    coordinatorElsewhere = { personId: await createPerson(db, "Ewa") };
    await addRole(db, otherFacility, coordinatorElsewhere.personId, "COORDINATOR");

    const coach = { personId: await createPerson(db, "Cezary") };
    await addRole(db, facility, coach.personId, "COACH");
    const staff = { personId: await createPerson(db, "Stefan") };
    await addRole(db, facility, staff.personId, "STAFF");
    const member = { personId: await createPerson(db, "Maja") };
    await addRole(db, facility, member.personId, "MEMBER");

    refused["a coach"] = () => coach;
    refused["staff without coordinator rights"] = () => staff;
    refused["a member"] = () => member;
    refused["another facility's coordinator"] = () => coordinatorElsewhere;
    refused["someone signed out"] = () => null;

    space = await createSpace(db, facility, { name: "Kort 1" });
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  async function spacesInDatabase() {
    const { rows } = await owner.query<{ name: string; archived: boolean }>(
      "select name, archived_at is not null as archived from space where facility_id = $1 order by name",
      [facility],
    );
    return rows;
  }

  it("lets a coordinator see, add, rename and archive spaces", async () => {
    const screen = await spacesScreen(db, coordinator, facility);
    expect(screen.facilityName).toBe("Klub Tenisowy");
    expect(screen.spaces.map((s) => s.name)).toContain("Kort 1");

    const added = await addSpaceAsCoordinator(db, coordinator, facility, "Kort 2");
    if (!added.ok) throw new Error(`Not added: ${added.problem}`);
    expect(
      await renameSpaceAsCoordinator(db, coordinator, facility, added.space.id, "Kort B"),
    ).toMatchObject({ ok: true, space: { name: "Kort B" } });
    expect(
      await archiveSpaceAsCoordinator(db, coordinator, facility, added.space.id, now),
    ).toMatchObject({ ok: true, space: { archivedAt: now } });

    expect(await spacesInDatabase()).toEqual([
      { name: "Kort 1", archived: false },
      { name: "Kort B", archived: true },
    ]);
  });

  for (const who of [
    "a coach",
    "staff without coordinator rights",
    "a member",
    "another facility's coordinator",
    "someone signed out",
  ]) {
    it(`refuses ${who} as if the screen didn't exist, and changes nothing`, async () => {
      const person = refused[who]?.() ?? null;
      const before = await spacesInDatabase();

      for (const attempt of [
        () => spacesScreen(db, person, facility),
        () => addSpaceAsCoordinator(db, person, facility, `New ${randomUUID()}`),
        () => renameSpaceAsCoordinator(db, person, facility, space, "Renamed"),
        () => archiveSpaceAsCoordinator(db, person, facility, space, now),
      ]) {
        await expect(attempt()).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      }
      expect(await spacesInDatabase()).toEqual(before);
    });
  }

  it("refuses a facility id that isn't valid", async () => {
    await expect(spacesScreen(db, coordinator, "not-a-facility")).rejects.toBeInstanceOf(
      FacilityAccessDeniedError,
    );
  });
});
