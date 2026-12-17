import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import {
  createCoach,
  createGroup as buildGroup,
  createMembership,
} from "@/__test-utils__/group-data";
import { createSession } from "@/__test-utils__/session-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import type { NotificationKind } from "@/generated/prisma/enums";
import { giveAbsenceNoticeAs } from "@/lib/absences/absence-commands";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { endGroupAs } from "@/lib/groups/group-commands";
import { type LocalDate, toLocalDate } from "@/lib/groups/local-date";
import { bookMakeUpAs } from "@/lib/make-ups/make-up-commands";
import { issueCredit } from "@/lib/make-ups/make-up-credits";
import { askToJoinAs, myRequestsScreen } from "@/lib/requests/request-commands";
import { cancelSessionAs, moveSessionAs } from "@/lib/sessions/session-commands";
import { readCancelForm } from "@/lib/sessions/session-form";
import { decideSessionRequestAs, signUpForSessionAs } from "@/lib/sessions/session-place-commands";
import { syncGroupSessions } from "@/lib/sessions/session-generation";
import { SessionChangeError, type SessionProblem } from "@/lib/sessions/session-rules";
import { setSessionCapacity } from "@/lib/sessions/sessions";

const now = new Date("2026-11-30T12:00:00Z");
const classA = new Date("2026-12-01T17:00:00Z");
const classB = new Date("2026-12-08T17:00:00Z");
const acceptBeyond = { kind: "accept", beyondCapacity: true } as const;

