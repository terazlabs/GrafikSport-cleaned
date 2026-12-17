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
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import type { GroupEnrollmentMode } from "@/generated/prisma/client";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { giveAbsenceNoticeAs } from "@/lib/absences/absence-commands";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { addMember, leaveGroup, type RequestDecision } from "@/lib/requests/requests";
import { findSession } from "@/lib/sessions/sessions";
import {
  cancelDropInAs,
  decideSessionRequestAs,
  sessionPlacesScreen,
  signUpForSessionAs,
} from "@/lib/sessions/session-place-commands";
import { signUpForSession } from "@/lib/sessions/session-places";

const now = new Date("2026-11-30T12:00:00Z");
const later = new Date("2026-11-30T12:30:00Z");
const afterLater = new Date("2026-11-30T12:31:00Z");
const afternoon = new Date("2026-11-30T14:00:00Z");
const tuesday = new Date("2026-12-01T17:00:00Z");
const duringClass = new Date("2026-12-01T17:30:00Z");
const accept = { kind: "accept", beyondCapacity: false } as const;
const acceptBeyond = { kind: "accept", beyondCapacity: true } as const;

describe("single-class places", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
    await db.$disconnect();
  });

  /** A facility with a coach, a group they coach, its Tuesday session, and `members` members. */
  async function fixture(
    options: { mode?: GroupEnrollmentMode; capacity?: number; members?: number } = {},
  ) {
    const facilityId = await createFacility(db, `Klub ${randomUUID().slice(0, 8)}`);
    const coachId = await createCoach(db, facilityId, "Cezary");
    const capacity = options.capacity ?? 2;
    const { groupId } = await buildGroup(db, facilityId, {
      coachIds: [coachId],
      capacity,
      enrollmentMode: options.mode ?? "DROP_INS",
    });
    const sessionId = await createSession(db, facilityId, { groupId, startsAt: tuesday, capacity });
    const members: string[] = [];
    for (let index = 0; index < (options.members ?? 0); index += 1) {
      const member = await createMembership(db, facilityId, { groupId, startsOn: "2026-11-01" });
      members.push(member.personId);
    }
    return { facilityId, groupId, coachId, sessionId, members };
  }

  /** Someone with a role at the facility (a member, who may sign up for a drop-in). */
  async function person(facilityId: string, givenName: string): Promise<{ personId: string }> {
    const personId = await createPerson(db, givenName);
    await addRole(db, facilityId, personId, "MEMBER");
    return { personId };
  }

  async function enrolmentsOf(facilityId: string, sessionId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.sessionEnrolment.findMany({
        where: { sessionId },
        orderBy: { createdAt: "asc" },
        select: { personId: true, cancelledAt: true, joinRequestId: true },
      }),
    );
  }

  async function requestsOf(facilityId: string, sessionId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.joinRequest.findMany({
        where: { sessionId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, personId: true, groupId: true, status: true, decidedById: true },
      }),
    );
  }

  async function queuedFor(facilityId: string, personId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.notificationQueue.findMany({
        where: { personId },
        orderBy: { createdAt: "asc" },
        select: { kind: true, params: true },
      }),
    );
  }

  async function onListCount(facilityId: string, sessionId: string): Promise<number> {
    const session = await withFacility(db, facilityId, (tx) => findSession(tx, sessionId));
    return session?.list.length ?? -1;
  }

  describe("signing up for a drop-in place", () => {
    it("gives a drop-in place when the session has one free, and lists it with the members", async () => {
      const { facilityId, sessionId, members } = await fixture({ capacity: 2, members: 1 });
      const anna = await person(facilityId, "Anna");

      expect(await signUpForSessionAs(db, anna, facilityId, sessionId, now)).toEqual({
        ok: true,
        outcome: "booked",
      });
      expect(await enrolmentsOf(facilityId, sessionId)).toEqual([
        { personId: anna.personId, cancelledAt: null, joinRequestId: null },
      ]);
      const session = await withFacility(db, facilityId, (tx) => findSession(tx, sessionId));
      expect(session?.list.map((member) => member.personId).sort()).toEqual(
        [anna.personId, ...members].sort(),
      );
      expect(session?.onList).toBe(2);
    });

    it("works for a group that takes both members and drop-ins", async () => {
      const { facilityId, sessionId } = await fixture({ mode: "BOTH", capacity: 3 });
      const anna = await person(facilityId, "Anna");
      expect(await signUpForSessionAs(db, anna, facilityId, sessionId, now)).toEqual({
        ok: true,
        outcome: "booked",
      });
    });

    it("refuses a group that takes members only, and writes nothing", async () => {
      const { facilityId, sessionId } = await fixture({ mode: "MEMBERS", capacity: 2 });
      const anna = await person(facilityId, "Anna");

      expect(await signUpForSessionAs(db, anna, facilityId, sessionId, now)).toEqual({
        ok: false,
        problems: ["dropInsOff"],
      });
      expect(await enrolmentsOf(facilityId, sessionId)).toEqual([]);
      expect(await requestsOf(facilityId, sessionId)).toEqual([]);
    });

    it("refuses a session that is cancelled or has started, and a member of the group", async () => {
      const { facilityId, groupId, sessionId } = await fixture({ capacity: 2, members: 1 });
      const anna = await person(facilityId, "Anna");
      const started = await signUpForSessionAs(db, anna, facilityId, sessionId, duringClass);
      expect(started).toEqual({ ok: false, problems: ["sessionStarted"] });

      const cancelled = await createSession(db, facilityId, {
        groupId,
        startsAt: new Date("2026-12-08T17:00:00Z"),
        cancelled: true,
      });
      expect(await signUpForSessionAs(db, anna, facilityId, cancelled, now)).toEqual({
        ok: false,
        problems: ["sessionCancelled"],
      });

      const member = await createMembership(db, facilityId, { groupId, startsOn: "2026-11-01" });
      expect(
        await signUpForSessionAs(db, { personId: member.personId }, facilityId, sessionId, now),
      ).toEqual({ ok: false, problems: ["alreadyOnList"] });
    });

    it("says so for a second sign-up, and keeps one active place per person", async () => {
      const { facilityId, sessionId } = await fixture({ capacity: 2 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);

      expect(await signUpForSessionAs(db, anna, facilityId, sessionId, later)).toEqual({
        ok: true,
        outcome: "alreadyBooked",
      });
      expect(await enrolmentsOf(facilityId, sessionId)).toHaveLength(1);
    });

    it("answers a repeated sign-up for a waiting request without a second request", async () => {
      const { facilityId, sessionId } = await fixture({ capacity: 1, members: 1 });
      const ben = await person(facilityId, "Ben");
      expect(await signUpForSessionAs(db, ben, facilityId, sessionId, now)).toEqual({
        ok: true,
        outcome: "asked",
      });
      expect(await signUpForSessionAs(db, ben, facilityId, sessionId, later)).toEqual({
        ok: true,
        outcome: "alreadyWaiting",
      });
      expect(await requestsOf(facilityId, sessionId)).toHaveLength(1);
    });
  });

  describe("a full session", () => {
    it("takes a request to join it, not a place", async () => {
      const { facilityId, groupId, sessionId } = await fixture({ capacity: 1, members: 1 });
      const anna = await person(facilityId, "Anna");

      expect(await signUpForSessionAs(db, anna, facilityId, sessionId, now)).toEqual({
        ok: true,
        outcome: "asked",
      });
      expect(await enrolmentsOf(facilityId, sessionId)).toEqual([]);
      expect(await requestsOf(facilityId, sessionId)).toMatchObject([
        { personId: anna.personId, groupId, status: "WAITING", decidedById: null },
      ]);
    });

    it("lets exactly one of two sign-ups at the same moment take the last place", async () => {
      // Both sign-ups run at once for one place. The session's lock makes one
      // wait for the other; the second then sees the place taken, and asks.
      const { facilityId, sessionId } = await fixture({ capacity: 1 });
      const first = await person(facilityId, "Anna");
      const second = await person(facilityId, "Ben");

      const results = await Promise.all([
        signUpForSessionAs(db, first, facilityId, sessionId, now),
        signUpForSessionAs(db, second, facilityId, sessionId, now),
      ]);

      expect(results.map((result) => (result.ok ? result.outcome : "refused")).sort()).toEqual([
        "asked",
        "booked",
      ]);
      const enrolments = await enrolmentsOf(facilityId, sessionId);
      expect(enrolments).toHaveLength(1);
      expect(await requestsOf(facilityId, sessionId)).toHaveLength(1);
    });

    it("makes a second sign-up wait for the session's lock, then see the place taken", async () => {
      // Without the session lock, the second sign-up would count the places before
      // the first one commits, see one free, and book a second place in a session
      // of one. The first one holds the lock, takes the place, and waits.
      const { facilityId, sessionId } = await fixture({ capacity: 1 });
      const first = await person(facilityId, "Anna");
      const second = await person(facilityId, "Ben");

      let holding!: () => void;
      const held = new Promise<void>((resolve) => (holding = resolve));
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const holder = withFacility(db, facilityId, async (tx) => {
        await signUpForSession(tx, { sessionId, personId: first.personId, now });
        holding();
        await gate;
      });
      await held;

      const contender = signUpForSessionAs(db, second, facilityId, sessionId, now);
      await expect
        .poll(
          async () => {
            const { rows } = await owner.query<{ waiting: number }>(
              `select count(*)::int as waiting from pg_stat_activity
                where wait_event_type = 'Lock' and query like '%for update%'`,
            );
            return rows[0]?.waiting ?? 0;
          },
          { timeout: 10_000 },
        )
        .toBeGreaterThan(0);
      release();
      await holder;

      expect(await contender).toEqual({ ok: true, outcome: "asked" });
      expect(await enrolmentsOf(facilityId, sessionId)).toHaveLength(1);
    });
  });

  describe("a place that frees", () => {
    it("is not freed twice by the notice of a member who has since left", async () => {
      // Capacity 2, members Ada and Ben. Ada gives an in-time notice for the class
      // a week later, then leaves from Tuesday: her place in that class is gone
      // twice over, so only one place is free there, not two.
      const { facilityId, groupId, members } = await fixture({ capacity: 2, members: 2 });
      const nextWeek = await createSession(db, facilityId, {
        groupId,
        startsAt: new Date("2026-12-08T17:00:00Z"),
        capacity: 2,
      });
      const [ada] = members;
      if (ada === undefined) throw new Error("The fixture has members.");
      expect(
        await giveAbsenceNoticeAs(db, { personId: ada }, facilityId, nextWeek, ada, now),
      ).toEqual({ ok: true, outcome: "given", inTime: true });
      expect(
        await withFacility(db, facilityId, (tx) => leaveGroup(tx, { groupId, personId: ada, now })),
      ).toEqual({ ok: true, outcome: "left" });

      const anna = await person(facilityId, "Anna");
      const bea = await person(facilityId, "Bea");
      expect(await signUpForSessionAs(db, anna, facilityId, nextWeek, later)).toEqual({
        ok: true,
        outcome: "booked",
      });
      expect(await signUpForSessionAs(db, bea, facilityId, nextWeek, afterLater)).toEqual({
        ok: true,
        outcome: "asked",
      });
      expect(await sessionPlacesScreen(db, anna, facilityId, nextWeek, afterLater)).toMatchObject({
        capacity: 2,
        taken: 2,
        open: 0,
      });
    });

    it("goes to the earliest waiting request in the same transaction, when an in-time notice frees it", async () => {
      const { facilityId, sessionId, members } = await fixture({ capacity: 1, members: 1 });
      const anna = await person(facilityId, "Anna");
      const ben = await person(facilityId, "Ben");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);
      await signUpForSessionAs(db, ben, facilityId, sessionId, later);
      const [member] = members;
      if (member === undefined) throw new Error("The fixture has a member.");

      const notice = await giveAbsenceNoticeAs(
        db,
        { personId: member },
        facilityId,
        sessionId,
        member,
        new Date("2026-11-30T13:00:00Z"),
      );
      expect(notice).toEqual({ ok: true, outcome: "given", inTime: true });

      const requests = await requestsOf(facilityId, sessionId);
      const [annaRequest, benRequest] = requests;
      expect(annaRequest?.status).toBe("ACCEPTED");
      expect(benRequest?.status).toBe("WAITING");
      expect(await enrolmentsOf(facilityId, sessionId)).toEqual([
        { personId: anna.personId, cancelledAt: null, joinRequestId: annaRequest?.id },
      ]);
      // Accepted by the system, so nobody decided it.
      expect(annaRequest?.decidedById).toBeNull();
      expect(await queuedFor(facilityId, anna.personId)).toMatchObject([
        { kind: "SESSION_REQUEST_ACCEPTED", params: { startsAt: tuesday.toISOString() } },
      ]);
      expect(await queuedFor(facilityId, ben.personId)).toEqual([]);
    });

    it("lets a drop-in cancel at any time before the session; the earliest request takes the place", async () => {
      const { facilityId, sessionId } = await fixture({ capacity: 1 });
      const anna = await person(facilityId, "Anna");
      const ben = await person(facilityId, "Ben");
      const cara = await person(facilityId, "Cara");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);
      await signUpForSessionAs(db, ben, facilityId, sessionId, later);
      await signUpForSessionAs(db, cara, facilityId, sessionId, afterLater);

      expect(await cancelDropInAs(db, anna, facilityId, sessionId, afternoon)).toEqual({
        ok: true,
        outcome: "cancelled",
      });
      // Ben asked first, so Ben takes the place; Cara keeps waiting.
      const [benRequest, caraRequest] = await requestsOf(facilityId, sessionId);
      expect(benRequest?.personId).toBe(ben.personId);
      expect(benRequest?.status).toBe("ACCEPTED");
      expect(caraRequest?.status).toBe("WAITING");
      const enrolments = await enrolmentsOf(facilityId, sessionId);
      expect(enrolments.map((row) => [row.personId, row.cancelledAt !== null])).toEqual([
        [anna.personId, true],
        [ben.personId, false],
      ]);
      expect(await queuedFor(facilityId, ben.personId)).toMatchObject([
        { kind: "SESSION_REQUEST_ACCEPTED" },
      ]);
    });

    it("refuses a drop-in's cancellation once the session has started", async () => {
      const { facilityId, sessionId } = await fixture({ capacity: 1 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);

      expect(await cancelDropInAs(db, anna, facilityId, sessionId, duringClass)).toEqual({
        ok: false,
        problems: ["sessionStarted"],
      });
      expect(await enrolmentsOf(facilityId, sessionId)).toEqual([
        { personId: anna.personId, cancelledAt: null, joinRequestId: null },
      ]);
    });

    it("refuses to cancel for someone with no place, and frees nothing", async () => {
      const { facilityId, sessionId } = await fixture({ capacity: 1 });
      const anna = await person(facilityId, "Anna");
      expect(await cancelDropInAs(db, anna, facilityId, sessionId, now)).toEqual({
        ok: false,
        problems: ["noPlace"],
      });
    });
  });

  describe("accepting and declining requests for a session", () => {
    it("lets the group's coach accept beyond capacity, and refuses a full session without it", async () => {
      const { facilityId, coachId, sessionId } = await fixture({ capacity: 1, members: 1 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);
      const [request] = await requestsOf(facilityId, sessionId);
      const requestId = request?.id ?? "";
      const coach = { personId: coachId };

      expect(
        await decideSessionRequestAs(db, coach, facilityId, sessionId, requestId, accept, later),
      ).toEqual({ ok: false, problems: ["full"] });

      expect(
        await decideSessionRequestAs(
          db,
          coach,
          facilityId,
          sessionId,
          requestId,
          acceptBeyond,
          later,
        ),
      ).toEqual({ ok: true, outcome: "accepted" });
      expect(await onListCount(facilityId, sessionId)).toBe(2);
      expect(await queuedFor(facilityId, anna.personId)).toMatchObject([
        { kind: "SESSION_REQUEST_ACCEPTED" },
      ]);
    });

    it("lets a coordinator of the facility accept beyond capacity, for any group", async () => {
      const { facilityId, sessionId } = await fixture({ capacity: 1, members: 1 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);
      const [request] = await requestsOf(facilityId, sessionId);
      const coordinator = await createPerson(db, "Kora");
      await addRole(db, facilityId, coordinator, "COORDINATOR");

      expect(
        await decideSessionRequestAs(
          db,
          { personId: coordinator },
          facilityId,
          sessionId,
          request?.id ?? "",
          acceptBeyond,
          later,
        ),
      ).toEqual({ ok: true, outcome: "accepted" });
      expect(await enrolmentsOf(facilityId, sessionId)).toMatchObject([
        { personId: anna.personId, cancelledAt: null },
      ]);
    });

    it("refuses a coach of another group, and a member, who may not decide the request", async () => {
      const { facilityId, sessionId } = await fixture({ capacity: 1, members: 1 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);
      const [request] = await requestsOf(facilityId, sessionId);
      const requestId = request?.id ?? "";

      const otherCoach = await createCoach(db, facilityId, "Olga");
      await buildGroup(db, facilityId, { coachIds: [otherCoach] });
      await expect(
        decideSessionRequestAs(
          db,
          { personId: otherCoach },
          facilityId,
          sessionId,
          requestId,
          acceptBeyond,
          later,
        ),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);

      await expect(
        decideSessionRequestAs(db, anna, facilityId, sessionId, requestId, acceptBeyond, later),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      expect(await enrolmentsOf(facilityId, sessionId)).toEqual([]);
    });

    it("declines a request with a reason the person is told, and takes no place", async () => {
      const { facilityId, coachId, sessionId } = await fixture({ capacity: 1, members: 1 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);
      const [request] = await requestsOf(facilityId, sessionId);
      const decision: RequestDecision = { kind: "decline", reason: "Pełna grupa w tym tygodniu" };

      expect(
        await decideSessionRequestAs(
          db,
          { personId: coachId },
          facilityId,
          sessionId,
          request?.id ?? "",
          decision,
          later,
        ),
      ).toEqual({ ok: true, outcome: "declined" });
      expect(await enrolmentsOf(facilityId, sessionId)).toEqual([]);
      expect(await queuedFor(facilityId, anna.personId)).toMatchObject([
        { kind: "SESSION_REQUEST_DECLINED", params: { reason: "Pełna grupa w tym tygodniu" } },
      ]);
    });
  });

  describe("membership and mode", () => {
    it("releases a drop-in place the group membership now covers, so the person is counted once", async () => {
      const { facilityId, groupId, sessionId } = await fixture({ mode: "BOTH", capacity: 2 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);
      expect(await onListCount(facilityId, sessionId)).toBe(1);

      // Joining the group from its next class (the Tuesday) covers this session.
      await withFacility(db, facilityId, (tx) =>
        addMember(tx, { groupId, personId: anna.personId, beyondCapacity: false, now: later }),
      );

      const enrolments = await enrolmentsOf(facilityId, sessionId);
      expect(enrolments.map((row) => row.cancelledAt !== null)).toEqual([true]);
      expect(await onListCount(facilityId, sessionId)).toBe(1);
    });

    it("applies a mode change from now: a drop-in place is kept, a new sign-up is refused", async () => {
      const { facilityId, groupId, sessionId } = await fixture({ mode: "DROP_INS", capacity: 2 });
      const anna = await person(facilityId, "Anna");
      const ben = await person(facilityId, "Ben");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);

      await withFacility(db, facilityId, (tx) =>
        tx.group.update({ where: { id: groupId }, data: { enrollmentMode: "MEMBERS" } }),
      );

      expect(await signUpForSessionAs(db, ben, facilityId, sessionId, later)).toEqual({
        ok: false,
        problems: ["dropInsOff"],
      });
      expect(await enrolmentsOf(facilityId, sessionId)).toEqual([
        { personId: anna.personId, cancelledAt: null, joinRequestId: null },
      ]);
      expect(await cancelDropInAs(db, anna, facilityId, sessionId, later)).toEqual({
        ok: true,
        outcome: "cancelled",
      });
    });
  });

  describe("the session page and facility scope", () => {
    it("shows a person their own place and sign-up state, and the waiting requests to a coach only", async () => {
      const { facilityId, coachId, sessionId } = await fixture({ capacity: 1, members: 1 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);

      const asAnna = await sessionPlacesScreen(db, anna, facilityId, sessionId, later);
      expect(asAnna?.yourRequestId).not.toBeNull();
      expect(asAnna?.waiting).toEqual([]);
      expect(asAnna?.manages).toBe(false);

      const asCoach = await sessionPlacesScreen(
        db,
        { personId: coachId },
        facilityId,
        sessionId,
        later,
      );
      expect(asCoach?.manages).toBe(true);
      expect(asCoach?.waiting.map((request) => request.givenName)).toEqual(["Anna"]);
    });

    it("refuses a session of another facility, and keeps its places to its own facility", async () => {
      const { facilityId, sessionId } = await fixture({ capacity: 2 });
      const anna = await person(facilityId, "Anna");
      await signUpForSessionAs(db, anna, facilityId, sessionId, now);

      const other = await createFacility(db, "Inny klub");
      const outsider = await person(other, "Olaf");
      await expect(signUpForSessionAs(db, outsider, other, sessionId, now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );

      expect(await withFacility(db, other, (tx) => tx.sessionEnrolment.count())).toBe(0);
      expect(await withFacility(db, other, (tx) => tx.joinRequest.count())).toBe(0);
    });
  });
});
