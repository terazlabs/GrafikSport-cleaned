import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import {
  createCoach,
  createGroup as buildGroup,
  createMembership,
} from "@/__test-utils__/group-data";
import { RecordingEmailSender } from "@/__test-utils__/recording-email-sender";
import { createSession } from "@/__test-utils__/session-data";
import { createSpace } from "@/__test-utils__/space-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import type { NotificationKind } from "@/generated/prisma/enums";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { DevelopmentInbox, readDevelopmentInbox } from "@/lib/email/development-inbox";
import type { EmailSender } from "@/lib/email/email-sender";
import { emailSenderFromEnvironment } from "@/lib/email/email-sender-from-environment";
import { updateGroupAs, endGroupAs } from "@/lib/groups/group-commands";
import { sendQueuedNotifications } from "@/lib/notifications/notification-job";
import type { FacilityActor } from "@/lib/team/permissions";
import { addMemberAs, askToJoinAs, decideRequestAs } from "@/lib/requests/request-commands";
import { decideRequest } from "@/lib/requests/requests";
import { cancelSessionAs, moveSessionAs } from "@/lib/sessions/session-commands";

// "Now" is Monday 30 November 2026; Tuesday's class is 1 December at 18:00
// Warsaw time (17:00 UTC).
const now = new Date("2026-11-30T12:00:00Z");
const tuesday = "2026-12-01T17:00:00Z";
const appUrl = "http://localhost:3000";
const accept = { kind: "accept", beyondCapacity: false } as const;

