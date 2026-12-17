import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";

import { facilitySettings, renameFacility } from "./facility-settings";

describe("facility settings", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  let facility: string;
  let coordinator: { personId: string };
  let coach: { personId: string };
  let member: { personId: string };

  beforeAll(async () => {
    await owner.connect();
    facility = await createFacility(db, "Klub Pływacki");
    coordinator = { personId: await createPerson(db, "Kora") };
    await addRole(db, facility, coordinator.personId, "COORDINATOR");
    coach = { personId: await createPerson(db, "Cezary") };
    await addRole(db, facility, coach.personId, "COACH");
    member = { personId: await createPerson(db, "Maja") };
    await addRole(db, facility, member.personId, "MEMBER");
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  async function facilityInDatabase() {
    const { rows } = await owner.query<{ name: string; time_zone: string }>(
      "select name, time_zone from facility where id = $1",
      [facility],
    );
    return rows[0];
  }

  it("shows a coordinator the name, time zone and absence settings", async () => {
    expect(await facilitySettings(db, coordinator, facility)).toEqual({
      name: "Klub Pływacki",
      timeZone: "Europe/Warsaw",
      absenceNoticeHours: 24,
      makeUpValidityDays: 30,
    });
  });

  it("lets a coordinator change the name, stored trimmed", async () => {
    expect(await renameFacility(db, coordinator, facility, "  Klub   Delfin ")).toEqual({
      ok: true,
      name: "Klub Delfin",
    });
    expect(await facilityInDatabase()).toEqual({ name: "Klub Delfin", time_zone: "Europe/Warsaw" });
  });

  it("refuses an empty or too long name and keeps the old one", async () => {
    const before = await facilityInDatabase();
    expect(await renameFacility(db, coordinator, facility, "  ")).toEqual({
      ok: false,
      problem: "empty",
    });
    expect(await renameFacility(db, coordinator, facility, "x".repeat(101))).toEqual({
      ok: false,
      problem: "tooLong",
    });
    expect(await facilityInDatabase()).toEqual(before);
  });

  it("refuses coaches, members and people signed out, and changes nothing", async () => {
    const before = await facilityInDatabase();
    for (const person of [coach, member, null]) {
      await expect(facilitySettings(db, person, facility)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      await expect(renameFacility(db, person, facility, "Hijacked")).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
    }
    expect(await facilityInDatabase()).toEqual(before);
  });
});
