import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createGroup, createMembership } from "@/__test-utils__/group-data";
import { createSession } from "@/__test-utils__/session-data";
import { testAppDatabaseUrl } from "@/__test-utils__/test-database-url";
import { giveAbsenceNoticeAs } from "@/lib/absences/absence-commands";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";
import { grantLateCreditAs } from "@/lib/make-ups/make-up-commands";
import { fromLocalDate } from "@/lib/groups/local-date";
import { askToJoinAs, myRequestsScreen } from "@/lib/requests/request-commands";
import { decideSessionRequestAs, signUpForSessionAs } from "@/lib/sessions/session-place-commands";

import { todayList, todayPerson, todaySession } from "./today";
import { todayPersonScreenAs, todayScreenAs, todaySessionScreenAs } from "./today-commands";

const now = new Date("2026-12-01T10:00:00.000Z"); // Tuesday 11:00 in Warsaw
const today18 = new Date("2026-12-01T17:00:00.000Z"); // today 18:00 in Warsaw
const inEightDays = new Date("2026-12-09T17:00:00.000Z");

const db = createDatabaseClient(testAppDatabaseUrl());

/** A signed-in person, as the commands take them. */
function as(personId: string) {
  return { userId: personId, personId, name: "Test", email: "test@example.test" };
}

/** Runs a reader in the facility's scope, as the commands do. */
function inScope<T>(facilityId: string, work: (tx: FacilityTransaction) => Promise<T>): Promise<T> {
  return withFacility(db, facilityId, work);
}

/** An absence notice written straight into the table, with its in-time flag (the rule is tested in absences). */
async function noticeRow(facilityId: string, sessionId: string, personId: string, inTime: boolean) {
  await inScope(facilityId, (tx) =>
    tx.absenceNotice.create({
      data: { sessionId, personId, givenById: personId, givenAt: now, inTime, status: "ACTIVE" },
    }),
  );
}

/** A drop-in place written straight into the table. */
async function dropInPlace(facilityId: string, sessionId: string, personId: string) {
  await inScope(facilityId, (tx) =>
    tx.sessionEnrolment.create({
      data: { sessionId, personId, kind: "DROP_IN", createdAt: now, updatedAt: now },
    }),
  );
}

/** A make-up place: a credit booked into the class, and the place it holds. */
async function makeUpPlace(facilityId: string, sessionId: string, personId: string) {
  await inScope(facilityId, async (tx) => {
    const credit = await tx.makeUpCredit.create({
      data: {
        personId,
        source: "SESSION_CANCELLED",
        missedSessionId: sessionId,
        missedOn: fromLocalDate("2026-11-20"),
        expiresOn: fromLocalDate("2026-12-20"),
        status: "BOOKED",
        bookedSessionId: sessionId,
        bookedAt: now,
      },
    });
    await tx.sessionEnrolment.create({
      data: {
        sessionId,
        personId,
        kind: "MAKE_UP",
        makeUpCreditId: credit.id,
        createdAt: now,
        updatedAt: now,
      },
    });
  });
}

/** A person with the member role at the facility. */
async function member(facilityId: string, givenName: string): Promise<string> {
  const personId = await createPerson(db, givenName);
  await addRole(db, facilityId, personId, "MEMBER");
  return personId;
}

/**
 * A facility with group "Tenis" (capacity 4, members and drop-ins) coached by
 * Cezary, with a class today at 18:00. Maja's absence is in time, Ola's is late;
 * Zosia is on the list; Tomek is a drop-in and Lena a make-up. Oskar coaches
 * another group with a class today; Kora coordinates; Sara is a substitute for
 * the class she is given.
 */
