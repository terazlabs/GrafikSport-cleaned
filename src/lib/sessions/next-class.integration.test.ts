import { afterAll, describe, expect, it } from "vitest";

import { createFacility } from "@/__test-utils__/facility-data";
import { createGroup } from "@/__test-utils__/group-data";
import { createSession } from "@/__test-utils__/session-data";
import { testAppDatabaseUrl } from "@/__test-utils__/test-database-url";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";

import { nextClassDate } from "./next-class";

const tuesday = new Date("2026-12-01T17:00:00Z");
const thursday = new Date("2026-12-03T17:00:00Z");

describe("nextClassDate", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());

  afterAll(async () => {
    await db.$disconnect();
  });

  const next = (facilityId: string, groupId: string, now: Date) =>
    withFacility(db, facilityId, (tx) => nextClassDate(tx, groupId, now));

  it("is the local date of the next session that hasn't started", async () => {
    const facilityId = await createFacility(db);
    const { groupId } = await createGroup(db, facilityId);
    await createSession(db, facilityId, { groupId, startsAt: tuesday });
    await createSession(db, facilityId, { groupId, startsAt: thursday });

    expect(await next(facilityId, groupId, new Date("2026-11-30T12:00:00Z"))).toBe("2026-12-01");
    // Once Tuesday's class has started, the next one is Thursday's.
    expect(await next(facilityId, groupId, tuesday)).toBe("2026-12-03");
    expect(await next(facilityId, groupId, thursday)).toBeNull();
  });

  it("skips cancelled sessions", async () => {
    const facilityId = await createFacility(db);
    const { groupId } = await createGroup(db, facilityId);
    await createSession(db, facilityId, { groupId, startsAt: tuesday, cancelled: true });
    await createSession(db, facilityId, { groupId, startsAt: thursday });

    expect(await next(facilityId, groupId, new Date("2026-11-30T12:00:00Z"))).toBe("2026-12-03");
  });

  it("uses the facility's date, not UTC's", async () => {
    const facilityId = await createFacility(db);
    const { groupId } = await createGroup(db, facilityId);
    // 00:30 on 2 December in Warsaw is still 23:30 on the 1st in UTC.
    await createSession(db, facilityId, { groupId, startsAt: new Date("2026-12-01T23:30:00Z") });

    expect(await next(facilityId, groupId, tuesday)).toBe("2026-12-02");
  });

  it("is null for an ended group, a group without sessions, and an unknown group", async () => {
    const facilityId = await createFacility(db);
    const ended = await createGroup(db, facilityId, { ended: true });
    await createSession(db, facilityId, { groupId: ended.groupId, startsAt: tuesday });
    const empty = await createGroup(db, facilityId);

    const before = new Date("2026-11-30T12:00:00Z");
    expect(await next(facilityId, ended.groupId, before)).toBeNull();
    expect(await next(facilityId, empty.groupId, before)).toBeNull();
    expect(await next(facilityId, "00000000-0000-4000-8000-000000000000", before)).toBeNull();
  });

  it("doesn't see another facility's group", async () => {
    const facilityId = await createFacility(db);
    const other = await createFacility(db);
    const { groupId } = await createGroup(db, facilityId);
    await createSession(db, facilityId, { groupId, startsAt: tuesday });

    expect(await next(other, groupId, new Date("2026-11-30T12:00:00Z"))).toBeNull();
  });
});
