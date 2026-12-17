import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createGroup, createMembership } from "@/__test-utils__/group-data";
import { createSession } from "@/__test-utils__/session-data";
import { testAppDatabaseUrl } from "@/__test-utils__/test-database-url";
import type { GroupEnrollmentMode } from "@/generated/prisma/client";
import { giveAbsenceNoticeAs, withdrawAbsenceNoticeAs } from "@/lib/absences/absence-commands";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { toLocalDate } from "@/lib/groups/local-date";
import { endGroupAs } from "@/lib/groups/group-commands";
import { addMember, type RequestDecision } from "@/lib/requests/requests";
import { withdrawRequestAs } from "@/lib/requests/request-commands";
import { cancelSessionAs } from "@/lib/sessions/session-commands";
import {
  cancelDropInAs,
  decideSessionRequestAs,
  signUpForSessionAs,
} from "@/lib/sessions/session-place-commands";

import {
  bookMakeUpAs,
  cancelMakeUpAs,
  grantLateCreditAs,
  memberMakeUpsAs,
} from "./make-up-commands";

const now = new Date("2026-12-01T10:00:00.000Z");
const later = new Date("2026-12-01T12:30:00.000Z");
const dec2 = new Date("2026-12-02T17:00:00.000Z"); // Wed 18:00
const dec3 = new Date("2026-12-03T17:00:00.000Z"); // Thu 18:00
const dec8 = new Date("2026-12-08T17:00:00.000Z"); // Tue 18:00
const dec31 = new Date("2026-12-31T17:00:00.000Z"); // Thu 18:00
const jan1 = new Date("2027-01-01T17:00:00.000Z"); // Fri 18:00
const inTwoHours = new Date("2026-12-01T12:00:00.000Z");
const startedAnHourAgo = new Date("2026-12-01T08:00:00.000Z");
const expiryNight = new Date("2027-01-02T22:00:00.000Z"); // 23:00 CET on 2 January
const dayAfterExpiry = new Date("2027-01-02T23:30:00.000Z"); // 00:30 CET on 3 January
const acceptBeyond: RequestDecision = { kind: "accept", beyondCapacity: true };
const reasonText = "Pełna grupa w tym tygodniu";

interface SignedIn {
  readonly personId: string;
}