describe("e-mail notifications through a queue", () => {
  const db = createDatabaseClient(testAppDatabaseUrl());
  const owner = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await owner.connect();
  });

  afterAll(async () => {
    await owner.end();
    await db.$disconnect();
  });

  /** A facility with a coach, a coordinator and a group (with `members` members). */
  async function fixture(members = 0) {
    const facilityId = await createFacility(db, "Klub Tenisowy Sopot");
    const coachId = await createCoach(db, facilityId, "Anna");
    const coordinatorId = await createPerson(db, "Olga");
    await addRole(db, facilityId, coordinatorId, "STAFF");
    await addRole(db, facilityId, coordinatorId, "COORDINATOR");
    const group = await buildGroup(db, facilityId, {
      name: "Tenis juniorzy",
      coachIds: [coachId],
      capacity: 12,
    });
    const memberIds: string[] = [];
    for (let index = 0; index < members; index += 1) {
      const { personId } = await createMembership(db, facilityId, { groupId: group.groupId });
      memberIds.push(personId);
    }
    return {
      facilityId,
      coachId,
      coordinatorId,
      groupId: group.groupId,
      levelId: group.levelId,
      memberIds,
    };
  }

  async function emailOf(personId: string): Promise<string> {
    const { rows } = await owner.query<{ email: string }>(
      "select email from person where id = $1",
      [personId],
    );
    const email = rows[0]?.email;
    if (email === undefined) throw new Error("The test person has no e-mail.");
    return email;
  }

  /** Someone who asks to join the group and waits for an answer. */
  async function askToJoin(
    facilityId: string,
    groupId: string,
  ): Promise<{ personId: string; requestId: string }> {
    const personId = await createPerson(db);
    await askToJoinAs(db, { personId }, facilityId, groupId, now);
    const { rows } = await owner.query<{ id: string }>(
      "select id from join_request where person_id = $1 and group_id = $2 and status = 'WAITING'",
      [personId, groupId],
    );
    const requestId = rows[0]?.id;
    if (requestId === undefined) throw new Error("The request was not made.");
    return { personId, requestId };
  }

  async function requestStatus(requestId: string): Promise<string | undefined> {
    const { rows } = await owner.query<{ status: string }>(
      "select status from join_request where id = $1",
      [requestId],
    );
    return rows[0]?.status;
  }

  async function membershipCount(groupId: string): Promise<number> {
    const { rows } = await owner.query<{ count: number }>(
      "select count(*)::int as count from group_membership where group_id = $1",
      [groupId],
    );
    return rows[0]?.count ?? 0;
  }

  /** What the facility's queue holds, oldest first (the app's role, under the facility's scope). */
  async function queuedFor(facilityId: string) {
    return withFacility(db, facilityId, (tx) =>
      tx.notificationQueue.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          personId: true,
          kind: true,
          params: true,
          status: true,
          attempts: true,
          lastError: true,
          sentAt: true,
        },
      }),
    );
  }

  /** The people queued for one kind, sorted. */
  async function recipientsOf(facilityId: string, kind: NotificationKind): Promise<string[]> {
    return (await queuedFor(facilityId))
      .filter((row) => row.kind === kind)
      .map((row) => row.personId)
      .sort();
  }

  it("writes a notice in the same transaction as the change, so a failure after both undoes both", async () => {
    const f = await fixture();
    const asker = await askToJoin(f.facilityId, f.groupId);
    const actor: FacilityActor = { personId: f.coachId, roles: ["COACH"] };

    await expect(
      withFacility(db, f.facilityId, async (tx) => {
        await decideRequest(tx, {
          actor,
          groupId: f.groupId,
          requestId: asker.requestId,
          decision: accept,
          now,
        });
        throw new Error("Something failed after the request was accepted.");
      }),
    ).rejects.toThrow("Something failed");

    expect(await requestStatus(asker.requestId)).toBe("WAITING");
    expect(await membershipCount(f.groupId)).toBe(0);
    expect(await queuedFor(f.facilityId)).toEqual([]);
  });

  it("queues the acceptance with the change, and the decline with its reason", async () => {
    const f = await fixture();
    const accepted = await askToJoin(f.facilityId, f.groupId);
    expect(
      await decideRequestAs(
        db,
        { personId: f.coachId },
        f.facilityId,
        f.groupId,
        accepted.requestId,
        accept,
        now,
      ),
    ).toEqual({ ok: true, outcome: "accepted" });

    const declined = await askToJoin(f.facilityId, f.groupId);
    const reason = "Grupa jest pełna w tym semestrze";
    expect(
      await decideRequestAs(
        db,
        { personId: f.coachId },
        f.facilityId,
        f.groupId,
        declined.requestId,
        { kind: "decline", reason },
        now,
      ),
    ).toEqual({ ok: true, outcome: "declined" });

    // Both were decided at the same moment, so the order between them is not fixed.
    expect(await queuedFor(f.facilityId)).toHaveLength(2);
    expect(await queuedFor(f.facilityId)).toEqual(
      expect.arrayContaining([
        {
          personId: accepted.personId,
          kind: "JOIN_REQUEST_ACCEPTED",
          params: { groupName: { pl: "Tenis juniorzy", en: null, uk: null } },
          status: "QUEUED",
          attempts: 0,
          lastError: null,
          sentAt: null,
        },
        {
          personId: declined.personId,
          kind: "JOIN_REQUEST_DECLINED",
          params: { groupName: { pl: "Tenis juniorzy", en: null, uk: null }, reason },
          status: "QUEUED",
          attempts: 0,
          lastError: null,
          sentAt: null,
        },
      ]),
    );
  });

  it("queues a notice to someone a coach adds to the group, and none when the add is refused", async () => {
    const f = await fixture();
    const newcomer = await createPerson(db);
    const email = await emailOf(newcomer);
    expect(
      await addMemberAs(db, { personId: f.coachId }, f.facilityId, f.groupId, email, false, now),
    ).toEqual({ ok: true, outcome: "added" });
    expect(await recipientsOf(f.facilityId, "ADDED_TO_GROUP")).toEqual([newcomer]);

    // Adding the same person again changes nothing, so nothing is queued again.
    expect(
      await addMemberAs(db, { personId: f.coachId }, f.facilityId, f.groupId, email, false, now),
    ).toEqual({ ok: true, outcome: "alreadyMember" });
    expect(await recipientsOf(f.facilityId, "ADDED_TO_GROUP")).toEqual([newcomer]);
  });

  it("queues a moved session's notice for its list and coaches, and a cancelled one's", async () => {
    const f = await fixture(2);
    const [first, second] = f.memberIds as [string, string];
    const otherCourt = await createSpace(db, f.facilityId);
    const movedSession = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date(tuesday),
    });
    const cancelledSession = await createSession(db, f.facilityId, {
      groupId: f.groupId,
      startsAt: new Date("2026-12-08T17:00:00Z"),
    });

    expect(
      await moveSessionAs(
        db,
        { personId: f.coordinatorId },
        f.facilityId,
        movedSession,
        { date: "2026-12-15", startMinute: 1080, durationMinutes: 60, spaceId: otherCourt },
        now,
      ),
    ).toEqual({ ok: true });
    expect(await recipientsOf(f.facilityId, "SESSION_MOVED")).toEqual(
      [first, second, f.coachId].sort(),
    );

    expect(
      await cancelSessionAs(db, { personId: f.coordinatorId }, f.facilityId, cancelledSession, now),
    ).toEqual({ ok: true });
    expect(await recipientsOf(f.facilityId, "SESSION_CANCELLED")).toEqual(
      [first, second, f.coachId].sort(),
    );
  });

  it("queues the notices of a group's new weekly time and of its ending, for its roll", async () => {
    const f = await fixture(2);
    const [first, second] = f.memberIds as [string, string];
    const court = await createSpace(db, f.facilityId);
    const groupDraft = {
      name: { pl: "Tenis juniorzy", en: null, uk: null },
      description: null,
      capacity: 12,
      levelId: f.levelId,
      enrollmentMode: "MEMBERS" as const,
      coachIds: [f.coachId],
      weeklyTimes: [
        { id: null, dayOfWeek: 4 as const, startMinute: 1080, durationMinutes: 60, spaceId: court },
      ],
    };

    expect(
      await updateGroupAs(
        db,
        { personId: f.coordinatorId },
        f.facilityId,
        f.groupId,
        groupDraft,
        now,
      ),
    ).toEqual({ ok: true, value: undefined });
    expect(await recipientsOf(f.facilityId, "GROUP_TIME_CHANGED")).toEqual(
      [first, second, f.coachId].sort(),
    );

    expect(
      await endGroupAs(db, { personId: f.coordinatorId }, f.facilityId, f.groupId, now),
    ).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await recipientsOf(f.facilityId, "GROUP_ENDED")).toEqual(
      [first, second, f.coachId].sort(),
    );
  });

  it("sends each queued message once, however often the job runs, into the development inbox", async () => {
    const f = await fixture();
    const people = [await createPerson(db), await createPerson(db), await createPerson(db)];
    for (const personId of people) {
      await addMemberAs(
        db,
        { personId: f.coachId },
        f.facilityId,
        f.groupId,
        await emailOf(personId),
        false,
        now,
      );
    }
    const directory = await mkdtemp(join(tmpdir(), "notifications-"));
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const inbox = new DevelopmentInbox(directory);
      const options = { sender: inbox, appUrl, now };

      expect(await sendQueuedNotifications(db, f.facilityId, options)).toEqual({
        sent: 3,
        failed: 0,
        retried: 0,
      });
      expect(await sendQueuedNotifications(db, f.facilityId, options)).toEqual({
        sent: 0,
        failed: 0,
        retried: 0,
      });

      const delivered = await readDevelopmentInbox(directory);
      // One query after another: the test's connection runs one query at a time.
      const expectedEmails: string[] = [];
      for (const person of people) expectedEmails.push(await emailOf(person));
      expect(delivered.map((message) => message.to).sort()).toEqual(expectedEmails.sort());
      const rows = await queuedFor(f.facilityId);
      expect(rows.map((row) => row.status)).toEqual(["SENT", "SENT", "SENT"]);
      expect(rows.every((row) => row.sentAt !== null && row.attempts === 1)).toBe(true);
    } finally {
      vi.restoreAllMocks();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("sends each message once when two runs of the job happen at the same time", async () => {
    const f = await fixture();
    const people = [await createPerson(db), await createPerson(db), await createPerson(db)];
    for (const personId of people) {
      await addMemberAs(
        db,
        { personId: f.coachId },
        f.facilityId,
        f.groupId,
        await emailOf(personId),
        false,
        now,
      );
    }
    const sender = new RecordingEmailSender();
    const options = { sender, appUrl, now };

    const [first, second] = await Promise.all([
      sendQueuedNotifications(db, f.facilityId, options),
      sendQueuedNotifications(db, f.facilityId, options),
    ]);

    expect(first.sent + second.sent).toBe(3);
    const expectedEmails: string[] = [];
    for (const person of people) expectedEmails.push(await emailOf(person));
    expect(sender.sent.map((message) => message.to).sort()).toEqual(expectedEmails.sort());
    // Each message carries its queue row's id, for a provider that can drop a repeat.
    const queued = await withFacility(db, f.facilityId, (tx) =>
      tx.notificationQueue.findMany({ select: { id: true } }),
    );
    expect(sender.sent.map((message) => message.idempotencyKey).sort()).toEqual(
      queued.map((row) => row.id).sort(),
    );
  });

  it("retries a failed send, then marks it failed with the last error, and the booking stays", async () => {
    const f = await fixture();
    const asker = await askToJoin(f.facilityId, f.groupId);
    await decideRequestAs(
      db,
      { personId: f.coachId },
      f.facilityId,
      f.groupId,
      asker.requestId,
      accept,
      now,
    );

    const failing: EmailSender = { send: () => Promise.reject(new Error("The provider is down.")) };
    const options = { sender: failing, appUrl, now, maxAttempts: 2 };

    expect(await sendQueuedNotifications(db, f.facilityId, options)).toEqual({
      sent: 0,
      failed: 0,
      retried: 1,
    });
    expect(await queuedFor(f.facilityId)).toMatchObject([
      { status: "QUEUED", attempts: 1, lastError: "Error: The provider is down." },
    ]);

    expect(await sendQueuedNotifications(db, f.facilityId, options)).toEqual({
      sent: 0,
      failed: 1,
      retried: 0,
    });
    expect(await queuedFor(f.facilityId)).toMatchObject([
      { status: "FAILED", attempts: 2, lastError: "Error: The provider is down." },
    ]);

    // Failed for good: a later run doesn't try again.
    expect(await sendQueuedNotifications(db, f.facilityId, options)).toEqual({
      sent: 0,
      failed: 0,
      retried: 0,
    });
    // The change it announced is still in place.
    expect(await requestStatus(asker.requestId)).toBe("ACCEPTED");
    expect(await membershipCount(f.groupId)).toBe(1);
  });

  it("marks messages failed at once, with the reason, when no e-mail provider is configured", async () => {
    const f = await fixture();
    await addMemberAs(
      db,
      { personId: f.coachId },
      f.facilityId,
      f.groupId,
      await emailOf(await createPerson(db)),
      false,
      now,
    );

    const sender = emailSenderFromEnvironment({ NODE_ENV: "production" });
    expect(await sendQueuedNotifications(db, f.facilityId, { sender, appUrl, now })).toEqual({
      sent: 0,
      failed: 1,
      retried: 0,
    });
    const [row] = await queuedFor(f.facilityId);
    expect(row).toMatchObject({ status: "FAILED", attempts: 1 });
    expect(row?.lastError).toContain("No e-mail provider is configured");
  });

  it("marks a message failed when its recipient has no e-mail address", async () => {
    const f = await fixture();
    const personId = await createPerson(db);
    await addMemberAs(
      db,
      { personId: f.coachId },
      f.facilityId,
      f.groupId,
      await emailOf(personId),
      false,
      now,
    );
    await db.person.update({ where: { id: personId }, data: { email: null } });

    const sender = new RecordingEmailSender();
    expect(await sendQueuedNotifications(db, f.facilityId, { sender, appUrl, now })).toEqual({
      sent: 0,
      failed: 1,
      retried: 0,
    });
    expect(sender.sent).toEqual([]);
    expect(await queuedFor(f.facilityId)).toMatchObject([
      { status: "FAILED", lastError: "The recipient has no e-mail address." },
    ]);
  });

  it("writes each text in the recipient's language, and in Polish when none is chosen", async () => {
    const f = await fixture();
    const ukrainian = await createPerson(db, "Iryna");
    const ukEmail = await emailOf(ukrainian);
    await db.authUser.create({
      data: { name: "Iryna", email: ukEmail, personId: ukrainian, locale: "uk" },
    });
    const polish = await createPerson(db, "Jan");
    const plEmail = await emailOf(polish);
    await addMemberAs(db, { personId: f.coachId }, f.facilityId, f.groupId, ukEmail, false, now);
    await addMemberAs(db, { personId: f.coachId }, f.facilityId, f.groupId, plEmail, false, now);

    const sender = new RecordingEmailSender();
    await sendQueuedNotifications(db, f.facilityId, { sender, appUrl, now });

    expect(sender.lastTo(ukEmail).subject).toBe(
      "Klub Tenisowy Sopot додає вас до групи Tenis juniorzy",
    );
    expect(sender.lastTo(plEmail).subject).toBe(
      "Klub Tenisowy Sopot dodaje Cię do grupy Tenis juniorzy",
    );
  });

  it("sends a facility's messages under its own scope, and leaves another facility's queue alone", async () => {
    const a = await fixture();
    const b = await fixture();
    const inA = await createPerson(db);
    const inB = await createPerson(db);
    await addMemberAs(
      db,
      { personId: a.coachId },
      a.facilityId,
      a.groupId,
      await emailOf(inA),
      false,
      now,
    );
    await addMemberAs(
      db,
      { personId: b.coachId },
      b.facilityId,
      b.groupId,
      await emailOf(inB),
      false,
      now,
    );

    const sender = new RecordingEmailSender();
    expect(await sendQueuedNotifications(db, a.facilityId, { sender, appUrl, now })).toEqual({
      sent: 1,
      failed: 0,
      retried: 0,
    });
    expect(sender.sent.map((message) => message.to)).toEqual([await emailOf(inA)]);
    expect(await queuedFor(b.facilityId)).toMatchObject([{ personId: inB, status: "QUEUED" }]);

    // Under a's scope, b's messages are not there at all.
    const visibleFromA = await withFacility(db, a.facilityId, (tx) =>
      tx.notificationQueue.count({ where: { facilityId: b.facilityId } }),
    );
    expect(visibleFromA).toBe(0);
  });
});
