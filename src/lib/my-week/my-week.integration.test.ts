import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createGroup, createMembership } from "@/__test-utils__/group-data";
import { createSession } from "@/__test-utils__/session-data";
import { testAppDatabaseUrl } from "@/__test-utils__/test-database-url";
import { giveAbsenceNoticeAs, withdrawAbsenceNoticeAs } from "@/lib/absences/absence-commands";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";
import { askToJoinAs } from "@/lib/requests/request-commands";
import { bookMakeUpAs, cancelMakeUpAs } from "@/lib/make-ups/make-up-commands";
import { myWeekScreenAs } from "./my-week-commands";

const now = new Date("2026-12-01T10:00:00.000Z"); // Tuesday 11:00 in Warsaw
const inThreeDays = new Date("2026-12-04T17:00:00.000Z"); // Friday 18:00 in Warsaw
const inTwoHours = new Date("2026-12-01T12:00:00.000Z");

const db = createDatabaseClient(testAppDatabaseUrl());

function as(personId: string) {
  return { userId: personId, personId, name: "Test", email: "test@example.test" };
}

/**
 * A facility with the member Maja in group Tenis (capacity 6, coach Cezary), who
 * has a class in three days (S1) and one in two hours (S2). Group Basen has a
 * class in two days that is full (capacity 1, taken by Xenia), and group Joga a
 * class in three days with free places: the classes a credit can be booked into.
 */
async function fixture() {
  const facilityId = await createFacility(db, `Klub ${randomUUID().slice(0, 8)}`);
  const coach = await createCoach(db, facilityId, "Cezary");
  const tennis = await createGroup(db, facilityId, {
    name: "Tenis",
    capacity: 6,
    coachIds: [coach],
  });
  const maja = await createMembership(db, facilityId, {
    groupId: tennis.groupId,
    startsOn: "2026-01-01",
  });
  const zofia = await createMembership(db, facilityId, {
    groupId: tennis.groupId,
    startsOn: "2026-01-01",
  });
  const s1 = await createSession(db, facilityId, {
    groupId: tennis.groupId,
    startsAt: inThreeDays,
  });
  const s2 = await createSession(db, facilityId, { groupId: tennis.groupId, startsAt: inTwoHours });

  const pool = await createGroup(db, facilityId, { name: "Basen", capacity: 1, coachIds: [coach] });
  const xenia = await createMembership(db, facilityId, {
    groupId: pool.groupId,
    startsOn: "2026-01-01",
  });
  const full = await createSession(db, facilityId, {
    groupId: pool.groupId,
    startsAt: new Date("2026-12-03T17:00:00.000Z"),
  });

  const yoga = await createGroup(db, facilityId, { name: "Joga", capacity: 5, coachIds: [coach] });
  const free = await createSession(db, facilityId, {
    groupId: yoga.groupId,
    startsAt: new Date("2026-12-02T17:00:00.000Z"),
  });

  return {
    facilityId,
    maja: maja.personId,
    zofia: zofia.personId,
    xenia: xenia.personId,
    s1,
    s2,
    full,
    free,
  };
}

describe("my week's classes", () => {
  it("lists my classes in the next two weeks, with 'I'll miss this' and its deadline", async () => {
    const f = await fixture();
    const week = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    expect(week.classes.map((item) => item.sessionId)).toEqual([f.s2, f.s1]);
    expect(week.classes[1]).toMatchObject({
      kind: "member",
      canMiss: true,
      inTimeNow: true,
      notice: null,
    });
    expect(week.classes[1]?.deadline).toEqual(new Date("2026-12-03T17:00:00.000Z"));
  });

  it("says a notice given now is late when the class starts in two hours", async () => {
    const f = await fixture();
    const week = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    expect(week.classes[0]).toMatchObject({ sessionId: f.s2, canMiss: true, inTimeNow: false });
  });

  it("shows only my own notices, never another member's", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(db, as(f.zofia), f.facilityId, f.s1, f.zofia, now);
    const mine = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    expect(mine.classes.find((item) => item.sessionId === f.s1)?.notice).toBeNull();
    const theirs = await myWeekScreenAs(db, as(f.zofia), f.facilityId, now);
    expect(theirs.classes.find((item) => item.sessionId === f.s1)?.notice).toMatchObject({
      inTime: true,
    });
  });
});