describe("session changes: credits, notices and cancelled-class requests", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
    await db.$disconnect();
  });

  /** A group with one coach and a coordinator; class A and class B, both on its weekly time. */
  async function fixture(capacity = 4) {
    const facilityId = await createFacility(db, `Klub ${randomUUID().slice(0, 8)}`);
    const coachId = await createCoach(db, facilityId, "Cezary");
    const coordinatorId = await createPerson(db, "Olga");
    await addRole(db, facilityId, coordinatorId, "STAFF");
    await addRole(db, facilityId, coordinatorId, "COORDINATOR");
    const { groupId } = await buildGroup(db, facilityId, {
      coachIds: [coachId],
      capacity,
      enrollmentMode: "BOTH",
    });
    const sessionA = await createSession(db, facilityId, { groupId, startsAt: classA });
    const sessionB = await createSession(db, facilityId, { groupId, startsAt: classB });
    return { facilityId, groupId, coachId, coordinatorId, sessionA, sessionB };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;

  /** A member of the group from `startsOn` (to `endsOn`, if given). */
  async function member(
    f: Fixture,
    startsOn: LocalDate = "2026-11-01",
    endsOn: LocalDate | null = null,
  ): Promise<string> {
    const { personId } = await createMembership(db, f.facilityId, {
      groupId: f.groupId,
      startsOn,
      endsOn,
    });
    return personId;
  }

  /** A person with a role at the facility, who is not on the group's list (a drop-in, a make-up). */
  async function person(facilityId: string, givenName: string): Promise<string> {
    const personId = await createPerson(db, givenName);
    await addRole(db, facilityId, personId, "MEMBER");
    return personId;
  }

  /** A make-up credit for `personId`, given for a cancelled class on `missedOn`; returns its id. */
  async function makeUpCreditOf(
    f: Fixture,
    personId: string,
    missedSessionId: string,
    missedOn: LocalDate,
  ): Promise<string> {
    await withFacility(db, f.facilityId, (tx) =>
      issueCredit(tx, {
        personId,
        source: "SESSION_CANCELLED",
        absenceNoticeId: null,
        missedSessionId,
        missedOn,
        validityDays: 30,
        now,
      }),
    );
    const found = (await creditsOf(f.facilityId, personId)).find(
      (credit) => credit.missedOn === missedOn && credit.bookedSessionId === null,
    );
    if (found === undefined) throw new Error("The credit was not given.");
    return found.id;
  }

  interface CreditView {
    readonly id: string;
    readonly source: string;
    readonly status: string;
    readonly absenceNoticeId: string | null;
    readonly bookedSessionId: string | null;
    readonly missedOn: LocalDate;
    readonly expiresOn: LocalDate;
  }

  async function creditsOf(facilityId: string, personId: string): Promise<CreditView[]> {
    const rows = await withFacility(db, facilityId, (tx) =>
      tx.makeUpCredit.findMany({
        where: { personId },
        orderBy: [{ missedOn: "asc" }, { id: "asc" }],
        select: {
          id: true,
          source: true,
          status: true,
          absenceNoticeId: true,
          bookedSessionId: true,
          missedOn: true,
          expiresOn: true,
        },
      }),
    );
    return rows.map((row) => ({
      ...row,
      missedOn: toLocalDate(row.missedOn),
      expiresOn: toLocalDate(row.expiresOn),
    }));
  }

  /** The people queued for one kind of notice at a facility, sorted (each appears once unless queued twice). */
  async function queuedFor(facilityId: string, kind: NotificationKind): Promise<string[]> {
    const rows = await withFacility(db, facilityId, (tx) =>
      tx.notificationQueue.findMany({ where: { kind }, select: { personId: true } }),
    );
    return rows.map((row) => row.personId).sort();
  }

  /** Places (drop-ins, make-up places, accepted places) on a session, read as the owner; `cancelled` says whether one ended. */
  async function placesOn(
    sessionId: string,
  ): Promise<{ readonly person_id: string; readonly kind: string; readonly cancelled: boolean }[]> {
    const { rows } = await owner.query<{
      person_id: string;
      kind: string;
      cancelled_at: Date | null;
    }>(
      "select person_id, kind::text as kind, cancelled_at from session_enrolment where session_id = $1 order by created_at",
      [sessionId],
    );
    return rows.map((row) => ({
      person_id: row.person_id,
      kind: row.kind,
      cancelled: row.cancelled_at !== null,
    }));
  }

  async function requestsOn(sessionId: string) {
    const { rows } = await owner.query<{
      id: string;
      person_id: string;
      status: string;
      decided_at: Date | null;
      decided_by_id: string | null;
    }>(
      "select id, person_id, status::text as status, decided_at, decided_by_id from join_request where session_id = $1 order by created_at",
      [sessionId],
    );
    return rows;
  }

  async function requestIdOf(sessionId: string, personId: string): Promise<string> {
    const { rows } = await owner.query<{ id: string }>(
      "select id from join_request where session_id = $1 and person_id = $2 and status = 'WAITING'",
      [sessionId, personId],
    );
    const id = rows[0]?.id;
    if (id === undefined) throw new Error("The request is not waiting.");
    return id;
  }

  async function isCancelled(sessionId: string): Promise<boolean> {
    const { rows } = await owner.query<{ cancelled: boolean }>(
      "select cancelled from session where id = $1",
      [sessionId],
    );
    return rows[0]?.cancelled === true;
  }

  async function sessionDate(sessionId: string): Promise<string | undefined> {
    const { rows } = await owner.query<{ local_date: string }>(
      "select to_char(local_date, 'YYYY-MM-DD') as local_date from session where id = $1",
      [sessionId],
    );
    return rows[0]?.local_date;
  }

  /** The problems a change was refused for; "succeeded" when it went through. */
  async function problemsOf(
    work: Promise<unknown>,
  ): Promise<readonly SessionProblem[] | "succeeded"> {
    try {
      await work;
      return "succeeded";
    } catch (error) {
      if (error instanceof SessionChangeError) return error.problems;
      throw error;
    }
  }

  describe("cancelling a class", () => {
    it("gives no credit when the question is left at no, the default", async () => {
      const f = await fixture();
      const first = await member(f);
      const second = await member(f);
      const { creditMembers } = readCancelForm(new FormData());

      expect(creditMembers).toBe(false);
      expect(
        await cancelSessionAs(
          db,
          { personId: f.coordinatorId },
          f.facilityId,
          f.sessionA,
          now,
          creditMembers,
        ),
      ).toEqual({ ok: true });
      expect(await isCancelled(f.sessionA)).toBe(true);
      expect(await creditsOf(f.facilityId, first)).toEqual([]);
      expect(await creditsOf(f.facilityId, second)).toEqual([]);
    });

    it("gives each member one credit counted from the class's date, and nobody else", async () => {
      const f = await fixture();
      const first = await member(f);
      const second = await member(f);
      const dropIn = await person(f.facilityId, "Ola");
      expect(
        await signUpForSessionAs(db, { personId: dropIn }, f.facilityId, f.sessionA, now),
      ).toEqual({ ok: true, outcome: "booked" });

      expect(
        await cancelSessionAs(
          db,
          { personId: f.coordinatorId },
          f.facilityId,
          f.sessionA,
          now,
          readCancelForm(formWith("credits", "yes")).creditMembers,
        ),
      ).toEqual({ ok: true });

      const expected = [
        {
          source: "SESSION_CANCELLED",
          status: "UNUSED",
          absenceNoticeId: null,
          missedOn: "2026-12-01",
          expiresOn: "2026-12-31",
        },
      ];
      expect(await creditsOf(f.facilityId, first)).toMatchObject(expected);
      expect(await creditsOf(f.facilityId, second)).toMatchObject(expected);
      expect(await creditsOf(f.facilityId, dropIn)).toEqual([]);
    });

    it("gives no second credit to a member who already holds one for the class", async () => {
      const f = await fixture();
      const noticed = await member(f);
      const other = await member(f);
      expect(
        await giveAbsenceNoticeAs(
          db,
          { personId: noticed },
          f.facilityId,
          f.sessionA,
          noticed,
          now,
        ),
      ).toEqual({ ok: true, outcome: "given", inTime: true });

      expect(
        await cancelSessionAs(
          db,
          { personId: f.coordinatorId },
          f.facilityId,
          f.sessionA,
          now,
          true,
        ),
      ).toEqual({ ok: true });
      expect(await creditsOf(f.facilityId, noticed)).toMatchObject([{ source: "IN_TIME_NOTICE" }]);
      expect(await creditsOf(f.facilityId, other)).toMatchObject([{ source: "SESSION_CANCELLED" }]);
    });

    it.each([false, true])(
      "returns a make-up booked into the class as an unused credit, with the members' answer %s",
      async (creditMembers) => {
        const f = await fixture();
        const member1 = await member(f);
        const holder = await person(f.facilityId, "Ola");
        const credit = await makeUpCreditOf(f, holder, f.sessionB, "2026-12-08");
        expect(
          await bookMakeUpAs(db, { personId: holder }, f.facilityId, credit, f.sessionA, now),
        ).toEqual({
          ok: true,
          outcome: "booked",
        });

        expect(
          await cancelSessionAs(
            db,
            { personId: f.coordinatorId },
            f.facilityId,
            f.sessionA,
            now,
            creditMembers,
          ),
        ).toEqual({ ok: true });

        // Whatever the deadline, the facility's cancellation gives the credit back, still valid.
        const back = (await creditsOf(f.facilityId, holder)).find((row) => row.id === credit);
        expect(back).toMatchObject({
          status: "UNUSED",
          bookedSessionId: null,
          expiresOn: "2027-01-07",
        });
        expect(await placesOn(f.sessionA)).toEqual([
          { person_id: holder, kind: "MAKE_UP", cancelled: true },
        ]);
        expect(await creditsOf(f.facilityId, member1)).toEqual(
          creditMembers
            ? [expect.objectContaining({ source: "SESSION_CANCELLED", status: "UNUSED" })]
            : [],
        );
      },
    );

    it("tells each person affected once, and nobody from another class", async () => {
      const f = await fixture(4);
      const first = await member(f, "2026-11-01");
      const second = await member(f, "2026-11-01");
      // Joins from the week of class B: on class B's list, not class A's.
      const laterJoiner = await member(f, "2026-12-08");
      const dropIn = await person(f.facilityId, "Ola");
      const otherDropIn = await person(f.facilityId, "Ewa");
      const makeUpHolder = await person(f.facilityId, "Piotr");
      const waiter = await person(f.facilityId, "Janek");

      expect(
        await signUpForSessionAs(db, { personId: dropIn }, f.facilityId, f.sessionA, now),
      ).toEqual({ ok: true, outcome: "booked" });
      const credit = await makeUpCreditOf(f, makeUpHolder, f.sessionB, "2026-12-08");
      expect(
        await bookMakeUpAs(db, { personId: makeUpHolder }, f.facilityId, credit, f.sessionA, now),
      ).toEqual({ ok: true, outcome: "booked" });
      // Class A is now full: the next sign-up waits.
      expect(
        await signUpForSessionAs(db, { personId: waiter }, f.facilityId, f.sessionA, now),
      ).toEqual({ ok: true, outcome: "asked" });
      expect(
        await signUpForSessionAs(db, { personId: otherDropIn }, f.facilityId, f.sessionB, now),
      ).toEqual({ ok: true, outcome: "booked" });

      expect(
        await cancelSessionAs(db, { personId: f.coordinatorId }, f.facilityId, f.sessionA, now),
      ).toEqual({ ok: true });

      const affected = [first, second, dropIn, makeUpHolder, waiter, f.coachId].sort();
      expect(await queuedFor(f.facilityId, "SESSION_CANCELLED")).toEqual(affected);
      expect(await queuedFor(f.facilityId, "SESSION_CANCELLED")).not.toContain(laterJoiner);
      expect(await queuedFor(f.facilityId, "SESSION_CANCELLED")).not.toContain(otherDropIn);
    });

    it("cancels the waiting requests for the class, with the reason the requester sees, and keeps the group's own requests", async () => {
      const f = await fixture(2);
      await member(f);
      await member(f);
      const waiter = await person(f.facilityId, "Janek");
      const otherWaiter = await person(f.facilityId, "Ewa");
      const makeUpHolder = await person(f.facilityId, "Piotr");
      const groupAsker = await person(f.facilityId, "Marek");

      // Class A is full with two members: every sign-up below waits.
      expect(
        await signUpForSessionAs(db, { personId: waiter }, f.facilityId, f.sessionA, now),
      ).toEqual({ ok: true, outcome: "asked" });
      expect(
        await signUpForSessionAs(db, { personId: otherWaiter }, f.facilityId, f.sessionA, now),
      ).toEqual({ ok: true, outcome: "asked" });
      const credit = await makeUpCreditOf(f, makeUpHolder, f.sessionB, "2026-12-08");
      expect(
        await bookMakeUpAs(db, { personId: makeUpHolder }, f.facilityId, credit, f.sessionA, now),
      ).toEqual({ ok: true, outcome: "asked" });
      // A request to join the group as a whole is not a request for one class.
      expect(await askToJoinAs(db, { personId: groupAsker }, f.facilityId, f.groupId, now)).toEqual(
        { ok: true, outcome: "asked" },
      );

      expect(
        await cancelSessionAs(db, { personId: f.coordinatorId }, f.facilityId, f.sessionA, now),
      ).toEqual({ ok: true });

      const requests = await requestsOn(f.sessionA);
      expect(requests).toHaveLength(3);
      for (const request of requests) {
        expect(request).toMatchObject({ status: "CANCELLED", decided_by_id: null });
        expect(request.decided_at).toEqual(now);
      }
      expect(await creditsOf(f.facilityId, makeUpHolder)).toMatchObject([
        { status: "UNUSED", bookedSessionId: null },
      ]);
      const { rows: groupRequests } = await owner.query<{ status: string }>(
        "select status::text as status from join_request where group_id = $1 and session_id is null and person_id = $2",
        [f.groupId, groupAsker],
      );
      expect(groupRequests).toEqual([{ status: "WAITING" }]);

      const mine = await myRequestsScreen(db, { personId: waiter }, f.facilityId, now);
      expect(mine.requests).toMatchObject([
        { status: "CANCELLED", cancelReason: "classCancelled", groupId: f.groupId },
      ]);
    });

    it("lets a request accepted at the same moment as the cancellation leave no place on the class", async () => {
      // Each round races an accept against a cancel; either order must end with no
      // place on the class. The session row lock makes one wait for the other.
      for (let round = 0; round < 3; round += 1) {
        const f = await fixture(1);
        await member(f);
        const waiter = await person(f.facilityId, `Janek ${String(round)}`);
        expect(
          await signUpForSessionAs(db, { personId: waiter }, f.facilityId, f.sessionA, now),
        ).toEqual({ ok: true, outcome: "asked" });
        const requestId = await requestIdOf(f.sessionA, waiter);

        const [cancelled, decided] = await Promise.all([
          cancelSessionAs(db, { personId: f.coordinatorId }, f.facilityId, f.sessionA, now),
          decideSessionRequestAs(
            db,
            { personId: f.coachId },
            f.facilityId,
            f.sessionA,
            requestId,
            acceptBeyond,
            now,
          ),
        ]);

        expect(cancelled).toEqual({ ok: true });
        expect(await isCancelled(f.sessionA)).toBe(true);
        // The accept either ran first (its place is then cancelled) or found the class cancelled.
        expect(decided.ok ? decided.outcome : "refused").toMatch(/accepted|refused/);
        const active = (await placesOn(f.sessionA)).filter((place) => !place.cancelled);
        expect(active).toEqual([]);
        const [request] = await requestsOn(f.sessionA);
        expect(request?.status).not.toBe("WAITING");
      }
    });
  });

  describe("moving a class", () => {
    it("keeps every person on the list and tells them", async () => {
      const f = await fixture();
      const first = await member(f);
      const dropIn = await person(f.facilityId, "Ola");
      expect(
        await signUpForSessionAs(db, { personId: dropIn }, f.facilityId, f.sessionA, now),
      ).toEqual({ ok: true, outcome: "booked" });
      const court = await createSpace(db, f.facilityId, { name: "Kort 2" });

      expect(
        await moveSessionAs(
          db,
          { personId: f.coordinatorId },
          f.facilityId,
          f.sessionA,
          { date: "2026-12-02", startMinute: 1080, durationMinutes: 60, spaceId: court },
          now,
        ),
      ).toEqual({ ok: true });

      expect(await sessionDate(f.sessionA)).toBe("2026-12-02");
      expect((await placesOn(f.sessionA)).filter((place) => !place.cancelled)).toEqual([
        expect.objectContaining({ person_id: dropIn, kind: "DROP_IN" }),
      ]);
      expect(await queuedFor(f.facilityId, "SESSION_MOVED")).toEqual(
        [first, dropIn, f.coachId].sort(),
      );
    });

    it("refuses a move that would take a member off the list, and changes nothing", async () => {
      const f = await fixture();
      await member(f);
      // Its membership ends before the 2 December class, so it doesn't cover the move.
      await member(f, "2026-11-01", "2026-12-02");

      expect(
        await moveSessionAs(
          db,
          { personId: f.coordinatorId },
          f.facilityId,
          f.sessionA,
          { date: "2026-12-02", startMinute: 1080, durationMinutes: 60, spaceId: await spaceOf(f) },
          now,
        ),
      ).toEqual({ ok: false, problems: ["listChanged"] });
      expect(await sessionDate(f.sessionA)).toBe("2026-12-01");
      expect(await queuedFor(f.facilityId, "SESSION_MOVED")).toEqual([]);
    });

    it("refuses a move that double-books the court and the coach", async () => {
      const f = await fixture();
      await member(f);
      // Class B is at the same time, on the same court, with the same coach.
      const result = await moveSessionAs(
        db,
        { personId: f.coordinatorId },
        f.facilityId,
        f.sessionA,
        { date: "2026-12-08", startMinute: 1080, durationMinutes: 60, spaceId: await spaceOf(f) },
        now,
      );
      expect(result.ok).toBe(false);
      expect(result.ok ? [] : result.problems).toEqual(
        expect.arrayContaining(["spaceTaken", "coachTaken"]),
      );
      expect(await sessionDate(f.sessionA)).toBe("2026-12-01");
    });
  });

  describe("capacity", () => {
    it("can't go below the places taken, drop-ins and make-ups included", async () => {
      const f = await fixture(4);
      await member(f);
      const dropIn = await person(f.facilityId, "Ola");
      await signUpForSessionAs(db, { personId: dropIn }, f.facilityId, f.sessionA, now);
      const holder = await person(f.facilityId, "Piotr");
      const credit = await makeUpCreditOf(f, holder, f.sessionB, "2026-12-08");
      await bookMakeUpAs(db, { personId: holder }, f.facilityId, credit, f.sessionA, now);

      const resize = (capacity: number) =>
        problemsOf(
          withFacility(db, f.facilityId, (tx) => setSessionCapacity(tx, f.sessionA, capacity, now)),
        );
      expect(await resize(2)).toEqual(["capacityBelowList"]);
      expect(await resize(3)).toBe("succeeded");
    });
  });

  describe("ending a group", () => {
    it("cancels its classes and waiting requests, tells everyone, and keeps unused credits valid", async () => {
      const f = await fixture(3);
      const first = await member(f);
      const dropIn = await person(f.facilityId, "Ola");
      await signUpForSessionAs(db, { personId: dropIn }, f.facilityId, f.sessionA, now);
      const holder = await person(f.facilityId, "Piotr");
      const credit = await makeUpCreditOf(f, holder, f.sessionB, "2026-12-08");
      await bookMakeUpAs(db, { personId: holder }, f.facilityId, credit, f.sessionA, now);
      const waiter = await person(f.facilityId, "Janek");
      await signUpForSessionAs(db, { personId: waiter }, f.facilityId, f.sessionA, now);
      const groupAsker = await person(f.facilityId, "Marek");
      await askToJoinAs(db, { personId: groupAsker }, f.facilityId, f.groupId, now);
      // An unused credit the member holds from another class of the facility.
      const unused = await makeUpCreditOf(f, first, f.sessionB, "2026-12-08");

      expect(
        await endGroupAs(db, { personId: f.coordinatorId }, f.facilityId, f.groupId, now),
      ).toMatchObject({ ok: true });

      expect(await isCancelled(f.sessionA)).toBe(true);
      expect(await isCancelled(f.sessionB)).toBe(true);
      expect((await placesOn(f.sessionA)).filter((place) => !place.cancelled)).toEqual([]);
      expect(await creditsOf(f.facilityId, holder)).toMatchObject([
        { status: "UNUSED", bookedSessionId: null },
      ]);
      const requests = await requestsOn(f.sessionA);
      expect(requests).toEqual([expect.objectContaining({ status: "CANCELLED" })]);
      expect(await creditsOf(f.facilityId, first)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: unused, status: "UNUSED", expiresOn: "2027-01-07" }),
        ]),
      );
      expect(await queuedFor(f.facilityId, "GROUP_ENDED")).toEqual(
        [first, dropIn, holder, waiter, groupAsker, f.coachId].sort(),
      );
    });
  });

  describe("a removed weekly time", () => {
    it("cancels its classes and releases their places, as a cancelled class does", async () => {
      const facilityId = await createFacility(db, `Klub ${randomUUID().slice(0, 8)}`);
      const coachId = await createCoach(db, facilityId, "Cezary");
      const { groupId } = await buildGroup(db, facilityId, {
        coachIds: [coachId],
        capacity: 4,
        enrollmentMode: "BOTH",
        weeklyTimes: [{ dayOfWeek: 2 }, { dayOfWeek: 4 }],
      });
      await withFacility(db, facilityId, (tx) => syncGroupSessions(tx, groupId, now, "refuse"));
      const { rows } = await owner.query<{ id: string }>(
        "select id from session where group_id = $1 and extract(isodow from local_date) = 2 order by starts_at limit 1",
        [groupId],
      );
      const tuesday = rows[0]?.id;
      if (tuesday === undefined) throw new Error("The group has no Tuesday class.");
      const dropIn = await createPerson(db, "Ola");
      await addRole(db, facilityId, dropIn, "MEMBER");
      expect(await signUpForSessionAs(db, { personId: dropIn }, facilityId, tuesday, now)).toEqual({
        ok: true,
        outcome: "booked",
      });

      await withFacility(db, facilityId, async (tx) => {
        await tx.groupWeeklyTime.deleteMany({ where: { groupId, dayOfWeek: 2 } });
        await syncGroupSessions(tx, groupId, now, "skip");
      });

      expect(await isCancelled(tuesday)).toBe(true);
      expect(await placesOn(tuesday)).toEqual([
        { person_id: dropIn, kind: "DROP_IN", cancelled: true },
      ]);
      const { rows: thursdays } = await owner.query<{ cancelled: boolean }>(
        "select cancelled from session where group_id = $1 and extract(isodow from local_date) = 4",
        [groupId],
      );
      expect(thursdays.length).toBeGreaterThan(0);
      expect(thursdays.every((row) => !row.cancelled)).toBe(true);
    });
  });

  /** The space the group's classes are on (the default for a move). */
  async function spaceOf(f: Fixture): Promise<string> {
    const { rows } = await owner.query<{ space_id: string }>(
      "select space_id from session where id = $1",
      [f.sessionA],
    );
    const spaceId = rows[0]?.space_id;
    if (spaceId === undefined) throw new Error("The class has no space.");
    return spaceId;
  }
});

/** A form with one field, as a browser sends it. */
function formWith(name: string, value: string): FormData {
  const data = new FormData();
  data.append(name, value);
  return data;
}
