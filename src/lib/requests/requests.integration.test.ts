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
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { coversDate } from "@/lib/groups/group-rules";
import { type GroupScheduleListener, groupScheduleListeners } from "@/lib/groups/group-schedule";
import { endGroup, lockGroup } from "@/lib/groups/groups";

import {
  addMemberAs,
  askToJoinAs,
  decideRequestAs,
  groupRequestsScreen,
  inboxScreen,
  joinPage,
  leaveGroupAs,
  myRequestsScreen,
  removeMemberAs,
  withdrawRequestAs,
} from "./request-commands";
import { addMember, type RequestDecision } from "./requests";

const now = new Date("2026-11-30T12:00:00Z");
const tuesday = new Date("2026-12-01T17:00:00Z");
const thursday = new Date("2026-12-03T17:00:00Z");
const lastTuesday = new Date("2026-11-24T17:00:00Z");
const accept = { kind: "accept", beyondCapacity: false } as const;
const acceptBeyond = { kind: "accept", beyondCapacity: true } as const;

describe("requests to join a group", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
    await db.$disconnect();
  });

  /** A facility with a coach and a group they coach. */
  async function fixture(
    options: {
      capacity?: number;
      enrollmentMode?: GroupEnrollmentMode;
      ended?: boolean;
      members?: number;
    } = {},
  ) {
    const facilityId = await createFacility(db);
    const coachId = await createCoach(db, facilityId, "Anna");
    const { groupId } = await buildGroup(db, facilityId, {
      coachIds: [coachId],
      capacity: options.capacity ?? 12,
      enrollmentMode: options.enrollmentMode ?? "MEMBERS",
      ended: options.ended ?? false,
    });
    for (let index = 0; index < (options.members ?? 0); index += 1) {
      await createMembership(db, facilityId, { groupId, startsOn: "2026-11-01" });
    }
    return { facilityId, groupId, coachId };
  }

  /** Someone with no role at the facility yet: the person asking to join. */
  async function asker(): Promise<{ personId: string }> {
    return { personId: await createPerson(db, "Ola") };
  }

  async function requestOf(facilityId: string, groupId: string, personId: string): Promise<string> {
    const request = await withFacility(db, facilityId, (tx) =>
      tx.joinRequest.findFirstOrThrow({
        where: { groupId, personId },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      }),
    );
    return request.id;
  }

  async function currentMembers(facilityId: string, groupId: string): Promise<number> {
    return withFacility(db, facilityId, (tx) =>
      tx.groupMembership.count({ where: { groupId, endsOn: null } }),
    );
  }

  async function membershipsOf(facilityId: string, groupId: string, personId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.groupMembership.findMany({
        where: { groupId, personId },
        orderBy: { startsOn: "asc" },
        select: { id: true, startsOn: true, endsOn: true },
      }),
    );
  }

  const asDate = (value: Date | null) => (value === null ? null : value.toISOString().slice(0, 10));

  describe("asking, accepting and declining", () => {
    it("accepts a request from the group's next class and gives the Member role", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      await createSession(db, facilityId, { groupId, startsAt: tuesday });
      await createSession(db, facilityId, { groupId, startsAt: thursday });
      const person = await asker();

      expect(await askToJoinAs(db, person, facilityId, groupId, now)).toEqual({
        ok: true,
        outcome: "asked",
      });
      const requestId = await requestOf(facilityId, groupId, person.personId);
      expect(
        await decideRequestAs(
          db,
          { personId: coachId },
          facilityId,
          groupId,
          requestId,
          accept,
          now,
        ),
      ).toEqual({ ok: true, outcome: "accepted" });

      const [membership] = await membershipsOf(facilityId, groupId, person.personId);
      expect(asDate(membership?.startsOn ?? null)).toBe("2026-12-01");
      expect(membership?.endsOn).toBeNull();
      const roles = await withFacility(db, facilityId, (tx) =>
        tx.facilityRole.findMany({ where: { personId: person.personId }, select: { kind: true } }),
      );
      expect(roles.map((role) => role.kind)).toEqual(["MEMBER"]);

      const mine = await myRequestsScreen(db, person, facilityId, now);
      expect(mine.requests.map((request) => request.status)).toEqual(["ACCEPTED"]);
      expect(mine.memberships.map((item) => item.startsOn)).toEqual(["2026-12-01"]);
    });

    it("starts from tomorrow when the group has no class to come (and no earlier one counts)", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      await createSession(db, facilityId, { groupId, startsAt: lastTuesday });
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const requestId = await requestOf(facilityId, groupId, person.personId);

      await decideRequestAs(db, { personId: coachId }, facilityId, groupId, requestId, accept, now);

      const [membership] = await membershipsOf(facilityId, groupId, person.personId);
      expect(asDate(membership?.startsOn ?? null)).toBe("2026-12-01");
      expect(coversDate({ startsOn: "2026-12-01", endsOn: null }, "2026-11-30")).toBe(false);
    });

    it("declines only with a reason, which the person sees, trimmed", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const requestId = await requestOf(facilityId, groupId, person.personId);

      expect(
        await decideRequestAs(
          db,
          { personId: coachId },
          facilityId,
          groupId,
          requestId,
          { kind: "decline", reason: "   " },
          now,
        ),
      ).toEqual({ ok: false, problems: ["reasonRequired"] });
      expect((await myRequestsScreen(db, person, facilityId, now)).requests[0]?.status).toBe(
        "WAITING",
      );

      expect(
        await decideRequestAs(
          db,
          { personId: coachId },
          facilityId,
          groupId,
          requestId,
          { kind: "decline", reason: "  Pełna grupa w tym semestrze  " },
          now,
        ),
      ).toEqual({ ok: true, outcome: "declined" });
      const [mine] = (await myRequestsScreen(db, person, facilityId, now)).requests;
      expect(mine?.status).toBe("DECLINED");
      expect(mine?.declineReason).toBe("Pełna grupa w tym semestrze");
      expect(await currentMembers(facilityId, groupId)).toBe(0);
    });

    it("keeps one waiting request: asking again adds nothing", async () => {
      const { facilityId, groupId } = await fixture();
      const person = await asker();

      expect(await askToJoinAs(db, person, facilityId, groupId, now)).toEqual({
        ok: true,
        outcome: "asked",
      });
      expect(await askToJoinAs(db, person, facilityId, groupId, now)).toEqual({
        ok: true,
        outcome: "alreadyWaiting",
      });
      const rows = await withFacility(db, facilityId, (tx) =>
        tx.joinRequest.count({ where: { groupId, personId: person.personId } }),
      );
      expect(rows).toBe(1);
    });

    it("refuses a member, a drop-ins-only group and an ended group", async () => {
      const member = await fixture({ members: 0 });
      const memberPerson = await asker();
      await createMembership(db, member.facilityId, {
        groupId: member.groupId,
        personId: memberPerson.personId,
        startsOn: "2026-11-01",
      });
      expect(await askToJoinAs(db, memberPerson, member.facilityId, member.groupId, now)).toEqual({
        ok: true,
        outcome: "alreadyMember",
      });

      const drops = await fixture({ enrollmentMode: "DROP_INS" });
      expect(await askToJoinAs(db, await asker(), drops.facilityId, drops.groupId, now)).toEqual({
        ok: false,
        problems: ["dropInsOnly"],
      });

      const ended = await fixture({ ended: true });
      expect(await askToJoinAs(db, await asker(), ended.facilityId, ended.groupId, now)).toEqual({
        ok: false,
        problems: ["ended"],
      });
    });

    it("lets the person withdraw their own waiting request only", async () => {
      const { facilityId, groupId } = await fixture();
      const person = await asker();
      const other = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const requestId = await requestOf(facilityId, groupId, person.personId);

      expect(await withdrawRequestAs(db, other, facilityId, requestId, now)).toEqual({
        ok: false,
        problems: ["notWaiting"],
      });
      expect(await withdrawRequestAs(db, person, facilityId, requestId, now)).toEqual({
        ok: true,
        outcome: "withdrawn",
      });
      expect((await myRequestsScreen(db, person, facilityId, now)).requests[0]?.status).toBe(
        "WITHDRAWN",
      );
    });
  });

  describe("capacity", () => {
    it("refuses a full group without an explicit beyond-capacity acceptance", async () => {
      const { facilityId, groupId, coachId } = await fixture({ capacity: 2, members: 2 });
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const requestId = await requestOf(facilityId, groupId, person.personId);

      expect(
        await decideRequestAs(
          db,
          { personId: coachId },
          facilityId,
          groupId,
          requestId,
          accept,
          now,
        ),
      ).toEqual({ ok: false, problems: ["full"] });
      expect(await currentMembers(facilityId, groupId)).toBe(2);

      expect(
        await decideRequestAs(
          db,
          { personId: coachId },
          facilityId,
          groupId,
          requestId,
          acceptBeyond,
          now,
        ),
      ).toEqual({ ok: true, outcome: "accepted" });
      expect(await currentMembers(facilityId, groupId)).toBe(3);
    });

    it("lets exactly one of two concurrent accepts take the last place", async () => {
      const { facilityId, groupId, coachId } = await fixture({ capacity: 2, members: 1 });
      const first = await asker();
      const second = await asker();
      await askToJoinAs(db, first, facilityId, groupId, now);
      await askToJoinAs(db, second, facilityId, groupId, now);
      const firstRequest = await requestOf(facilityId, groupId, first.personId);
      const secondRequest = await requestOf(facilityId, groupId, second.personId);

      const results = await Promise.all([
        decideRequestAs(db, { personId: coachId }, facilityId, groupId, firstRequest, accept, now),
        decideRequestAs(db, { personId: coachId }, facilityId, groupId, secondRequest, accept, now),
      ]);

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, problems: ["full"] }]);
      expect(await currentMembers(facilityId, groupId)).toBe(2);
    });

    it("makes a second accept wait for the group's lock, then see the place taken", async () => {
      // Without the group lock, the second accept would count before the first
      // one commits, see a free place, and add a third member to a group of two.
      const { facilityId, groupId, coachId } = await fixture({ capacity: 2, members: 1 });
      const first = await asker();
      const second = await asker();
      await askToJoinAs(db, first, facilityId, groupId, now);
      await askToJoinAs(db, second, facilityId, groupId, now);
      const secondRequest = await requestOf(facilityId, groupId, second.personId);

      let holding!: () => void;
      const held = new Promise<void>((resolve) => (holding = resolve));
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      // Holds the group's lock and takes the last place, uncommitted, the way
      // an accept does.
      const holder = withFacility(db, facilityId, async (tx) => {
        await lockGroup(tx, groupId);
        await addMember(tx, { groupId, personId: first.personId, beyondCapacity: false, now });
        holding();
        await gate;
      });
      await held;

      const contender = decideRequestAs(
        db,
        { personId: coachId },
        facilityId,
        groupId,
        secondRequest,
        accept,
        now,
      );
      // The contender is now queued behind the holder's lock.
      await expect
        .poll(
          async () => {
            const { rows } = await owner.query<{ waiting: number }>(
              `select count(*)::int as waiting from pg_stat_activity
                where wait_event_type = 'Lock' and query like '%for no key update%'`,
            );
            return rows[0]?.waiting ?? 0;
          },
          { timeout: 10_000 },
        )
        .toBeGreaterThan(0);
      release();
      await holder;

      expect(await contender).toEqual({ ok: false, problems: ["full"] });
      expect(await currentMembers(facilityId, groupId)).toBe(2);
    });
  });

  describe("who decides", () => {
    it("lets only the group's coaches and coordinators decide, and says not found to anyone else", async () => {
      const { facilityId, groupId } = await fixture();
      const otherCoachId = await createCoach(db, facilityId, "Piotr");
      const coordinator = await createPerson(db, "Maria");
      await addRole(db, facilityId, coordinator, "COORDINATOR");
      const staff = await createPerson(db, "Tomek");
      await addRole(db, facilityId, staff, "STAFF");
      const member = await createPerson(db, "Basia");
      await addRole(db, facilityId, member, "MEMBER");

      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const requestId = await requestOf(facilityId, groupId, person.personId);
      const decide = (who: string) =>
        decideRequestAs(db, { personId: who }, facilityId, groupId, requestId, accept, now);

      await expect(decide(otherCoachId)).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(decide(staff)).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(decide(member)).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      expect(await decide(coordinator)).toEqual({ ok: true, outcome: "accepted" });
    });

    it("shows the waiting list only to the group's coaches and coordinators", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const otherCoachId = await createCoach(db, facilityId, "Piotr");
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);

      const screen = await groupRequestsScreen(db, { personId: coachId }, facilityId, groupId, now);
      expect(screen?.waiting.map((request) => request.givenName)).toEqual(["Ola"]);
      expect(
        await groupRequestsScreen(db, { personId: otherCoachId }, facilityId, groupId, now),
      ).toBeNull();
      await expect(
        groupRequestsScreen(db, person, facilityId, groupId, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    });

    it("lets a coach see a requester's name only while the request waits", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const visible = () =>
        withFacility(db, facilityId, (tx) =>
          tx.person.findUnique({ where: { id: person.personId }, select: { id: true } }),
        );
      expect(await visible()).not.toBeNull();

      const requestId = await requestOf(facilityId, groupId, person.personId);
      await decideRequestAs(
        db,
        { personId: coachId },
        facilityId,
        groupId,
        requestId,
        { kind: "decline", reason: "Brak miejsc" },
        now,
      );
      expect(await visible()).toBeNull();
    });
  });

  describe("leaving and removing", () => {
    it("ends a membership from the next class, and past classes keep showing the member", async () => {
      const { facilityId, groupId } = await fixture();
      await createSession(db, facilityId, { groupId, startsAt: lastTuesday, cancelled: false });
      await createSession(db, facilityId, { groupId, startsAt: tuesday });
      const { personId } = await createMembership(db, facilityId, {
        groupId,
        startsOn: "2026-11-01",
      });

      expect(await leaveGroupAs(db, { personId }, facilityId, groupId, now)).toEqual({
        ok: true,
        outcome: "left",
      });
      const [membership] = await membershipsOf(facilityId, groupId, personId);
      expect(asDate(membership?.endsOn ?? null)).toBe("2026-12-01");
      const pastClass = { startsOn: "2026-11-01", endsOn: "2026-12-01" };
      expect(coversDate(pastClass, "2026-11-24")).toBe(true);
      expect(coversDate(pastClass, "2026-12-01")).toBe(false);
    });

    it("ends tomorrow, when the group has no class to come", async () => {
      const { facilityId, groupId } = await fixture();
      const { personId } = await createMembership(db, facilityId, {
        groupId,
        startsOn: "2026-11-01",
      });
      await leaveGroupAs(db, { personId }, facilityId, groupId, now);
      const [membership] = await membershipsOf(facilityId, groupId, personId);
      expect(asDate(membership?.endsOn ?? null)).toBe("2026-12-01");
    });

    it("lets a coach or coordinator remove a member from the next class, and nobody else", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const otherCoachId = await createCoach(db, facilityId, "Piotr");
      const coordinator = await createPerson(db, "Maria");
      await addRole(db, facilityId, coordinator, "COORDINATOR");
      const { membershipId, personId } = await createMembership(db, facilityId, {
        groupId,
        startsOn: "2026-11-01",
      });

      await expect(
        removeMemberAs(db, { personId: otherCoachId }, facilityId, groupId, membershipId, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      expect(
        await removeMemberAs(db, { personId: coachId }, facilityId, groupId, membershipId, now),
      ).toEqual({ ok: true, outcome: "removed" });
      expect(await currentMembers(facilityId, groupId)).toBe(0);
      expect((await membershipsOf(facilityId, groupId, personId))[0]?.endsOn).not.toBeNull();
    });

    it("answers leaving again the same way, and keeps the first end date", async () => {
      const { facilityId, groupId } = await fixture();
      await createSession(db, facilityId, { groupId, startsAt: tuesday });
      const { personId } = await createMembership(db, facilityId, {
        groupId,
        startsOn: "2026-11-01",
      });
      const left = { ok: true, outcome: "left" };

      expect(await leaveGroupAs(db, { personId }, facilityId, groupId, now)).toEqual(left);
      // Later the same day a Thursday class is added: leaving again doesn't move the date.
      await createSession(db, facilityId, { groupId, startsAt: thursday });
      expect(await leaveGroupAs(db, { personId }, facilityId, groupId, now)).toEqual(left);
      // Nor once the membership has ended, after Tuesday's class.
      const afterTuesday = new Date("2026-12-01T18:30:00Z");
      expect(await leaveGroupAs(db, { personId }, facilityId, groupId, afterTuesday)).toEqual(left);
      const rows = await membershipsOf(facilityId, groupId, personId);
      expect(rows.map((row) => asDate(row.endsOn))).toEqual(["2026-12-01"]);
    });

    it("keeps the end date of a member who is already leaving when a coach removes them", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const { membershipId, personId } = await createMembership(db, facilityId, {
        groupId,
        startsOn: "2026-11-01",
      });
      // With no class to come, leaving ends the membership tomorrow.
      await leaveGroupAs(db, { personId }, facilityId, groupId, now);
      await createSession(db, facilityId, { groupId, startsAt: thursday });

      const remove = () =>
        removeMemberAs(db, { personId: coachId }, facilityId, groupId, membershipId, now);
      expect(await remove()).toEqual({ ok: true, outcome: "removed" });
      expect(await remove()).toEqual({ ok: true, outcome: "removed" });
      const rows = await membershipsOf(facilityId, groupId, personId);
      expect(rows.map((row) => asDate(row.endsOn))).toEqual(["2026-12-01"]);
    });

    it("shows the member and the group's coaches from when a leaving member is no longer in", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      await createSession(db, facilityId, { groupId, startsAt: thursday });
      const staying = await createMembership(db, facilityId, { groupId, startsOn: "2026-11-01" });
      const leaving = await createMembership(db, facilityId, { groupId, startsOn: "2026-11-01" });
      await leaveGroupAs(db, { personId: leaving.personId }, facilityId, groupId, now);

      const mine = await myRequestsScreen(db, { personId: leaving.personId }, facilityId, now);
      expect(mine.memberships.map((row) => row.endsOn)).toEqual(["2026-12-03"]);
      const theirs = await myRequestsScreen(db, { personId: staying.personId }, facilityId, now);
      expect(theirs.memberships.map((row) => row.endsOn)).toEqual([null]);

      const screen = await groupRequestsScreen(db, { personId: coachId }, facilityId, groupId, now);
      const endsOn = new Map(screen?.members.map((row) => [row.membershipId, row.endsOn]));
      expect(endsOn.get(leaving.membershipId)).toBe("2026-12-03");
      expect(endsOn.get(staying.membershipId)).toBeNull();
    });

    it("takes someone back from the next class after they left, keeping the old membership", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      await createSession(db, facilityId, { groupId, startsAt: tuesday });
      await createSession(db, facilityId, { groupId, startsAt: thursday });
      const { personId } = await createMembership(db, facilityId, {
        groupId,
        startsOn: "2026-11-01",
      });
      // Leaving on Monday ends the membership from Tuesday's class.
      await leaveGroupAs(db, { personId }, facilityId, groupId, now);
      // After Tuesday's class has started, asking again is a new request.
      const afterTuesday = new Date("2026-12-01T18:30:00Z");
      expect(await askToJoinAs(db, { personId }, facilityId, groupId, afterTuesday)).toEqual({
        ok: true,
        outcome: "asked",
      });
      const requestId = await requestOf(facilityId, groupId, personId);
      expect(
        await decideRequestAs(
          db,
          { personId: coachId },
          facilityId,
          groupId,
          requestId,
          accept,
          afterTuesday,
        ),
      ).toEqual({ ok: true, outcome: "accepted" });

      const rows = await membershipsOf(facilityId, groupId, personId);
      expect(rows.map((row) => [asDate(row.startsOn), asDate(row.endsOn)])).toEqual([
        ["2026-11-01", "2026-12-01"],
        ["2026-12-03", null],
      ]);
    });
  });

  describe("adding someone by e-mail", () => {
    it("adds a person with an account from the next class, without a request", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const email = `${randomUUID()}@example.test`;
      const account = await db.person.create({
        data: { givenName: "Ola", familyName: "Nowak", email },
        select: { id: true },
      });

      expect(
        await addMemberAs(
          db,
          { personId: coachId },
          facilityId,
          groupId,
          email.toUpperCase(),
          false,
          now,
        ),
      ).toEqual({ ok: true, outcome: "added" });
      const [membership] = await membershipsOf(facilityId, groupId, account.id);
      expect(asDate(membership?.startsOn ?? null)).toBe("2026-12-01");
    });

    it("explains an invalid address", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      expect(
        await addMemberAs(db, { personId: coachId }, facilityId, groupId, "nie e-mail", false, now),
      ).toEqual({ ok: false, problems: ["emailInvalid"] });
    });

    it("invites an address with no account to the facility as a Member, the same reply for each, and adds no one", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const first = `${randomUUID()}@example.test`;
      const second = `${randomUUID()}@example.test`;

      expect(
        await addMemberAs(
          db,
          { personId: coachId },
          facilityId,
          groupId,
          first.toUpperCase(),
          false,
          now,
        ),
      ).toEqual({
        ok: true,
        outcome: "invited",
        invitation: { email: first, facilityName: "Test facility" },
      });
      expect(
        await addMemberAs(db, { personId: coachId }, facilityId, groupId, second, false, now),
      ).toEqual({
        ok: true,
        outcome: "invited",
        invitation: { email: second, facilityName: "Test facility" },
      });
      // Asking again for the same address sends a fresh invitation, not a second one.
      await addMemberAs(db, { personId: coachId }, facilityId, groupId, first, false, now);

      const invitations = await withFacility(db, facilityId, (tx) =>
        tx.teamInvitation.findMany({
          orderBy: { createdAt: "asc" },
          select: { email: true, roles: true, invitedById: true },
        }),
      );
      expect(invitations).toEqual([
        { email: first, roles: ["MEMBER"], invitedById: coachId },
        { email: second, roles: ["MEMBER"], invitedById: coachId },
      ]);
      // Nothing is granted before sign-up: no person, no membership.
      expect(await db.person.findFirst({ where: { email: first } })).toBeNull();
      expect(
        await withFacility(db, facilityId, (tx) =>
          tx.groupMembership.count({ where: { groupId } }),
        ),
      ).toBe(0);
    });

    it("does not invite to a group that has ended or takes drop-ins only", async () => {
      const ended = await fixture({ ended: true });
      expect(
        await addMemberAs(
          db,
          { personId: ended.coachId },
          ended.facilityId,
          ended.groupId,
          `${randomUUID()}@example.test`,
          false,
          now,
        ),
      ).toEqual({ ok: false, problems: ["ended"] });
      const dropIns = await fixture({ enrollmentMode: "DROP_INS" });
      expect(
        await addMemberAs(
          db,
          { personId: dropIns.coachId },
          dropIns.facilityId,
          dropIns.groupId,
          `${randomUUID()}@example.test`,
          false,
          now,
        ),
      ).toEqual({ ok: false, problems: ["dropInsOnly"] });
      expect(await withFacility(db, dropIns.facilityId, (tx) => tx.teamInvitation.count())).toBe(0);
    });

    it("refuses a coach of another group before looking the address up", async () => {
      const { facilityId, groupId } = await fixture();
      const otherCoachId = await createCoach(db, facilityId, "Piotr");
      // An unknown address would be "no account" for someone allowed to add.
      await expect(
        addMemberAs(
          db,
          { personId: otherCoachId },
          facilityId,
          groupId,
          `${randomUUID()}@example.test`,
          false,
          now,
        ),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    });
  });

  describe("a group that ends", () => {
    it("cancels its waiting requests, and the requesters see that the group ended", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const waiting = await asker();
      const other = await asker();
      const declined = await asker();
      await askToJoinAs(db, waiting, facilityId, groupId, now);
      await askToJoinAs(db, other, facilityId, groupId, now);
      await askToJoinAs(db, declined, facilityId, groupId, now);
      await decideRequestAs(
        db,
        { personId: coachId },
        facilityId,
        groupId,
        await requestOf(facilityId, groupId, declined.personId),
        { kind: "decline", reason: "Brak miejsc" },
        now,
      );

      await withFacility(db, facilityId, (tx) => endGroup(tx, groupId, now));

      for (const person of [waiting, other]) {
        const { requests } = await myRequestsScreen(db, person, facilityId, now);
        expect(requests).toMatchObject([{ status: "CANCELLED", declineReason: null }]);
        expect(requests[0]?.decidedAt).toEqual(now);
      }
      const { requests } = await myRequestsScreen(db, declined, facilityId, now);
      expect(requests).toMatchObject([{ status: "DECLINED", declineReason: "Brak miejsc" }]);
      expect(await currentMembers(facilityId, groupId)).toBe(0);
    });

    it("keeps the group running when cancelling its requests fails", async () => {
      const { facilityId, groupId } = await fixture();
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const failing: GroupScheduleListener = {
        name: "failing",
        groupChanged() {
          return Promise.reject(new Error("The cancellation failed."));
        },
      };

      await expect(
        withFacility(db, facilityId, (tx) =>
          endGroup(tx, groupId, now, [...groupScheduleListeners, failing]),
        ),
      ).rejects.toThrow("The cancellation failed.");

      const group = await withFacility(db, facilityId, (tx) =>
        tx.group.findUniqueOrThrow({ where: { id: groupId }, select: { endedAt: true } }),
      );
      expect(group.endedAt).toBeNull();
      const { requests } = await myRequestsScreen(db, person, facilityId, now);
      expect(requests).toMatchObject([{ status: "WAITING" }]);
    });
  });

  describe("refusals", () => {
    it("says not found for an unknown or malformed group or request, and changes nothing", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const unknown = randomUUID();
      const person = await asker();

      await expect(askToJoinAs(db, person, facilityId, unknown, now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      await expect(askToJoinAs(db, person, facilityId, "not-a-group", now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      await expect(
        withdrawRequestAs(db, person, facilityId, "not-a-request", now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(
        decideRequestAs(db, { personId: coachId }, facilityId, unknown, unknown, accept, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(
        removeMemberAs(db, { personId: coachId }, facilityId, groupId, "not-a-membership", now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
      await expect(leaveGroupAs(db, person, facilityId, groupId, now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      expect(
        await groupRequestsScreen(db, { personId: coachId }, facilityId, "not-a-group", now),
      ).toBeNull();
      expect(
        await groupRequestsScreen(db, { personId: coachId }, facilityId, unknown, now),
      ).toBeNull();
    });

    it("refuses a decision on a request that is no longer waiting, and an over-long reason", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const requestId = await requestOf(facilityId, groupId, person.personId);
      const decide = (decision: RequestDecision) =>
        decideRequestAs(db, { personId: coachId }, facilityId, groupId, requestId, decision, now);

      expect(await decide({ kind: "decline", reason: "x".repeat(301) })).toEqual({
        ok: false,
        problems: ["reasonTooLong"],
      });
      expect(await decide({ kind: "decline", reason: "Brak miejsc" })).toEqual({
        ok: true,
        outcome: "declined",
      });
      expect(await decide(accept)).toEqual({ ok: false, problems: ["notWaiting"] });
    });

    it("refuses adding someone to an ended or drop-ins-only group, and a non-member's leaving", async () => {
      const ended = await fixture({ ended: true });
      const drops = await fixture({ enrollmentMode: "DROP_INS" });
      const email = `${randomUUID()}@example.test`;
      await db.person.create({ data: { givenName: "Ola", familyName: "Nowak", email } });

      expect(
        await addMemberAs(
          db,
          { personId: ended.coachId },
          ended.facilityId,
          ended.groupId,
          email,
          false,
          now,
        ),
      ).toEqual({ ok: false, problems: ["ended"] });
      expect(
        await addMemberAs(
          db,
          { personId: drops.coachId },
          drops.facilityId,
          drops.groupId,
          email,
          false,
          now,
        ),
      ).toEqual({ ok: false, problems: ["dropInsOnly"] });
      await expect(
        leaveGroupAs(db, await asker(), drops.facilityId, drops.groupId, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    });

    it("shows a person their standing in each group on the join page", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const waiting = await asker();
      await askToJoinAs(db, waiting, facilityId, groupId, now);
      const member = await asker();
      const memberEmail = await db.person.findUniqueOrThrow({
        where: { id: member.personId },
        select: { email: true },
      });
      await addMemberAs(
        db,
        { personId: coachId },
        facilityId,
        groupId,
        memberEmail.email,
        false,
        now,
      );

      expect((await joinPage(db, waiting, facilityId, now))[0]?.yourStatus).toBe("waiting");
      expect((await joinPage(db, member, facilityId, now))[0]?.yourStatus).toBe("member");
      expect((await joinPage(db, await asker(), facilityId, now))[0]?.yourStatus).toBe("none");
    });
  });

  describe("the inbox", () => {
    it("shows a coach the waiting requests of their running group, with the places free", async () => {
      const { facilityId, groupId, coachId } = await fixture({ capacity: 5, members: 2 });
      await askToJoinAs(db, await asker(), facilityId, groupId, now);
      await askToJoinAs(db, await asker(), facilityId, groupId, now);

      const screen = await inboxScreen(db, { personId: coachId }, facilityId, now);
      expect(screen).toHaveLength(1);
      expect(screen[0]).toMatchObject({ id: groupId, capacity: 5, freePlaces: 3 });
      expect(screen[0]?.waiting.map((request) => request.givenName)).toEqual(["Ola", "Ola"]);
    });

    it("shows a coach only their own groups, and a coordinator every running group", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const otherCoachId = await createCoach(db, facilityId, "Piotr");
      const { groupId: otherGroupId } = await buildGroup(db, facilityId, {
        coachIds: [otherCoachId],
      });
      const coordinator = await createPerson(db, "Maria");
      await addRole(db, facilityId, coordinator, "COORDINATOR");
      await askToJoinAs(db, await asker(), facilityId, groupId, now);
      await askToJoinAs(db, await asker(), facilityId, otherGroupId, now);

      const forCoach = await inboxScreen(db, { personId: coachId }, facilityId, now);
      expect(forCoach.map((group) => group.id)).toEqual([groupId]);
      const forCoordinator = await inboxScreen(db, { personId: coordinator }, facilityId, now);
      expect(forCoordinator.map((group) => group.id).sort()).toEqual(
        [groupId, otherGroupId].sort(),
      );
    });

    it("drops a request once it is decided, and shows nothing for an ended group", async () => {
      const { facilityId, groupId, coachId } = await fixture();
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);
      const requestId = await requestOf(facilityId, groupId, person.personId);
      await decideRequestAs(
        db,
        { personId: coachId },
        facilityId,
        groupId,
        requestId,
        { kind: "decline", reason: "Brak miejsc" },
        now,
      );
      expect(await inboxScreen(db, { personId: coachId }, facilityId, now)).toEqual([]);

      const ended = await fixture({ ended: true });
      expect(await inboxScreen(db, { personId: ended.coachId }, ended.facilityId, now)).toEqual([]);
    });

    it("says not found to a member, to someone with no role, and to someone signed out", async () => {
      const { facilityId } = await fixture();
      const member = await createPerson(db, "Basia");
      await addRole(db, facilityId, member, "MEMBER");
      await expect(inboxScreen(db, { personId: member }, facilityId, now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      await expect(inboxScreen(db, await asker(), facilityId, now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
      await expect(inboxScreen(db, null, facilityId, now)).rejects.toBeInstanceOf(
        FacilityAccessDeniedError,
      );
    });
  });

  describe("isolation and the join page", () => {
    it("shows only the facility's running groups, with only the group fields", async () => {
      const mine = await fixture();
      await fixture({ ended: true });
      const other = await fixture();
      const person = await asker();

      const groups = await joinPage(db, person, mine.facilityId, now);
      expect(groups.map((group) => group.id)).toEqual([mine.groupId]);
      expect(groups.map((group) => group.id)).not.toContain(other.groupId);
      expect(Object.keys(groups[0] ?? {}).sort()).toEqual(
        [
          "acceptsMembers",
          "description",
          "id",
          "level",
          "name",
          "weeklyTimes",
          "yourStatus",
        ].sort(),
      );
      expect(Object.keys(groups[0]?.level ?? {})).toEqual(["name"]);
      expect(JSON.stringify(groups)).not.toContain("Anna");
    });

    it("answers a missing facility and an invalid id the same way", async () => {
      const person = await asker();
      const missing = await joinPage(db, person, randomUUID(), now).catch(
        (error: unknown) => error,
      );
      const invalid = await joinPage(db, person, "not-a-facility", now).catch(
        (error: unknown) => error,
      );

      expect(missing).toBeInstanceOf(FacilityAccessDeniedError);
      expect(invalid).toBeInstanceOf(FacilityAccessDeniedError);
      expect((missing as FacilityAccessDeniedError).reason).toBe("invalid-facility");
      expect((invalid as FacilityAccessDeniedError).reason).toBe("invalid-facility");
    });

    it("keeps one facility's requests and memberships out of another facility's scope", async () => {
      const { facilityId, groupId } = await fixture();
      const other = await createFacility(db, "Other facility");
      const person = await asker();
      await askToJoinAs(db, person, facilityId, groupId, now);

      const seen = await withFacility(db, other, (tx) =>
        tx.joinRequest.count({ where: { personId: person.personId } }),
      );
      expect(seen).toBe(0);
      const seenThere = await myRequestsScreen(db, person, other, now);
      expect(seenThere.requests).toEqual([]);
    });

    it("refuses an action on a group that isn't in the facility, as not found", async () => {
      const { facilityId } = await fixture();
      const { groupId: elsewhere } = await fixture();
      await expect(
        askToJoinAs(db, await asker(), facilityId, elsewhere, now),
      ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    });
  });
});
