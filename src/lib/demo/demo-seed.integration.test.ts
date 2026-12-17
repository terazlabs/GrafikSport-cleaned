import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RecordingEmailSender } from "@/__test-utils__/recording-email-sender";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import { createAuth } from "@/lib/auth/auth";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";

import { demoLogins, seedDemoData } from "./demo-seed";

// The demo data (`pnpm demo:seed`) against the real test database, written and
// checked as the application's role, as the command runs it: each sign-in
// works with its password, every login has its roles, the groups have
// sessions, and the members and requests are there. The facility's rules
// (groups, memberships, requests) are the app's own, so the seed fails loudly
// if it ever breaks one of them.

const app = createDatabaseClient(testAppDatabaseUrl());
const owner = createDatabaseClient(testDatabaseUrl());
const auth = createAuth({
  database: app,
  emailSender: new RecordingEmailSender(),
  baseURL: "http://localhost:3000",
  trustedOrigins: [],
  secret: "demo-seed-test-secret-0123456789abcdef",
  requireEmailVerification: true,
});

let facilityId = "";

beforeAll(async () => {
  ({ facilityId } = await seedDemoData(app, owner, new Date()));
});

afterAll(async () => {
  await app.$disconnect();
  await owner.$disconnect();
});

async function rolesOf(email: string): Promise<string[]> {
  const roles = await withFacility(app, facilityId, (tx) =>
    tx.facilityRole.findMany({
      where: { person: { email } },
      select: { kind: true },
    }),
  );
  return roles.map((role) => role.kind).sort();
}

describe("the demo data", () => {
  it.each(Object.values(demoLogins))("signs in as the $label with its password", async (login) => {
    const result = await auth.api.signInEmail({
      body: { email: login.email, password: login.password },
    });
    expect(result.user.email).toBe(login.email);
  });

  it("refuses a wrong password", async () => {
    await expect(
      auth.api.signInEmail({
        body: { email: demoLogins.coordinator.email, password: "wrong password!" },
      }),
    ).rejects.toThrow();
  });

  it("gives the coordinator the Coordinator and Staff roles, as facility creation does", async () => {
    expect(await rolesOf(demoLogins.coordinator.email)).toEqual(["COORDINATOR", "STAFF"]);
  });

  it("gives the staffer the Staff role", async () => {
    expect(await rolesOf(demoLogins.staffer.email)).toEqual(["STAFF"]);
  });

  it("gives the member the Member role", async () => {
    expect(await rolesOf(demoLogins.member.email)).toEqual(["MEMBER"]);
  });

  it("has twelve groups, each with sessions from now on", async () => {
    const groups = await withFacility(app, facilityId, (tx) =>
      tx.group.findMany({
        select: {
          sessions: { where: { startsAt: { gt: new Date() } }, select: { id: true } },
        },
      }),
    );
    expect(groups).toHaveLength(12);
    for (const group of groups) expect(group.sessions.length).toBeGreaterThan(0);
  });

  it("has several classes a day, at different hours, and some at the same hour with different coaches", async () => {
    const sessions = await withFacility(app, facilityId, (tx) =>
      tx.session.findMany({
        where: { cancelled: false, startsAt: { gt: new Date() } },
        select: {
          localDate: true,
          startsAt: true,
          coaches: { select: { personId: true } },
        },
      }),
    );
    const perDay = new Map<string, number>();
    const coachesAtTime = new Map<number, Set<string>>();
    for (const session of sessions) {
      const day = session.localDate.toISOString();
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
      const coachKey = session.coaches
        .map((coach) => coach.personId)
        .sort()
        .join(",");
      const atTime = coachesAtTime.get(session.startsAt.getTime()) ?? new Set<string>();
      atTime.add(coachKey);
      coachesAtTime.set(session.startsAt.getTime(), atTime);
    }
    expect(Math.max(...perDay.values())).toBeGreaterThanOrEqual(4);
    expect(
      new Set(sessions.map((session) => session.startsAt.getUTCHours())).size,
    ).toBeGreaterThanOrEqual(6);
    expect([...coachesAtTime.values()].some((coaches) => coaches.size >= 2)).toBe(true);
  });

  it("puts the member in the beginners' group and has them waiting to join the intermediate one", async () => {
    const memberships = await withFacility(app, facilityId, (tx) =>
      tx.groupMembership.findMany({
        where: { person: { email: demoLogins.member.email }, endsOn: null },
        select: { group: { select: { namePl: true } } },
      }),
    );
    expect(memberships.map((membership) => membership.group.namePl)).toEqual([
      "Tenis dla początkujących",
    ]);

    const waiting = await withFacility(app, facilityId, (tx) =>
      tx.joinRequest.findMany({
        where: { status: "WAITING" },
        select: {
          person: { select: { email: true } },
          group: { select: { namePl: true } },
        },
      }),
    );
    expect(waiting.map((request) => [request.person.email, request.group.namePl])).toEqual(
      expect.arrayContaining([
        [demoLogins.member.email, "Tenis średniozaawansowany"],
        ["pawel.zajac@demo.test", "Tenis dla początkujących"],
      ]),
    );
  });

  it("replaces the demo data when it runs again: the old facility and anything added to it are gone", async () => {
    await withFacility(app, facilityId, (tx) => tx.space.create({ data: { name: "Stary kort" } }));

    const { facilityId: replacedId } = await seedDemoData(app, owner, new Date());

    expect(replacedId).not.toBe(facilityId);
    expect(await withFacility(app, facilityId, (tx) => tx.group.count())).toBe(0);
    expect(
      await withFacility(app, replacedId, (tx) =>
        tx.space.count({ where: { name: "Stary kort" } }),
      ),
    ).toBe(0);
    expect(await withFacility(app, replacedId, (tx) => tx.group.count())).toBe(12);
  });
});
