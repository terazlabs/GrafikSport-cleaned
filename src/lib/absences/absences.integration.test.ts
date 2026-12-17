import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createGroup, createMembership } from "@/__test-utils__/group-data";
import { createSession } from "@/__test-utils__/session-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";

import {
  giveAbsenceNoticeAs,
  sessionAbsenceScreen,
  withdrawAbsenceNoticeAs,
} from "./absence-commands";
import { onPlaceFreed } from "./place-freed";

// The hook is replaced so a test can make the freed-place event fail.
vi.mock("./place-freed", () => ({ onPlaceFreed: vi.fn(() => Promise.resolve()) }));

const now = new Date("2026-12-01T10:00:00.000Z"); // Tuesday 11:00 in Warsaw
const inThreeDays = new Date("2026-12-04T17:00:00.000Z"); // Friday 18:00 in Warsaw
const inTwoHours = new Date("2026-12-01T12:00:00.000Z");
const startedAnHourAgo = new Date("2026-12-01T09:00:00.000Z");
const afterStart = new Date("2026-12-01T12:30:00.000Z"); // the session two hours away has begun

describe("absence notices", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await db.$disconnect();
    await owner.end();
  });

  beforeEach(() => {
    vi.mocked(onPlaceFreed).mockClear();
    vi.mocked(onPlaceFreed).mockImplementation(() => Promise.resolve());
  });

  /**
   * A facility with a coordinator, a coach of one group, and two members of it
   * (Maja and Ola), with two sessions in three days and in two hours.
   */
  async function fixture(options: { capacity?: number } = {}) {
    const facilityId = await createFacility(db, `Klub ${randomUUID().slice(0, 8)}`);
    const coordinator = await createPerson(db, "Kora");
    await addRole(db, facilityId, coordinator, "COORDINATOR");
    const coachId = await createCoach(db, facilityId, "Cezary");
    const { groupId } = await createGroup(db, facilityId, {
      coachIds: [coachId],
      capacity: options.capacity ?? 10,
    });
    const maja = await createMember(facilityId, groupId, "Maja");
    const ola = await createMember(facilityId, groupId, "Ola");
    const sessionInThreeDays = await createSession(db, facilityId, {
      groupId,
      startsAt: inThreeDays,
    });
    const sessionInTwoHours = await createSession(db, facilityId, {
      groupId,
      startsAt: inTwoHours,
    });
    return {
      facilityId,
      coordinator,
      coachId,
      groupId,
      maja,
      ola,
      sessionInThreeDays,
      sessionInTwoHours,
    };
  }

  /** A member of the group, on its list from before the test's sessions. */
  async function createMember(
    facilityId: string,
    groupId: string,
    givenName: string,
  ): Promise<string> {
    const personId = await createPerson(db, givenName);
    await addRole(db, facilityId, personId, "MEMBER");
    await createMembership(db, facilityId, { groupId, personId, startsOn: "2026-11-30" });
    return personId;
  }

  /** Active notices on a session, straight from the table (the owner sees all of them). */
  async function activeNotices(sessionId: string): Promise<number> {
    const { rows } = await owner.query<{ count: number }>(
      "select count(*)::int as count from absence_notice where session_id = $1 and status = 'ACTIVE'",
      [sessionId],
    );
    return rows[0]?.count ?? 0;
  }

  it("lets a member give an in-time notice, and the session shows one more free place", async () => {
    const f = await fixture();
    const signedIn = { personId: f.maja };
    const before = await sessionAbsenceScreen(
      db,
      signedIn,
      f.facilityId,
      f.sessionInThreeDays,
      now,
    );
    expect(before).toMatchObject({ enrolments: 2, freedPlaces: 0, freePlaces: 8 });

    expect(
      await giveAbsenceNoticeAs(db, signedIn, f.facilityId, f.sessionInThreeDays, f.maja, now),
    ).toEqual({ ok: true, outcome: "given", inTime: true });

    const after = await sessionAbsenceScreen(db, signedIn, f.facilityId, f.sessionInThreeDays, now);
    expect(after).toMatchObject({ freedPlaces: 1, freePlaces: 9 });
    expect(after?.notices).toEqual([
      {
        id: expect.any(String) as string,
        personId: f.maja,
        givenName: "Maja",
        familyName: "Person",
        inTime: true,
        own: true,
        withdrawable: true,
      },
    ]);
  });

  it("accepts a late notice, marks it late, and frees no place", async () => {
    const f = await fixture();
    const signedIn = { personId: f.maja };
    expect(
      await giveAbsenceNoticeAs(db, signedIn, f.facilityId, f.sessionInTwoHours, f.maja, now),
    ).toEqual({ ok: true, outcome: "given", inTime: false });

    const view = await sessionAbsenceScreen(db, signedIn, f.facilityId, f.sessionInTwoHours, now);
    expect(view).toMatchObject({ freedPlaces: 0, freePlaces: 8 });
    expect(view?.notices).toMatchObject([{ personId: f.maja, inTime: false }]);
    expect(vi.mocked(onPlaceFreed)).not.toHaveBeenCalled();
  });

  it("refuses a coordinator of another facility, and a coach of another group, and writes nothing", async () => {
    const f = await fixture();
    const otherFacility = await fixture();

    await expect(
      giveAbsenceNoticeAs(
        db,
        { personId: otherFacility.coordinator },
        f.facilityId,
        f.sessionInThreeDays,
        f.maja,
        now,
      ),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);

    // A coach of another group at the same facility: this session's group is not theirs.
    const otherGroup = await createGroup(db, f.facilityId, {});
    await expect(
      giveAbsenceNoticeAs(
        db,
        { personId: otherGroup.coachIds[0] ?? "" },
        f.facilityId,
        f.sessionInThreeDays,
        f.maja,
        now,
      ),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);

    expect(await activeNotices(f.sessionInThreeDays)).toBe(0);
  });

  it("refuses a coach a notice for a member of a different group", async () => {
    const f = await fixture();
    // A member of another group at the same facility.
    const otherGroup = await createGroup(db, f.facilityId, { coachIds: [f.coachId] });
    const tomek = await createMember(f.facilityId, otherGroup.groupId, "Tomek");

    expect(
      await giveAbsenceNoticeAs(
        db,
        { personId: f.coachId },
        f.facilityId,
        f.sessionInThreeDays,
        tomek,
        now,
      ),
    ).toEqual({ ok: false, problem: "notOnList" });
    expect(await activeNotices(f.sessionInThreeDays)).toBe(0);
  });

  it("refuses a member a notice for another member, whoever they are", async () => {
    const f = await fixture();
    await expect(
      giveAbsenceNoticeAs(db, { personId: f.maja }, f.facilityId, f.sessionInThreeDays, f.ola, now),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    expect(await activeNotices(f.sessionInThreeDays)).toBe(0);
  });

  it("lets a coach and a coordinator give notices for the group's members, in time or late", async () => {
    const f = await fixture();
    const coach = { personId: f.coachId };
    expect(
      await giveAbsenceNoticeAs(db, coach, f.facilityId, f.sessionInThreeDays, f.ola, now),
    ).toEqual({ ok: true, outcome: "given", inTime: true });
    // Recorded after the start, by a coordinator: any time, as decided.
    expect(
      await giveAbsenceNoticeAs(
        db,
        { personId: f.coordinator },
        f.facilityId,
        f.sessionInTwoHours,
        f.maja,
        afterStart,
      ),
    ).toEqual({ ok: true, outcome: "given", inTime: false });
    expect(await activeNotices(f.sessionInThreeDays)).toBe(1);
    expect(await activeNotices(f.sessionInTwoHours)).toBe(1);
  });

  it("refuses a member's notice once the session has started, but not a coach's", async () => {
    const f = await fixture();
    const startedSession = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: startedAnHourAgo,
    });
    expect(
      await giveAbsenceNoticeAs(
        db,
        { personId: f.maja },
        f.facilityId,
        startedSession,
        f.maja,
        now,
      ),
    ).toEqual({ ok: false, problem: "sessionStarted" });
    expect(
      await giveAbsenceNoticeAs(
        db,
        { personId: f.coachId },
        f.facilityId,
        startedSession,
        f.maja,
        now,
      ),
    ).toEqual({ ok: true, outcome: "given", inTime: false });
  });

  it("refuses a notice for a cancelled session", async () => {
    const f = await fixture();
    const cancelled = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date("2026-12-06T17:00:00.000Z"),
      cancelled: true,
    });
    expect(
      await giveAbsenceNoticeAs(db, { personId: f.maja }, f.facilityId, cancelled, f.maja, now),
    ).toEqual({ ok: false, problem: "sessionCancelled" });
    expect(vi.mocked(onPlaceFreed)).not.toHaveBeenCalled();
  });

  it("keeps one active notice per person and session: a repeat changes nothing, and concurrent notices take turns", async () => {
    const f = await fixture();
    const signedIn = { personId: f.maja };
    expect(
      await giveAbsenceNoticeAs(db, signedIn, f.facilityId, f.sessionInThreeDays, f.maja, now),
    ).toEqual({ ok: true, outcome: "given", inTime: true });
    expect(
      await giveAbsenceNoticeAs(db, signedIn, f.facilityId, f.sessionInThreeDays, f.maja, now),
    ).toEqual({ ok: true, outcome: "alreadyNoticed" });
    expect(vi.mocked(onPlaceFreed)).toHaveBeenCalledTimes(1);

    // Two notices from the same person at once: one is recorded, the other changes nothing.
    const second = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date("2026-12-05T17:00:00.000Z"),
    });
    const outcomes = await Promise.all([
      giveAbsenceNoticeAs(db, signedIn, f.facilityId, second, f.maja, now),
      giveAbsenceNoticeAs(db, signedIn, f.facilityId, second, f.maja, now),
    ]);
    expect(
      outcomes.map((outcome) => (outcome.ok ? outcome.outcome : outcome.problem)).sort(),
    ).toEqual(["alreadyNoticed", "given"]);
    expect(await activeNotices(second)).toBe(1);
  });

  it("enforces one active notice per person and session in the database itself", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(
      db,
      { personId: f.maja },
      f.facilityId,
      f.sessionInThreeDays,
      f.maja,
      now,
    );
    await expect(
      owner.query(
        `insert into absence_notice (id, facility_id, session_id, person_id, given_by_id, given_at, in_time, status, updated_at)
         select gen_random_uuid(), facility_id, session_id, person_id, given_by_id, given_at, in_time, 'ACTIVE', updated_at
           from absence_notice where session_id = $1 and status = 'ACTIVE'`,
        [f.sessionInThreeDays],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("keeps the other sessions of the group unchanged when a notice is given for one", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(
      db,
      { personId: f.maja },
      f.facilityId,
      f.sessionInThreeDays,
      f.maja,
      now,
    );

    const other = await sessionAbsenceScreen(
      db,
      { personId: f.maja },
      f.facilityId,
      f.sessionInTwoHours,
      now,
    );
    expect(other).toMatchObject({ freedPlaces: 0, freePlaces: 8, notices: [] });
    expect(await activeNotices(f.sessionInTwoHours)).toBe(0);
  });

  it("refuses to withdraw an in-time notice once its freed place has been taken", async () => {
    // Capacity 2, Maja and Ola on the list: Maja's in-time notice frees a place.
    const f = await fixture({ capacity: 2 });
    const signedIn = { personId: f.maja };
    await giveAbsenceNoticeAs(db, signedIn, f.facilityId, f.sessionInThreeDays, f.maja, now);
    const notice = (
      await sessionAbsenceScreen(db, signedIn, f.facilityId, f.sessionInThreeDays, now)
    )?.notices[0];
    expect(notice?.withdrawable).toBe(true);

    await createMembership(db, f.facilityId, { groupId: f.groupId, startsOn: "2026-11-30" });

    expect(
      await withdrawAbsenceNoticeAs(db, signedIn, f.facilityId, notice?.id ?? "", now),
    ).toEqual({ ok: false, problem: "placeTaken" });
    expect(await activeNotices(f.sessionInThreeDays)).toBe(1);
  });

  it("withdraws an in-time notice while its place is still free, so the place is no longer freed", async () => {
    const f = await fixture();
    const signedIn = { personId: f.maja };
    await giveAbsenceNoticeAs(db, signedIn, f.facilityId, f.sessionInThreeDays, f.maja, now);
    const notice = (
      await sessionAbsenceScreen(db, signedIn, f.facilityId, f.sessionInThreeDays, now)
    )?.notices[0];

    expect(
      await withdrawAbsenceNoticeAs(db, signedIn, f.facilityId, notice?.id ?? "", now),
    ).toEqual({
      ok: true,
      outcome: "withdrawn",
    });
    const view = await sessionAbsenceScreen(db, signedIn, f.facilityId, f.sessionInThreeDays, now);
    expect(view).toMatchObject({ freedPlaces: 0, freePlaces: 8, notices: [] });

    // Withdrawn, the notice no longer blocks a new one.
    expect(
      await giveAbsenceNoticeAs(db, signedIn, f.facilityId, f.sessionInThreeDays, f.maja, now),
    ).toEqual({ ok: true, outcome: "given", inTime: true });
    expect(
      await withdrawAbsenceNoticeAs(db, signedIn, f.facilityId, notice?.id ?? "", now),
    ).toEqual({
      ok: false,
      problem: "alreadyWithdrawn",
    });
  });

  it("lets a member withdraw only before the session starts; a coach can withdraw later", async () => {
    const f = await fixture();
    const startsSoon = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date("2026-12-01T10:30:00.000Z"),
    });
    await giveAbsenceNoticeAs(db, { personId: f.maja }, f.facilityId, startsSoon, f.maja, now);
    const notice = (
      await sessionAbsenceScreen(db, { personId: f.maja }, f.facilityId, startsSoon, now)
    )?.notices[0];
    const later = new Date("2026-12-01T10:45:00.000Z");

    expect(
      await withdrawAbsenceNoticeAs(
        db,
        { personId: f.maja },
        f.facilityId,
        notice?.id ?? "",
        later,
      ),
    ).toEqual({ ok: false, problem: "sessionStarted" });
    expect(
      await withdrawAbsenceNoticeAs(
        db,
        { personId: f.coachId },
        f.facilityId,
        notice?.id ?? "",
        later,
      ),
    ).toEqual({ ok: true, outcome: "withdrawn" });
  });

  it("shows a member only their own notice, and a coach every notice and the people still to notice", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(
      db,
      { personId: f.maja },
      f.facilityId,
      f.sessionInThreeDays,
      f.maja,
      now,
    );

    const asMember = await sessionAbsenceScreen(
      db,
      { personId: f.ola },
      f.facilityId,
      f.sessionInThreeDays,
      now,
    );
    expect(asMember).toMatchObject({
      manages: false,
      notices: [],
      giveChoices: [],
      canGiveForSelf: true,
    });

    const asMaja = await sessionAbsenceScreen(
      db,
      { personId: f.maja },
      f.facilityId,
      f.sessionInThreeDays,
      now,
    );
    expect(asMaja?.notices).toMatchObject([{ personId: f.maja, own: true, withdrawable: true }]);
    expect(asMaja?.canGiveForSelf).toBe(false);

    const asCoach = await sessionAbsenceScreen(
      db,
      { personId: f.coachId },
      f.facilityId,
      f.sessionInThreeDays,
      now,
    );
    expect(asCoach).toMatchObject({ manages: true, freedPlaces: 1 });
    expect(asCoach?.notices).toMatchObject([{ personId: f.maja, own: false, withdrawable: true }]);
    expect(asCoach?.giveChoices.map((person) => person.personId)).toEqual([f.ola]);
  });

  it("does not show another facility's session to anyone there", async () => {
    const f = await fixture();
    const other = await fixture();
    expect(
      await sessionAbsenceScreen(
        db,
        { personId: other.coordinator },
        other.facilityId,
        f.sessionInThreeDays,
        now,
      ),
    ).toBeNull();
  });

  it("writes the notice and its freed-place event in one transaction", async () => {
    const f = await fixture();
    vi.mocked(onPlaceFreed).mockImplementation(() =>
      Promise.reject(new Error("freed place failed")),
    );

    await expect(
      giveAbsenceNoticeAs(
        db,
        { personId: f.maja },
        f.facilityId,
        f.sessionInThreeDays,
        f.maja,
        now,
      ),
    ).rejects.toThrow("freed place failed");
    expect(await activeNotices(f.sessionInThreeDays)).toBe(0);
  });

  it("calls the freed-place hook once for an in-time notice, with the session", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(
      db,
      { personId: f.maja },
      f.facilityId,
      f.sessionInThreeDays,
      f.maja,
      now,
    );
    expect(vi.mocked(onPlaceFreed)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(onPlaceFreed).mock.calls[0]?.[1]).toEqual({ id: f.sessionInThreeDays });
  });

  it("answers unknown and malformed ids as a missing page, or as a person not on the list", async () => {
    const f = await fixture();
    const signedIn = { personId: f.maja };
    const unknown = randomUUID();

    await expect(
      giveAbsenceNoticeAs(db, signedIn, f.facilityId, unknown, f.maja, now),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    await expect(
      giveAbsenceNoticeAs(db, signedIn, f.facilityId, "not-an-id", f.maja, now),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    await expect(
      withdrawAbsenceNoticeAs(db, signedIn, f.facilityId, unknown, now),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    expect(
      await giveAbsenceNoticeAs(db, signedIn, f.facilityId, f.sessionInThreeDays, "not-an-id", now),
    ).toEqual({ ok: false, problem: "notOnList" });
    expect(await sessionAbsenceScreen(db, signedIn, f.facilityId, "not-an-id", now)).toBeNull();
    expect(await activeNotices(f.sessionInThreeDays)).toBe(0);
  });

  it("refuses a withdrawal by someone who neither gave the notice nor manages the class", async () => {
    const f = await fixture();
    await giveAbsenceNoticeAs(
      db,
      { personId: f.coachId },
      f.facilityId,
      f.sessionInThreeDays,
      f.ola,
      now,
    );
    const notice = (
      await sessionAbsenceScreen(
        db,
        { personId: f.coachId },
        f.facilityId,
        f.sessionInThreeDays,
        now,
      )
    )?.notices[0];

    // A notice a coach gave for Ola: Maja, a member, can't take it back.
    await expect(
      withdrawAbsenceNoticeAs(db, { personId: f.maja }, f.facilityId, notice?.id ?? "", now),
    ).rejects.toBeInstanceOf(FacilityAccessDeniedError);
    expect(await activeNotices(f.sessionInThreeDays)).toBe(1);
  });

  it("gives a coach no one to notice in a cancelled class, and refuses the notices there", async () => {
    const f = await fixture();
    const cancelled = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date("2026-12-06T17:00:00.000Z"),
      cancelled: true,
    });
    const view = await sessionAbsenceScreen(
      db,
      { personId: f.coachId },
      f.facilityId,
      cancelled,
      now,
    );
    expect(view).toMatchObject({ manages: true, giveChoices: [], canGiveForSelf: false });
    expect(
      await giveAbsenceNoticeAs(db, { personId: f.coachId }, f.facilityId, cancelled, f.maja, now),
    ).toEqual({ ok: false, problem: "sessionCancelled" });
  });
});