describe("'I'll miss this' and 'Coming after all'", () => {
  it("gives a notice in time, which earns a credit, and withdraws while the place is free", async () => {
    const f = await fixture();
    const given = await giveAbsenceNoticeAs(db, as(f.maja), f.facilityId, f.s1, f.maja, now);
    expect(given).toEqual({ ok: true, outcome: "given", inTime: true });
    const after = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    const item = after.classes.find((c) => c.sessionId === f.s1);
    expect(item?.notice).toMatchObject({ inTime: true, withdrawable: true });
    expect(item?.canMiss).toBe(false);
    expect(after.credits).toHaveLength(1);
    expect(after.credits[0]?.daysLeft).toBe(33);

    const noticeId = item?.notice?.noticeId ?? "";
    const withdrawn = await withdrawAbsenceNoticeAs(db, as(f.maja), f.facilityId, noticeId, now);
    expect(withdrawn).toEqual({ ok: true, outcome: "withdrawn" });
    const back = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    expect(back.classes.find((c) => c.sessionId === f.s1)?.notice).toBeNull();
    expect(back.credits).toEqual([]);
  });

  it("gives a late notice with no credit", async () => {
    const f = await fixture();
    const given = await giveAbsenceNoticeAs(db, as(f.maja), f.facilityId, f.s2, f.maja, now);
    expect(given).toEqual({ ok: true, outcome: "given", inTime: false });
    const week = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    expect(week.classes[0]?.notice).toMatchObject({ inTime: false });
    expect(week.credits).toEqual([]);
  });
});

describe("credits, their expiry and the classes they can be booked into", () => {
  it("lists a credit's classes: a free place is 'book', a full class is 'request', and my own groups are left out", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(db, as(f.maja), f.facilityId, f.s1, f.maja, now);
    const week = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    const [credit] = week.credits;
    const byId = new Map(
      credit?.candidates.map((candidate) => [candidate.sessionId, candidate.action]),
    );
    expect(byId.get(f.free)).toBe("book");
    expect(byId.get(f.full)).toBe("request");
    expect(byId.has(f.s1)).toBe(false);
    expect(byId.has(f.s2)).toBe(false);
  });

  it("books a credit into a class with a free place, shows the make-up, and cancelling before the deadline returns the credit", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(db, as(f.maja), f.facilityId, f.s1, f.maja, now);
    const creditId =
      (await myWeekScreenAs(db, as(f.maja), f.facilityId, now)).credits[0]?.creditId ?? "";
    const booked = await bookMakeUpAs(db, as(f.maja), f.facilityId, creditId, f.free, now);
    expect(booked).toEqual({ ok: true, outcome: "booked" });
    const during = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    expect(during.classes.find((c) => c.sessionId === f.free)).toMatchObject({
      kind: "makeUp",
      creditId,
      canCancelMakeUp: true,
    });
    expect(during.credits).toEqual([]);

    const cancelled = await cancelMakeUpAs(db, as(f.maja), f.facilityId, creditId, now);
    expect(cancelled).toEqual({ ok: true, outcome: "cancelled", credit: "returned" });
    const after = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    expect(after.credits).toHaveLength(1);
  });

  it("sends a request for a credit to a full class, which holds the credit until it is decided", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(db, as(f.maja), f.facilityId, f.s1, f.maja, now);
    const creditId =
      (await myWeekScreenAs(db, as(f.maja), f.facilityId, now)).credits[0]?.creditId ?? "";
    const asked = await bookMakeUpAs(db, as(f.maja), f.facilityId, creditId, f.full, now);
    expect(asked).toEqual({ ok: true, outcome: "asked" });
    const week = await myWeekScreenAs(db, as(f.maja), f.facilityId, now);
    expect(week.credits).toEqual([]);
  });
});

describe("the first visit and the signed-out", () => {
  it("is empty for someone in no group, and lists their own requests once they ask", async () => {
    const f = await fixture();
    const newcomer = await createPerson(db, "Nowy");
    await addRole(db, f.facilityId, newcomer, "MEMBER");
    const empty = await myWeekScreenAs(db, as(newcomer), f.facilityId, now);
    expect(empty).toMatchObject({ classes: [], credits: [], requests: [], memberships: [] });
    const other = await createGroup(db, f.facilityId, { name: "Pilates" });
    await askToJoinAs(db, as(newcomer), f.facilityId, other.groupId, now);
    const asked = await myWeekScreenAs(db, as(newcomer), f.facilityId, now);
    expect(asked.requests).toHaveLength(1);
  });

  it("refuses a signed-out person and a person with no role at the facility", async () => {
    const f = await fixture();
    await expect(myWeekScreenAs(db, null, f.facilityId, now)).rejects.toBeInstanceOf(
      FacilityAccessDeniedError,
    );
    const stranger = await createPerson(db, "Obcy");
    await expect(myWeekScreenAs(db, as(stranger), f.facilityId, now)).rejects.toBeInstanceOf(
      FacilityAccessDeniedError,
    );
  });
});