describe("make-up credits", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());

  afterAll(async () => {
    await db.$disconnect();
  });

  /**
   * A facility with a coordinator, the coach of group A and the coach of group B,
   * two members of group A (Maja and Ola), and group B (a members-only group of
   * capacity 10, unless the options say otherwise).
   */
  async function fixture(options: { capacityB?: number; modeB?: GroupEnrollmentMode } = {}) {
    const facilityId = await createFacility(db, `Klub ${randomUUID().slice(0, 8)}`);
    const coordinator = await createPerson(db, "Kora");
    await addRole(db, facilityId, coordinator, "COORDINATOR");
    const coachA = await createCoach(db, facilityId, "Cezary");
    const coachB = await createCoach(db, facilityId, "Beata");
    const groupA = await createGroup(db, facilityId, { coachIds: [coachA], capacity: 10 });
    const groupB = await createGroup(db, facilityId, {
      coachIds: [coachB],
      capacity: options.capacityB ?? 10,
      enrollmentMode: options.modeB ?? "MEMBERS",
    });
    const maja = await createMembership(db, facilityId, {
      groupId: groupA.groupId,
      startsOn: "2026-11-01",
    });
    const ola = await createMembership(db, facilityId, {
      groupId: groupA.groupId,
      startsOn: "2026-11-01",
    });
    return {
      facilityId,
      coordinator: { personId: coordinator },
      coachA: { personId: coachA },
      coachB: { personId: coachB },
      groupA: groupA.groupId,
      groupB: groupB.groupId,
      maja: { personId: maja.personId },
      ola: { personId: ola.personId },
    };
  }

  /** Gives an in-time notice for `who` in the session; returns the credit it gave. */
  async function giveInTime(
    facilityId: string,
    sessionId: string,
    who: SignedIn,
    at: Date = now,
  ): Promise<string> {
    const result = await giveAbsenceNoticeAs(db, who, facilityId, sessionId, who.personId, at);
    expect(result).toEqual({ ok: true, outcome: "given", inTime: true });
    return creditIdFor(facilityId, who.personId, sessionId);
  }

  async function noticeIdOf(facilityId: string, sessionId: string, personId: string) {
    return withFacility(db, facilityId, async (tx) => {
      const notice = await tx.absenceNotice.findFirstOrThrow({
        where: { sessionId, personId, status: "ACTIVE" },
        select: { id: true },
      });
      return notice.id;
    });
  }

  async function creditIdFor(facilityId: string, personId: string, sessionId: string) {
    return withFacility(db, facilityId, async (tx) => {
      const credit = await tx.makeUpCredit.findFirstOrThrow({
        where: { personId, missedSessionId: sessionId },
        select: { id: true },
      });
      return credit.id;
    });
  }

  async function creditOf(facilityId: string, creditId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.makeUpCredit.findUniqueOrThrow({
        where: { id: creditId },
        select: {
          status: true,
          source: true,
          missedOn: true,
          expiresOn: true,
          bookedSessionId: true,
          usedAt: true,
          withdrawnAt: true,
        },
      }),
    );
  }

  async function creditsOf(facilityId: string, personId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.makeUpCredit.findMany({
        where: { personId },
        orderBy: [{ missedOn: "asc" }, { id: "asc" }],
        select: { id: true, status: true },
      }),
    );
  }

  async function placesWithCredit(facilityId: string, creditId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.sessionEnrolment.findMany({
        where: { makeUpCreditId: creditId },
        select: { kind: true, cancelledAt: true, sessionId: true, joinRequestId: true },
      }),
    );
  }

  async function activePlacesOf(facilityId: string, sessionId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.sessionEnrolment.findMany({
        where: { sessionId, cancelledAt: null },
        select: { personId: true, kind: true, makeUpCreditId: true },
      }),
    );
  }

  async function requestsOf(facilityId: string, sessionId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.joinRequest.findMany({
        where: { sessionId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, personId: true, status: true, makeUpCreditId: true },
      }),
    );
  }

  /**
   * The rule the credit transitions keep (make-up-credits.ts): a booked credit has
   * exactly one active place or waiting request holding it, and an unbooked one
   * has none. Checked in the database, under the facility's row-level security.
   */
  async function expectCreditsAgreeWithHolders(facilityId: string) {
    const disagreeing = await withFacility(
      db,
      facilityId,
      (tx) =>
        tx.$queryRaw<{ id: string }[]>`
        select c.id
          from make_up_credit c
          cross join lateral (
            select (select count(*) from session_enrolment e
                     where e.make_up_credit_id = c.id and e.cancelled_at is null)
                 + (select count(*) from join_request r
                     where r.make_up_credit_id = c.id and r.status = 'WAITING') as holders
          ) h
         where (c.status = 'BOOKED' and h.holders <> 1)
            or (c.status <> 'BOOKED' and h.holders <> 0)`,
    );
    expect(disagreeing).toEqual([]);
  }

  describe("a credit and what holds it agree", () => {
    it("is booked exactly while one place or waiting request holds it, however it is booked and freed", async () => {
      const f = await fixture({ capacityB: 1, modeB: "BOTH" });
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
        capacity: 1,
      });
      await signUpForSessionAs(db, f.ola, f.facilityId, classB, now);
      await expectCreditsAgreeWithHolders(f.facilityId);

      // A request holds the credit; the member withdraws it, and the credit is unused again.
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now)).toEqual({
        ok: true,
        outcome: "asked",
      });
      await expectCreditsAgreeWithHolders(f.facilityId);
      const [asked] = await requestsOf(f.facilityId, classB);
      if (asked === undefined) throw new Error("The request is missing.");
      expect(await withdrawRequestAs(db, f.maja, f.facilityId, asked.id, later)).toEqual({
        ok: true,
        outcome: "withdrawn",
      });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "UNUSED" });
      await expectCreditsAgreeWithHolders(f.facilityId);

      // The request takes the place the drop-in frees: the credit is booked to the place.
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now)).toEqual({
        ok: true,
        outcome: "asked",
      });
      expect(await cancelDropInAs(db, f.ola, f.facilityId, classB, later)).toEqual({
        ok: true,
        outcome: "cancelled",
      });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "BOOKED" });
      await expectCreditsAgreeWithHolders(f.facilityId);

      // The member cancels the place in time: the credit comes back, unused.
      expect(await cancelMakeUpAs(db, f.maja, f.facilityId, creditId, later)).toEqual({
        ok: true,
        outcome: "cancelled",
        credit: "returned",
      });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "UNUSED" });
      await expectCreditsAgreeWithHolders(f.facilityId);

      // Asked again into a full class, which the facility then cancels: the request
      // ends as cancelled, and the credit comes back with it.
      expect(await signUpForSessionAs(db, f.ola, f.facilityId, classB, later)).toEqual({
        ok: true,
        outcome: "booked",
      });
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, later)).toEqual({
        ok: true,
        outcome: "asked",
      });
      expect(await cancelSessionAs(db, f.coordinator, f.facilityId, classB, later)).toMatchObject({
        ok: true,
      });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "UNUSED" });
      await expectCreditsAgreeWithHolders(f.facilityId);
    });
  });

  describe("issuing and withdrawing credits", () => {
    it("gives one unused credit for an in-time notice, expiring 30 days after the missed class", async () => {
      const f = await fixture();
      const session = await createSession(db, f.facilityId, { groupId: f.groupA, startsAt: dec3 });
      const creditId = await giveInTime(f.facilityId, session, f.maja);

      const credit = await creditOf(f.facilityId, creditId);
      expect(credit).toMatchObject({ status: "UNUSED", source: "IN_TIME_NOTICE" });
      expect(toLocalDate(credit.missedOn)).toBe("2026-12-03");
      expect(toLocalDate(credit.expiresOn)).toBe("2027-01-02");
      expect(await creditsOf(f.facilityId, f.maja.personId)).toHaveLength(1);
    });

    it("gives no credit for a late notice; a coach of the group or a coordinator grants one, once", async () => {
      const f = await fixture();
      const session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: inTwoHours,
      });
      expect(
        await giveAbsenceNoticeAs(db, f.maja, f.facilityId, session, f.maja.personId, now),
      ).toEqual({ ok: true, outcome: "given", inTime: false });
      expect(await creditsOf(f.facilityId, f.maja.personId)).toEqual([]);
      const noticeId = await noticeIdOf(f.facilityId, session, f.maja.personId);

      // Not the coach of this group, and not a member: refused as "not found".
      await expect(
        grantLateCreditAs(db, f.coachB, f.facilityId, noticeId, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(
        grantLateCreditAs(db, f.maja, f.facilityId, noticeId, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);

      expect(await grantLateCreditAs(db, f.coachA, f.facilityId, noticeId, now)).toEqual({
        ok: true,
        outcome: "granted",
      });
      const creditId = await creditIdFor(f.facilityId, f.maja.personId, session);
      const credit = await creditOf(f.facilityId, creditId);
      expect(credit).toMatchObject({ status: "UNUSED", source: "LATE_NOTICE_GRANTED" });
      // Counted from the missed class (1 December), not from the grant.
      expect(toLocalDate(credit.expiresOn)).toBe("2026-12-31");
      expect(await grantLateCreditAs(db, f.coachA, f.facilityId, noticeId, now)).toEqual({
        ok: false,
        problem: "alreadyGranted",
      });
    });

    it("refuses to grant a credit for an in-time notice, which already gave one", async () => {
      const f = await fixture();
      const session = await createSession(db, f.facilityId, { groupId: f.groupA, startsAt: dec3 });
      await giveInTime(f.facilityId, session, f.ola);
      const noticeId = await noticeIdOf(f.facilityId, session, f.ola.personId);
      expect(await grantLateCreditAs(db, f.coachA, f.facilityId, noticeId, now)).toEqual({
        ok: false,
        problem: "notLate",
      });
    });

    it("removes an unused credit with its notice, and refuses to withdraw a notice whose credit is booked", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const olaCredit = await giveInTime(f.facilityId, dec3Session, f.ola);
      const olaNotice = await noticeIdOf(f.facilityId, dec3Session, f.ola.personId);
      expect(await withdrawAbsenceNoticeAs(db, f.ola, f.facilityId, olaNotice, now)).toEqual({
        ok: true,
        outcome: "withdrawn",
      });
      expect(await creditOf(f.facilityId, olaCredit)).toMatchObject({ status: "WITHDRAWN" });

      // Maja's credit is booked into group B's class, so her notice can't be withdrawn.
      const majaCredit = await giveInTime(f.facilityId, dec3Session, f.maja);
      const groupBClass = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
      });
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, majaCredit, groupBClass, now)).toEqual({
        ok: true,
        outcome: "booked",
      });
      const majaNotice = await noticeIdOf(f.facilityId, dec3Session, f.maja.personId);
      expect(await withdrawAbsenceNoticeAs(db, f.maja, f.facilityId, majaNotice, now)).toEqual({
        ok: false,
        problem: "creditUsed",
      });
      expect(await creditOf(f.facilityId, majaCredit)).toMatchObject({ status: "BOOKED" });
    });
  });

  describe("expiry and the coach rule", () => {
    it("accepts a make-up that starts on the expiry date at 23:00, and refuses one the day after", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const late = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dayAfterExpiry,
      });
      const onTime = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: expiryNight,
      });

      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, late, now)).toEqual({
        ok: false,
        problem: "creditExpired",
      });
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, onTime, now)).toEqual({
        ok: true,
        outcome: "booked",
      });
    });

    it("books into another group's class only for the holder, that class's coach or a coordinator", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const majaCredit = await giveInTime(f.facilityId, dec3Session, f.maja);
      const olaCredit = await giveInTime(f.facilityId, dec3Session, f.ola);
      const groupBClass = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
      });

      // The coach of Maja's own group may not book her into another coach's class.
      await expect(
        bookMakeUpAs(db, f.coachA, f.facilityId, majaCredit, groupBClass, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      expect(await creditOf(f.facilityId, majaCredit)).toMatchObject({ status: "UNUSED" });

      // Ola is on her own group's list already, so the coach of that group can't book her in there.
      expect(await bookMakeUpAs(db, f.coachA, f.facilityId, olaCredit, dec3Session, now)).toEqual({
        ok: false,
        problem: "alreadyOnList",
      });

      // That class's coach books Maja in, and a coordinator books Ola in.
      expect(await bookMakeUpAs(db, f.coachB, f.facilityId, majaCredit, groupBClass, now)).toEqual({
        ok: true,
        outcome: "booked",
      });
      expect(
        await bookMakeUpAs(db, f.coordinator, f.facilityId, olaCredit, groupBClass, now),
      ).toEqual({ ok: true, outcome: "booked" });
    });

    it("refuses a class that has started, and keeps the credit unused", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const started = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: startedAnHourAgo,
      });
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, started, now)).toEqual({
        ok: false,
        problem: "sessionStarted",
      });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "UNUSED" });
    });
  });

  describe("places, requests and the concurrent cases", () => {
    it("lets exactly one of a make-up and a drop-in take the last place; the other asks", async () => {
      // Both sign-ups run at once for one place: the session's lock makes one wait.
      const f = await fixture({ capacityB: 1, modeB: "BOTH" });
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
        capacity: 1,
      });

      const [dropIn, makeUp] = await Promise.all([
        signUpForSessionAs(db, f.ola, f.facilityId, classB, now),
        bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now),
      ]);
      const outcomes = [
        dropIn.ok ? dropIn.outcome : "refused",
        makeUp.ok ? makeUp.outcome : "refused",
      ].sort();
      expect(outcomes).toEqual(["asked", "booked"]);
      expect(await activePlacesOf(f.facilityId, classB)).toHaveLength(1);
      expect(await requestsOf(f.facilityId, classB)).toHaveLength(1);
    });

    it("never uses one credit twice, when two bookings for it run at the same moment", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const first = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec8 });
      const second = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec31 });

      const results = await Promise.all([
        bookMakeUpAs(db, f.maja, f.facilityId, creditId, first, now),
        bookMakeUpAs(db, f.maja, f.facilityId, creditId, second, now),
      ]);
      expect(results.map((result) => (result.ok ? result.outcome : result.problem)).sort()).toEqual(
        ["booked", "creditUsed"],
      );
      const places = await placesWithCredit(f.facilityId, creditId);
      expect(places.filter((place) => place.cancelledAt === null)).toHaveLength(1);
    });

    it("books a credit once for a double click on the same class", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec8 });

      const results = await Promise.all([
        bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now),
        bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now),
      ]);
      expect(results.map((result) => (result.ok ? result.outcome : result.problem)).sort()).toEqual(
        ["alreadyBooked", "booked"],
      );
      expect(await activePlacesOf(f.facilityId, classB)).toHaveLength(1);
    });

    it("takes a request for a full class, and a coach accepts it beyond capacity as a make-up place", async () => {
      const f = await fixture({ capacityB: 1, modeB: "BOTH" });
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
        capacity: 1,
      });
      expect(await signUpForSessionAs(db, f.ola, f.facilityId, classB, now)).toEqual({
        ok: true,
        outcome: "booked",
      });

      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now)).toEqual({
        ok: true,
        outcome: "asked",
      });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({
        status: "BOOKED",
        bookedSessionId: classB,
      });
      const [request] = await requestsOf(f.facilityId, classB);
      expect(request).toMatchObject({ status: "WAITING", makeUpCreditId: creditId });
      if (request === undefined) throw new Error("The request is missing.");

      expect(
        await decideSessionRequestAs(
          db,
          f.coachB,
          f.facilityId,
          classB,
          request.id,
          acceptBeyond,
          later,
        ),
      ).toEqual({ ok: true, outcome: "accepted" });
      const places = await placesWithCredit(f.facilityId, creditId);
      expect(places).toEqual([
        {
          kind: "MAKE_UP",
          cancelledAt: null,
          sessionId: classB,
          joinRequestId: request.id,
        },
      ]);
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "BOOKED" });
    });

    it("gives a freed place to a waiting make-up request, in the same transaction", async () => {
      const f = await fixture({ capacityB: 1, modeB: "BOTH" });
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
        capacity: 1,
      });
      await signUpForSessionAs(db, f.ola, f.facilityId, classB, now);
      await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now);

      expect(await cancelDropInAs(db, f.ola, f.facilityId, classB, later)).toEqual({
        ok: true,
        outcome: "cancelled",
      });
      const [request] = await requestsOf(f.facilityId, classB);
      expect(request).toMatchObject({ status: "ACCEPTED", makeUpCreditId: creditId });
      expect(await placesWithCredit(f.facilityId, creditId)).toMatchObject([
        { kind: "MAKE_UP", cancelledAt: null, sessionId: classB },
      ]);
    });

    it("returns the credit when the coach declines the request, and when the member withdraws it", async () => {
      const f = await fixture({ capacityB: 1, modeB: "BOTH" });
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
        capacity: 1,
      });
      await signUpForSessionAs(db, f.ola, f.facilityId, classB, now);

      await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now);
      const [declined] = await requestsOf(f.facilityId, classB);
      if (declined === undefined) throw new Error("The request is missing.");
      expect(
        await decideSessionRequestAs(
          db,
          f.coachB,
          f.facilityId,
          classB,
          declined.id,
          { kind: "decline", reason: reasonText },
          later,
        ),
      ).toEqual({ ok: true, outcome: "declined" });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({
        status: "UNUSED",
        bookedSessionId: null,
      });

      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now)).toEqual({
        ok: true,
        outcome: "asked",
      });
      const waiting = (await requestsOf(f.facilityId, classB)).find(
        (request) => request.status === "WAITING",
      );
      if (waiting === undefined) throw new Error("The request is missing.");
      expect(await withdrawRequestAs(db, f.maja, f.facilityId, waiting.id, later)).toEqual({
        ok: true,
        outcome: "withdrawn",
      });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "UNUSED" });
    });

    it("returns the credit of a waiting request when the group ends, and the credit stays valid", async () => {
      const f = await fixture({ capacityB: 1, modeB: "BOTH" });
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
        capacity: 1,
      });
      await signUpForSessionAs(db, f.ola, f.facilityId, classB, now);
      await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now);

      expect(await endGroupAs(db, f.coordinator, f.facilityId, f.groupB, later)).toMatchObject({
        ok: true,
      });
      const [request] = await requestsOf(f.facilityId, classB);
      expect(request).toMatchObject({ status: "CANCELLED" });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({
        status: "UNUSED",
        bookedSessionId: null,
      });
    });

    it("gives the credit back when the facility cancels the class, after the deadline", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec2 });
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now)).toEqual({
        ok: true,
        outcome: "booked",
      });

      // The deadline for the class on 2 December at 18:00 is 17:00 UTC on 1 December;
      // the facility's coordinator cancels after it, at 19:00 in Warsaw.
      const afterDeadline = new Date("2026-12-01T18:00:00.000Z");
      expect(
        await cancelSessionAs(db, f.coordinator, f.facilityId, classB, afterDeadline),
      ).toMatchObject({ ok: true });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({
        status: "UNUSED",
        bookedSessionId: null,
      });
      expect(toLocalDate((await creditOf(f.facilityId, creditId)).expiresOn)).toBe("2027-01-02");
      expect(await placesWithCredit(f.facilityId, creditId)).toMatchObject([
        { cancelledAt: afterDeadline },
      ]);
    });

    it("returns the credit before the deadline and uses it after, when the member cancels", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const early = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec8 });
      const soon = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec2 });

      // Before the deadline (24 hours before the class): the credit comes back.
      await bookMakeUpAs(db, f.maja, f.facilityId, creditId, early, now);
      expect(
        await cancelMakeUpAs(
          db,
          f.maja,
          f.facilityId,
          creditId,
          new Date("2026-12-02T10:00:00.000Z"),
        ),
      ).toEqual({ ok: true, outcome: "cancelled", credit: "returned" });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "UNUSED" });

      // After the deadline for the class on 2 December (17:00 UTC on 1 December has passed): used.
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, soon, now)).toEqual({
        ok: true,
        outcome: "booked",
      });
      expect(
        await cancelMakeUpAs(
          db,
          f.maja,
          f.facilityId,
          creditId,
          new Date("2026-12-01T18:00:00.000Z"),
        ),
      ).toEqual({ ok: true, outcome: "cancelled", credit: "used" });
      const used = await creditOf(f.facilityId, creditId);
      expect(used).toMatchObject({ status: "USED", bookedSessionId: null });
      expect(used.usedAt).not.toBeNull();
    });

    it("refuses a cancellation by someone who is neither the holder nor a coach of the class", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec8 });
      await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now);

      await expect(cancelMakeUpAs(db, f.ola, f.facilityId, creditId, later)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "BOOKED" });
    });

    it("cancels a waiting make-up request, returning its credit; an unbooked credit has nothing to cancel", async () => {
      const f = await fixture({ capacityB: 1, modeB: "BOTH" });
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, {
        groupId: f.groupB,
        startsAt: dec8,
        capacity: 1,
      });
      await signUpForSessionAs(db, f.ola, f.facilityId, classB, now);
      expect(await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now)).toEqual({
        ok: true,
        outcome: "asked",
      });

      expect(await cancelMakeUpAs(db, f.maja, f.facilityId, creditId, later)).toEqual({
        ok: true,
        outcome: "withdrawn",
      });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({
        status: "UNUSED",
        bookedSessionId: null,
      });
      // Nothing is booked now: the holder is told so, and a stranger is refused as not found.
      expect(await cancelMakeUpAs(db, f.maja, f.facilityId, creditId, later)).toEqual({
        ok: false,
        problem: "notBooked",
      });
      await expect(cancelMakeUpAs(db, f.ola, f.facilityId, creditId, later)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
    });

    it("refuses an id that is not a credit or a notice, as not found", async () => {
      const f = await fixture();
      const classB = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec8 });
      await expect(
        bookMakeUpAs(db, f.maja, f.facilityId, "not-a-credit", classB, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(
        cancelMakeUpAs(db, f.maja, f.facilityId, "not-a-credit", now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(
        grantLateCreditAs(db, f.coachA, f.facilityId, "not-a-notice", now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    });

    it("releases a make-up place when the person joins the group, and uses its credit", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);
      const classB = await createSession(db, f.facilityId, { groupId: f.groupB, startsAt: dec8 });
      await bookMakeUpAs(db, f.maja, f.facilityId, creditId, classB, now);

      const joined = await withFacility(db, f.facilityId, (tx) =>
        addMember(tx, {
          groupId: f.groupB,
          personId: f.maja.personId,
          beyondCapacity: false,
          now: later,
        }),
      );
      expect(joined).toMatchObject({ ok: true });
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "USED" });
      await expectCreditsAgreeWithHolders(f.facilityId);
      expect(await placesWithCredit(f.facilityId, creditId)).toMatchObject([
        { cancelledAt: later },
      ]);
    });

    it("refuses a credit of another facility: it isn't there, so nothing is booked", async () => {
      const f = await fixture();
      const dec3Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec3,
      });
      const creditId = await giveInTime(f.facilityId, dec3Session, f.maja);

      const other = await createFacility(db, `Inny klub ${randomUUID().slice(0, 8)}`);
      const otherGroup = await createGroup(db, other, {});
      await addRole(db, other, f.maja.personId, "MEMBER");
      const otherClass = await createSession(db, other, {
        groupId: otherGroup.groupId,
        startsAt: dec8,
      });

      await expect(
        bookMakeUpAs(db, f.maja, other, creditId, otherClass, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      expect(await creditOf(f.facilityId, creditId)).toMatchObject({ status: "UNUSED" });
    });
  });

  describe("counts and who sees them", () => {
    it("counts absences and unused credits by the missed class's month, the same for everyone who may see them", async () => {
      const f = await fixture();
      const dec31Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: dec31,
      });
      const jan1Session = await createSession(db, f.facilityId, {
        groupId: f.groupA,
        startsAt: jan1,
      });
      await giveInTime(f.facilityId, dec31Session, f.maja);
      await giveInTime(f.facilityId, jan1Session, f.maja);

      const december = await memberMakeUpsAs(
        db,
        f.maja,
        f.facilityId,
        f.maja.personId,
        "2026-12",
        now,
      );
      expect(december).toMatchObject({ month: "2026-12", absences: 1 });
      expect(december?.unusedCredits).toEqual([
        { id: expect.any(String) as string, missedOn: "2026-12-31", expiresOn: "2027-01-30" },
      ]);
      const january = await memberMakeUpsAs(
        db,
        f.maja,
        f.facilityId,
        f.maja.personId,
        "2027-01",
        now,
      );
      expect(january).toMatchObject({ month: "2027-01", absences: 1 });
      expect(january?.unusedCredits).toEqual([
        { id: expect.any(String) as string, missedOn: "2027-01-01", expiresOn: "2027-01-31" },
      ]);

      // The member, the coach of their group and a coordinator see the same figure.
      expect(
        await memberMakeUpsAs(db, f.coachA, f.facilityId, f.maja.personId, "2026-12", now),
      ).toEqual(december);
      expect(
        await memberMakeUpsAs(db, f.coordinator, f.facilityId, f.maja.personId, "2026-12", now),
      ).toEqual(december);
      // Another member of the group, and a coach of another group, see nothing.
      expect(
        await memberMakeUpsAs(db, f.ola, f.facilityId, f.maja.personId, "2026-12", now),
      ).toBeNull();
      // A month or a person that isn't valid is not found either.
      expect(
        await memberMakeUpsAs(db, f.maja, f.facilityId, f.maja.personId, "2026-13", now),
      ).toBeNull();
      expect(
        await memberMakeUpsAs(db, f.maja, f.facilityId, "not-a-person", "2026-12", now),
      ).toBeNull();
      expect(
        await memberMakeUpsAs(db, f.coachB, f.facilityId, f.maja.personId, "2026-12", now),
      ).toBeNull();
    });
  });
});