async function fixture() {
  const facilityId = await createFacility(db, `Klub ${randomUUID().slice(0, 8)}`);
  const coach = await createCoach(db, facilityId, "Cezary");
  const otherCoach = await createCoach(db, facilityId, "Oskar");
  const substitute = await createCoach(db, facilityId, "Sara");
  const coordinator = await createPerson(db, "Kora");
  await addRole(db, facilityId, coordinator, "COORDINATOR");

  const group = await createGroup(db, facilityId, {
    name: "Tenis",
    capacity: 4,
    enrollmentMode: "BOTH",
    coachIds: [coach],
  });
  const maja = await createMembership(db, facilityId, {
    groupId: group.groupId,
    startsOn: "2026-01-01",
  });
  const ola = await createMembership(db, facilityId, {
    groupId: group.groupId,
    startsOn: "2026-01-01",
  });
  const zosia = await createMembership(db, facilityId, {
    groupId: group.groupId,
    startsOn: "2026-01-01",
  });
  const tomek = await member(facilityId, "Tomek");
  const lena = await member(facilityId, "Lena");

  const session = await createSession(db, facilityId, {
    groupId: group.groupId,
    startsAt: today18,
  });
  await noticeRow(facilityId, session, maja.personId, true);
  await noticeRow(facilityId, session, ola.personId, false);
  await dropInPlace(facilityId, session, tomek);
  await makeUpPlace(facilityId, session, lena);

  const otherGroup = await createGroup(db, facilityId, {
    name: "Pływanie",
    coachIds: [otherCoach],
  });
  const otherSession = await createSession(db, facilityId, {
    groupId: otherGroup.groupId,
    startsAt: new Date("2026-12-01T16:00:00.000Z"),
  });

  return {
    facilityId,
    coach,
    otherCoach,
    substitute,
    coordinator,
    groupId: group.groupId,
    session,
    otherSession,
    maja: maja.personId,
    ola: ola.personId,
    zosia: zosia.personId,
    tomek,
    lena,
  };
}

/** A waiting request to join the class, from a new member who asks for a full class. */
async function waitingForClass(f: { facilityId: string; session: string }, givenName: string) {
  const requester = await member(f.facilityId, givenName);
  await signUpForSessionAs(db, as(requester), f.facilityId, f.session, now);
  const request = await inScope(f.facilityId, (tx) =>
    tx.joinRequest.findFirstOrThrow({ where: { personId: requester, status: "WAITING" } }),
  );
  return { requester, requestId: request.id };
}

describe("the coach's list of today's classes", () => {
  it("lists the classes today that the coach runs, and not another coach's class", async () => {
    const f = await fixture();
    const mine = await todayScreenAs(db, as(f.coach), f.facilityId, now);
    expect(mine.sessions.map((line) => line.sessionId)).toEqual([f.session]);
    const theirs = await todayScreenAs(db, as(f.otherCoach), f.facilityId, now);
    expect(theirs.sessions.map((line) => line.sessionId)).toEqual([f.otherSession]);
  });

  it("lists every class today for a coordinator", async () => {
    const f = await fixture();
    const all = await todayScreenAs(db, as(f.coordinator), f.facilityId, now);
    expect(all.sessions.map((line) => line.sessionId).sort()).toEqual(
      [f.session, f.otherSession].sort(),
    );
  });

  it("counts the places taken: an in-time notice frees its place, a late one keeps it", async () => {
    const f = await fixture();
    const screen = await todayScreenAs(db, as(f.coach), f.facilityId, now);
    // Maja, Ola, Zosia, Tomek and Lena are listed (5); Maja's in-time notice frees one.
    expect(screen.sessions[0]).toMatchObject({ taken: 4, capacity: 4 });
  });

  it("is not found for a member, who has no coach role", async () => {
    const f = await fixture();
    await expect(todayScreenAs(db, as(f.maja), f.facilityId, now)).rejects.toBeInstanceOf(
      FacilityAccessDeniedError,
    );
  });

  it("shows a coach only their own facility's classes, and nothing at a facility they do not work at", async () => {
    const f = await fixture();
    const elsewhere = await fixture();
    const mine = await todayScreenAs(db, as(elsewhere.coach), elsewhere.facilityId, now);
    expect(mine.sessions.map((line) => line.sessionId)).toEqual([elsewhere.session]);
    await expect(todayScreenAs(db, as(f.coach), elsewhere.facilityId, now)).rejects.toBeInstanceOf(
      FacilityAccessDeniedError,
    );
  });
});

