import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";

import { facilitySettings, saveAbsenceSettings } from "./facility-settings";

describe("absence settings", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  /** A facility with a coordinator, a coach and a member, plus a coordinator of another facility. */
  async function setUp(name: string) {
    const facilityId = await createFacility(db, name);
    const coordinator = { personId: await createPerson(db, "Kora") };
    await addRole(db, facilityId, coordinator.personId, "COORDINATOR");
    const coach = { personId: await createPerson(db, "Cezary") };
    await addRole(db, facilityId, coach.personId, "COACH");
    const member = { personId: await createPerson(db, "Maja") };
    await addRole(db, facilityId, member.personId, "MEMBER");
    return { facilityId, coordinator, coach, member };
  }

  async function storedSettings(facilityId: string) {
    const { rows } = await owner.query<{
      absence_notice_hours: number;
      make_up_validity_days: number;
    }>("select absence_notice_hours, make_up_validity_days from facility where id = $1", [
      facilityId,
    ]);
    return rows[0];
  }

  it("gives a new facility the defaults: 24 hours and 30 days", async () => {
    const { facilityId, coordinator } = await setUp("Klub Domyślny");
    expect(await facilitySettings(db, coordinator, facilityId)).toMatchObject({
      absenceNoticeHours: 24,
      makeUpValidityDays: 30,
    });
    expect(await storedSettings(facilityId)).toEqual({
      absence_notice_hours: 24,
      make_up_validity_days: 30,
    });
  });

  it("keeps each facility's settings apart: facility B keeps its own values", async () => {
    const facilityA = await setUp("Klub A");
    const facilityB = await setUp("Klub B");

    expect(
      await saveAbsenceSettings(db, facilityA.coordinator, facilityA.facilityId, {
        noticeHours: "48",
        makeUpValidityDays: "14",
      }),
    ).toEqual({ ok: true, settings: { noticeHours: 48, makeUpValidityDays: 14 } });

    expect(await facilitySettings(db, facilityA.coordinator, facilityA.facilityId)).toMatchObject({
      absenceNoticeHours: 48,
      makeUpValidityDays: 14,
    });
    expect(await facilitySettings(db, facilityB.coordinator, facilityB.facilityId)).toMatchObject({
      absenceNoticeHours: 24,
      makeUpValidityDays: 30,
    });
    expect(await storedSettings(facilityB.facilityId)).toEqual({
      absence_notice_hours: 24,
      make_up_validity_days: 30,
    });
  });

  it("accepts the bounds themselves: 0 hours and 365 days, then 168 hours and 1 day", async () => {
    const { facilityId, coordinator } = await setUp("Klub Granice");
    expect(
      await saveAbsenceSettings(db, coordinator, facilityId, {
        noticeHours: "0",
        makeUpValidityDays: "365",
      }),
    ).toMatchObject({ ok: true });
    expect(await storedSettings(facilityId)).toEqual({
      absence_notice_hours: 0,
      make_up_validity_days: 365,
    });

    expect(
      await saveAbsenceSettings(db, coordinator, facilityId, {
        noticeHours: 168,
        makeUpValidityDays: 1,
      }),
    ).toMatchObject({ ok: true });
    expect(await storedSettings(facilityId)).toEqual({
      absence_notice_hours: 168,
      make_up_validity_days: 1,
    });
  });

  it("refuses values out of bounds with every problem, and keeps the old settings", async () => {
    const { facilityId, coordinator } = await setUp("Klub Zbyt Duży");
    await saveAbsenceSettings(db, coordinator, facilityId, {
      noticeHours: "36",
      makeUpValidityDays: "21",
    });

    expect(
      await saveAbsenceSettings(db, coordinator, facilityId, {
        noticeHours: "169",
        makeUpValidityDays: "0",
      }),
    ).toEqual({
      ok: false,
      issues: [
        { field: "noticeHours", problem: "outOfRange" },
        { field: "makeUpValidityDays", problem: "outOfRange" },
      ],
    });
    expect(await storedSettings(facilityId)).toEqual({
      absence_notice_hours: 36,
      make_up_validity_days: 21,
    });
  });

  it("refuses a value that is not a whole number and saves nothing", async () => {
    const { facilityId, coordinator } = await setUp("Klub Ułamek");
    expect(
      await saveAbsenceSettings(db, coordinator, facilityId, {
        noticeHours: "24,5",
        makeUpValidityDays: "30",
      }),
    ).toEqual({ ok: false, issues: [{ field: "noticeHours", problem: "notWhole" }] });
    expect(await storedSettings(facilityId)).toEqual({
      absence_notice_hours: 24,
      make_up_validity_days: 30,
    });
  });

  it("refuses coaches, members, another facility's coordinator and people signed out, and changes nothing", async () => {
    const facilityA = await setUp("Klub Obcy A");
    const facilityB = await setUp("Klub Obcy B");
    const attempt = { noticeHours: "72", makeUpValidityDays: "60" };

    for (const person of [facilityA.coach, facilityA.member, facilityB.coordinator, null]) {
      await expect(
        saveAbsenceSettings(db, person, facilityA.facilityId, attempt),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(facilitySettings(db, person, facilityA.facilityId)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
    }
    expect(await storedSettings(facilityA.facilityId)).toEqual({
      absence_notice_hours: 24,
      make_up_validity_days: 30,
    });
  });
});