describe("one class for its coach", () => {
  it("shows who is coming with their badges, and the absences marked in time or late", async () => {
    const f = await fixture();
    const session = await todaySessionScreenAs(db, as(f.coach), f.facilityId, f.session);
    const coming = Object.fromEntries(
      session.coming.map((person) => [person.personId, person.kind]),
    );
    expect(coming).toEqual({ [f.zosia]: "member", [f.tomek]: "dropIn", [f.lena]: "makeUp" });
    const absent = Object.fromEntries(
      session.absent.map((notice) => [notice.personId, notice.inTime]),
    );
    expect(absent).toEqual({ [f.maja]: true, [f.ola]: false });
    expect(session).toMatchObject({ taken: 4, open: 0, overCapacity: false, manages: true });
  });

  it("names a substitute coach, who sees the class but decides none of its requests", async () => {
    const f = await fixture();
    const sessionId = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date("2026-12-01T19:00:00.000Z"),
      coachIds: [f.substitute],
    });
    const asker = await member(f.facilityId, "Radek");
    await askToJoinAs(db, as(asker), f.facilityId, f.groupId, now);
    const view = await todaySessionScreenAs(db, as(f.substitute), f.facilityId, sessionId);
    expect(view).toMatchObject({ substitute: true, manages: false, requests: [] });
  });

  it("is not found for a coach of another group, a member, or a class of another facility", async () => {
    const f = await fixture();
    const elsewhere = await fixture();
    await expect(
      todaySessionScreenAs(db, as(f.otherCoach), f.facilityId, f.session),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    await expect(
      todaySessionScreenAs(db, as(f.maja), f.facilityId, f.session),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    await expect(
      todaySessionScreenAs(db, as(f.coach), f.facilityId, elsewhere.session),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
  });

  it("lists the requests for the class and for its group, to the group's coach", async () => {
    const f = await fixture();
    await waitingForClass(f, "Piotr");
    const requester = await member(f.facilityId, "Radek");
    await askToJoinAs(db, as(requester), f.facilityId, f.groupId, now);
    const view = await todaySessionScreenAs(db, as(f.coach), f.facilityId, f.session);
    expect(view.requests.map((request) => request.scope).sort()).toEqual(["group", "session"]);
    expect(view.requests.map((request) => request.givenName).sort()).toEqual(["Piotr", "Radek"]);
  });

  it("shows a cancelled class as cancelled", async () => {
    const f = await fixture();
    const sessionId = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date("2026-12-01T20:00:00.000Z"),
      cancelled: true,
    });
    const view = await inScope(f.facilityId, (tx) =>
      todaySession(tx, { personId: f.coach, roles: ["COACH"] }, sessionId),
    );
    expect(view?.cancelled).toBe(true);
  });
});

describe("a person on the class", () => {
  it("shows a late notice with a credit to grant, and granting it gives the credit", async () => {
    const f = await fixture();
    const before = await todayPersonScreenAs(db, as(f.coach), f.facilityId, f.session, f.ola, now);
    expect(before.lateNoticeId).not.toBeNull();
    await grantLateCreditAs(db, as(f.coach), f.facilityId, before.lateNoticeId ?? "", now);
    const after = await todayPersonScreenAs(db, as(f.coach), f.facilityId, f.session, f.ola, now);
    expect(after.lateNoticeId).toBeNull();
    expect(after.counts?.unusedCredits).toHaveLength(1);
  });

  it("shows the counts to the group's coach, and not to a substitute who is not its coach", async () => {
    const f = await fixture();
    const sessionId = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date("2026-12-01T19:00:00.000Z"),
      coachIds: [f.substitute],
    });
    const forCoach = await todayPersonScreenAs(
      db,
      as(f.coach),
      f.facilityId,
      f.session,
      f.maja,
      now,
    );
    expect(forCoach.counts).not.toBeNull();
    const forSubstitute = await todayPersonScreenAs(
      db,
      as(f.substitute),
      f.facilityId,
      sessionId,
      f.maja,
      now,
    );
    expect(forSubstitute.counts).toBeNull();
    expect(forSubstitute.laterClasses).toEqual([]);
  });

  it("offers the group's later classes for a notice, and stops once one is given", async () => {
    const f = await fixture();
    const later = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: inEightDays,
    });
    const offered = await todayPersonScreenAs(
      db,
      as(f.coach),
      f.facilityId,
      f.session,
      f.zosia,
      now,
    );
    expect(offered.laterClasses.map((candidate) => candidate.sessionId)).toEqual([later]);
    await giveAbsenceNoticeAs(db, as(f.coach), f.facilityId, later, f.zosia, now);
    const after = await todayPersonScreenAs(db, as(f.coach), f.facilityId, f.session, f.zosia, now);
    expect(after.laterClasses).toEqual([]);
  });

  it("is not found for someone who is not on the class", async () => {
    const f = await fixture();
    const stranger = await createPerson(db, "Obcy");
    await expect(
      todayPersonScreenAs(db, as(f.coach), f.facilityId, f.session, stranger, now),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
  });

  it("reads the person's details for the today list helpers too", async () => {
    const f = await fixture();
    const view = await inScope(f.facilityId, (tx) =>
      todayPerson(
        tx,
        { personId: f.coach, roles: ["COACH"] },
        { sessionId: f.session, personId: f.tomek, now },
      ),
    );
    expect(view?.kind).toBe("dropIn");
    const { today, sessions } = await inScope(f.facilityId, (tx) =>
      todayList(tx, { personId: f.coach, roles: ["COACH"] }, now),
    );
    expect(today).toBe("2026-12-01");
    expect(sessions.map((line) => line.sessionId)).toEqual([f.session]);
  });
});

describe("deciding a request to join, with a ready-made reason", () => {
  it("declines with a ready-made reason: the requester reads it, and the e-mail carries its code", async () => {
    const f = await fixture();
    const { requester, requestId } = await waitingForClass(f, "Radek");
    const declined = await decideSessionRequestAs(
      db,
      as(f.coach),
      f.facilityId,
      f.session,
      requestId,
      { kind: "decline", reason: "", code: "NO_PLACES" },
      now,
    );
    expect(declined).toEqual({ ok: true, outcome: "declined" });
    const mine = await myRequestsScreen(db, as(requester), f.facilityId, now);
    expect(mine.requests[0]).toMatchObject({
      status: "DECLINED",
      declineReasonCode: "NO_PLACES",
      declineReason: null,
    });
    const queued = await inScope(f.facilityId, (tx) =>
      tx.notificationQueue.findFirstOrThrow({
        where: { personId: requester, kind: "SESSION_REQUEST_DECLINED" },
      }),
    );
    expect(queued.params).toMatchObject({ reasonCode: "NO_PLACES" });
  });

  it("declines with 'Other': the typed text is the reason the requester sees", async () => {
    const f = await fixture();
    const { requester, requestId } = await waitingForClass(f, "Radek");
    const blank = await decideSessionRequestAs(
      db,
      as(f.coach),
      f.facilityId,
      f.session,
      requestId,
      { kind: "decline", reason: "   ", code: "OTHER" },
      now,
    );
    expect(blank).toEqual({ ok: false, problems: ["reasonRequired"] });
    await decideSessionRequestAs(
      db,
      as(f.coach),
      f.facilityId,
      f.session,
      requestId,
      { kind: "decline", reason: " Boisko zamknięte ", code: "OTHER" },
      now,
    );
    const mine = await myRequestsScreen(db, as(requester), f.facilityId, now);
    expect(mine.requests[0]).toMatchObject({
      declineReasonCode: "OTHER",
      declineReason: "Boisko zamknięte",
    });
  });

  it("refuses to accept a full class without the beyond-capacity tick, and accepts with it", async () => {
    const f = await fixture();
    const { requestId } = await waitingForClass(f, "Radek");
    const refused = await decideSessionRequestAs(
      db,
      as(f.coach),
      f.facilityId,
      f.session,
      requestId,
      { kind: "accept", beyondCapacity: false },
      now,
    );
    expect(refused).toEqual({ ok: false, problems: ["full"] });
    const accepted = await decideSessionRequestAs(
      db,
      as(f.coach),
      f.facilityId,
      f.session,
      requestId,
      { kind: "accept", beyondCapacity: true },
      now,
    );
    expect(accepted).toEqual({ ok: true, outcome: "accepted" });
  });
});
