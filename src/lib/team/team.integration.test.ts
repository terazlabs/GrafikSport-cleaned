import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addRole, createFacility, createPerson } from "@/__test-utils__/facility-data";
import { createCoach, createGroup } from "@/__test-utils__/group-data";
import { linkIn, RecordingEmailSender } from "@/__test-utils__/recording-email-sender";
import { createSession } from "@/__test-utils__/session-data";
import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";
import type { FacilityRoleKind } from "@/generated/prisma/client";
import { createAuth } from "@/lib/auth/auth";
import { FacilityAccessDeniedError, requireFacilityAccess } from "@/lib/auth/facility-access";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import type { EmailSender } from "@/lib/email/email-sender";
import { addMemberAs } from "@/lib/requests/request-commands";
import { sendQueuedNotifications } from "@/lib/notifications/notification-job";

import { acceptTeamInvitations } from "./accept-team-invitations";
import {
  addTeamMember,
  listTeam,
  setTeamRoles,
  type TeamActor,
  TeamChangeRefusedError,
  type TeamDependencies,
  TeamNeedsAnswerError,
  TeamNotFoundError,
  withdrawInvitation,
} from "./team";
import type { TeamRefusal } from "./team-roles";

const db = createDatabaseClient(testAppDatabaseUrl());
const owner = new pg.Client({ connectionString: testDatabaseUrl() });
const appUrl = "http://localhost:3000";
const password = "correct horse battery";
const dayMs = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await owner.connect();
});

afterAll(async () => {
  await db.$disconnect();
  await owner.end();
});

function newEmail(): string {
  return `${randomUUID()}@example.test`;
}

function setUp(overrides: Partial<TeamDependencies> = {}) {
  const emails = new RecordingEmailSender();
  return { dependencies: { db, emailSender: emails, appUrl, ...overrides }, emails };
}

async function personWith(facilityId: string, ...roles: FacilityRoleKind[]): Promise<TeamActor> {
  const personId = await createPerson(db);
  for (const role of roles) await addRole(db, facilityId, personId, role);
  return { facilityId, personId };
}

async function emailOf(personId: string): Promise<string> {
  const person = await db.person.findUniqueOrThrow({ where: { id: personId } });
  if (person.email === null) throw new Error("The test person has no e-mail.");
  return person.email;
}

async function rolesAt(facilityId: string, personId: string): Promise<FacilityRoleKind[]> {
  const access = await requireFacilityAccess(db, { personId }, facilityId).catch(
    (error: unknown) => {
      if (error instanceof FacilityAccessDeniedError) return { roles: [] };
      throw error;
    },
  );
  return [...access.roles];
}

/** The facility's coordinators, as the owner sees them. */
async function coordinatorCount(facilityId: string): Promise<number> {
  const { rows } = await owner.query<{ count: number }>(
    "select count(*)::int as count from facility_role where facility_id = $1 and kind = 'COORDINATOR'",
    [facilityId],
  );
  return rows[0]?.count ?? 0;
}

async function invitationsFor(email: string) {
  const { rows } = await owner.query<{ facility_id: string; roles: string }>(
    "select facility_id, roles::text from team_invitation where email = $1 order by facility_id",
    [email],
  );
  return rows;
}

function signUpWith(emails: RecordingEmailSender) {
  const auth = createAuth({
    baseURL: appUrl,
    trustedOrigins: [],
    secret: "integration-tests-only-secret-0123456789abcdef",
    database: db,
    emailSender: emails,
    requireEmailVerification: true,
  });
  return {
    async signUp(email: string) {
      await auth.api.signUpEmail({ body: { name: "Ola Nowak", email, password } });
      return db.authUser.findUniqueOrThrow({ where: { email } });
    },
    async confirm(email: string) {
      const token = linkIn(emails.lastTo(email)).searchParams.get("token") ?? "";
      await auth.api.verifyEmail({ query: { token } });
    },
    async signIn(email: string) {
      await auth.api.signInEmail({ body: { email, password } });
    },
  };
}

describe("adding someone who already has an account", () => {
  it("gives them the roles at once: they see the facility as its coach", async () => {
    const facilityId = await createFacility(db, "Klub Tenisowy Sopot");
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const accounts = signUpWith(new RecordingEmailSender());
    const email = newEmail();
    const login = await accounts.signUp(email);
    const { dependencies, emails } = setUp();

    const result = await addTeamMember(dependencies, coordinator, {
      email: email.toUpperCase(),
      roles: ["COACH"],
      locale: "en",
    });

    expect(result).toEqual({ outcome: "added", emailSent: true });
    expect(await rolesAt(facilityId, login.personId)).toEqual(["COACH"]);
    expect(await invitationsFor(email)).toEqual([]);
    // The notice is queued with the change, and the notifications job sends it.
    expect(emails.sent).toEqual([]);
    await sendQueuedNotifications(db, facilityId, { sender: emails, appUrl, now: new Date() });
    const message = emails.lastTo(email);
    expect(message.subject).toBe("Klub Tenisowy Sopot dodaje Cię do zespołu w GrafikSport");
    expect(linkIn(message).toString()).toBe(`${appUrl}/sign-in`);
  });

  it("adds to the roles they hold, and drops an older invitation to the same address", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const staff = await personWith(facilityId, "STAFF", "MEMBER");
    const { dependencies } = setUp();
    const email = await emailOf(staff.personId);
    await owner.query(
      `insert into team_invitation (id, facility_id, email, roles, expires_at, updated_at)
       values ($1, $2, $3, '{COACH}', now() + interval '1 day', now())`,
      [randomUUID(), facilityId, email],
    );

    await addTeamMember(dependencies, coordinator, {
      email,
      roles: ["COORDINATOR"],
      locale: "pl",
    });

    expect(await rolesAt(facilityId, staff.personId)).toEqual(["STAFF", "COORDINATOR", "MEMBER"]);
    expect(await invitationsFor(email)).toEqual([]);
  });
});

describe("inviting someone without an account", () => {
  it("e-mails an invitation, and signing up with that address grants the roles", async () => {
    const facilityId = await createFacility(db, "Klub Tenisowy Sopot");
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const { dependencies, emails } = setUp();
    const email = newEmail();

    const result = await addTeamMember(dependencies, coordinator, {
      email,
      roles: ["COACH", "COORDINATOR"],
      locale: "en",
    });

    expect(result).toEqual({ outcome: "invited", emailSent: true });
    const invitation = emails.lastTo(email);
    expect(invitation.subject).toBe("Klub Tenisowy Sopot invites you to its team in GrafikSport");
    expect(linkIn(invitation).toString()).toBe(`${appUrl}/sign-up`);

    const accounts = signUpWith(emails);
    const login = await accounts.signUp(email);
    // Not before the address is confirmed.
    expect(await rolesAt(facilityId, login.personId)).toEqual([]);

    await accounts.confirm(email);
    expect(await rolesAt(facilityId, login.personId)).toEqual(["COORDINATOR", "COACH"]);
    expect(await invitationsFor(email)).toEqual([]);
  });

  it("grants nothing to a login whose address isn't confirmed", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const { dependencies, emails } = setUp();
    const email = newEmail();
    await addTeamMember(dependencies, coordinator, { email, roles: ["STAFF"], locale: "pl" });
    const login = await signUpWith(emails).signUp(email);

    expect(await acceptTeamInvitations(db, login.id)).toBe(0);
    expect(await acceptTeamInvitations(db, randomUUID())).toBe(0);
    expect(await invitationsFor(email)).toHaveLength(1);
  });

  it("grants the roles from every facility that invited the address, at the next sign-in", async () => {
    const facilityA = await createFacility(db);
    const facilityB = await createFacility(db);
    const otherEmail = newEmail();
    const email = newEmail();
    const accounts = signUpWith(new RecordingEmailSender());
    await accounts.signUp(email);
    await accounts.confirm(email);
    const login = await db.authUser.findUniqueOrThrow({ where: { email } });
    // Invitations that arrive after the account exists (written directly: the
    // app would have added the person straight away).
    await owner.query(
      `insert into team_invitation (id, facility_id, email, roles, expires_at, updated_at)
       values ($1, $2, $5, '{COACH}', now() + interval '1 day', now()),
              ($3, $4, $5, '{STAFF,COORDINATOR}', now() + interval '1 day', now()),
              ($6, $2, $7, '{STAFF}', now() + interval '1 day', now())`,
      [randomUUID(), facilityA, randomUUID(), facilityB, email, randomUUID(), otherEmail],
    );
    // A role they already hold stays as it is.
    await addRole(db, facilityA, login.personId, "COACH");

    await accounts.signIn(email);

    expect(await rolesAt(facilityA, login.personId)).toEqual(["COACH"]);
    expect(await rolesAt(facilityB, login.personId)).toEqual(["STAFF", "COORDINATOR"]);
    expect(await invitationsFor(email)).toEqual([]);
    expect(await invitationsFor(otherEmail)).toHaveLength(1);
  });

  it("sends a fresh invitation with the new roles when the address is invited again", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const email = newEmail();
    const longAgo = new Date(Date.now() - 30 * dayMs);
    await addTeamMember(setUp({ now: () => longAgo }).dependencies, coordinator, {
      email,
      roles: ["STAFF"],
      locale: "pl",
    });
    expect((await listTeam(db, coordinator)).invitations).toMatchObject([
      { email, roles: ["STAFF"], expired: true },
    ]);

    const { dependencies, emails } = setUp();
    await addTeamMember(dependencies, coordinator, { email, roles: ["COACH"], locale: "uk" });

    const [invitation] = (await listTeam(db, coordinator)).invitations;
    expect(invitation).toMatchObject({ email, roles: ["COACH"], expired: false });
    expect(invitation?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 13 * dayMs);
    expect(emails.lastTo(email).subject).toContain("запрошує");
  });

  it("doesn't grant an expired invitation", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const email = newEmail();
    const longAgo = new Date(Date.now() - 15 * dayMs);
    const { dependencies, emails } = setUp({ now: () => longAgo });
    await addTeamMember(dependencies, coordinator, { email, roles: ["COACH"], locale: "pl" });

    const accounts = signUpWith(emails);
    const login = await accounts.signUp(email);
    await accounts.confirm(email);

    expect(await rolesAt(facilityId, login.personId)).toEqual([]);
  });

  it("can be withdrawn, after which signing up grants nothing", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const { dependencies, emails } = setUp();
    const email = newEmail();
    await addTeamMember(dependencies, coordinator, { email, roles: ["COACH"], locale: "pl" });
    const [invitation] = (await listTeam(db, coordinator)).invitations;

    await withdrawInvitation(db, coordinator, invitation?.id ?? "");

    expect((await listTeam(db, coordinator)).invitations).toEqual([]);
    const accounts = signUpWith(emails);
    const login = await accounts.signUp(email);
    await accounts.confirm(email);
    expect(await rolesAt(facilityId, login.personId)).toEqual([]);
    await expect(withdrawInvitation(db, coordinator, invitation?.id ?? "")).rejects.toThrow(
      TeamNotFoundError,
    );
    await expect(withdrawInvitation(db, coordinator, "not-an-id")).rejects.toThrow(
      TeamNotFoundError,
    );
  });

  it("keeps the invitation when the e-mail can't be sent, and says so", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const failing: EmailSender = { send: () => Promise.reject(new Error("provider down")) };
    const email = newEmail();
    const quiet = console.error;
    console.error = () => undefined;
    try {
      const result = await addTeamMember({ db, emailSender: failing, appUrl }, coordinator, {
        email,
        roles: ["STAFF"],
        locale: "en",
      });
      expect(result).toEqual({ outcome: "invited", emailSent: false });
    } finally {
      console.error = quiet;
    }
    expect(await invitationsFor(email)).toHaveLength(1);
  });
});

describe("a Member invitation from a group", () => {
  it("grants the Member role once the address is confirmed, and no group membership", async () => {
    const facilityId = await createFacility(db);
    const coachId = await createCoach(db, facilityId, "Piotr");
    const { groupId } = await createGroup(db, facilityId, { coachIds: [coachId] });
    const email = newEmail();
    expect(
      await addMemberAs(db, { personId: coachId }, facilityId, groupId, email, false, new Date()),
    ).toMatchObject({ ok: true, outcome: "invited" });

    const emails = new RecordingEmailSender();
    const accounts = signUpWith(emails);
    const login = await accounts.signUp(email);
    // Not before the address is confirmed.
    expect(await rolesAt(facilityId, login.personId)).toEqual([]);

    await accounts.confirm(email);
    expect(await rolesAt(facilityId, login.personId)).toEqual(["MEMBER"]);
    expect(await invitationsFor(email)).toEqual([]);
    const { rows } = await owner.query<{ count: string }>(
      "select count(*)::text as count from group_membership where person_id = $1",
      [login.personId],
    );
    expect(rows[0]?.count).toBe("0");
  });

  it("keeps a waiting Member invitation when the team invites the same address", async () => {
    const facilityId = await createFacility(db);
    const coachId = await createCoach(db, facilityId, "Piotr");
    const { groupId } = await createGroup(db, facilityId, { coachIds: [coachId] });
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const email = newEmail();
    await addMemberAs(db, { personId: coachId }, facilityId, groupId, email, false, new Date());

    const { dependencies } = setUp();
    await addTeamMember(dependencies, coordinator, { email, roles: ["COACH"], locale: "pl" });
    expect(await invitationsFor(email)).toEqual([
      { facility_id: facilityId, roles: "{COACH,MEMBER}" },
    ]);
  });

  it("is not listed among the team's invitations", async () => {
    const facilityId = await createFacility(db);
    const coachId = await createCoach(db, facilityId, "Piotr");
    const { groupId } = await createGroup(db, facilityId, { coachIds: [coachId] });
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const memberOnly = newEmail();
    const teamEmail = newEmail();
    await addMemberAs(
      db,
      { personId: coachId },
      facilityId,
      groupId,
      memberOnly,
      false,
      new Date(),
    );
    const { dependencies } = setUp();
    await addTeamMember(dependencies, coordinator, {
      email: teamEmail,
      roles: ["STAFF"],
      locale: "pl",
    });

    const team = await listTeam(db, coordinator);
    expect(team.invitations.map((invitation) => invitation.email)).toEqual([teamEmail]);
  });
});

describe("refused additions", () => {
  it.each<[{ email: string; roles: string[] }, TeamRefusal]>([
    [{ email: "not an e-mail", roles: ["COACH"] }, "invalid-email"],
    [{ email: "ola@example.test", roles: [] }, "no-roles"],
    [{ email: "ola@example.test", roles: ["MEMBER", "PARENT"] }, "no-roles"],
    [{ email: "ola@example.test", roles: ["COORDINATOR"] }, "coordinator-needs-staff-or-coach"],
  ])("refuses %j: %s", async (input, reason) => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const { dependencies, emails } = setUp();

    await expect(
      addTeamMember(dependencies, coordinator, { ...input, locale: "pl" }),
    ).rejects.toThrow(new TeamChangeRefusedError(reason));
    expect(emails.sent).toEqual([]);
    expect(await invitationsFor("ola@example.test")).toEqual([]);
  });
});

describe("changing and removing roles", () => {
  it("adds and removes Coach, Staff and coordinator rights; other roles stay", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const coach = await personWith(facilityId, "COACH", "MEMBER");

    await setTeamRoles(db, coordinator, coach.personId, ["STAFF", "COORDINATOR"]);
    expect(await rolesAt(facilityId, coach.personId)).toEqual(["STAFF", "COORDINATOR", "MEMBER"]);

    await setTeamRoles(db, coordinator, coach.personId, []);
    expect(await rolesAt(facilityId, coach.personId)).toEqual(["MEMBER"]);
  });

  it("lists the team with profiles and roles, by surname", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const coach = await personWith(facilityId, "COACH", "MEMBER");
    await personWith(facilityId, "MEMBER");
    await db.person.update({
      where: { id: coach.personId },
      data: { familyName: "Adamska", phone: "+48 600 100 200" },
    });

    const team = await listTeam(db, coordinator);

    expect(team.members).toEqual([
      {
        personId: coach.personId,
        givenName: "Test",
        familyName: "Adamska",
        email: await emailOf(coach.personId),
        phone: "+48 600 100 200",
        roles: ["COACH"],
      },
      expect.objectContaining({ personId: coordinator.personId, roles: ["STAFF", "COORDINATOR"] }),
    ]);
  });

  it("treats someone off the team as not found", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const member = await personWith(facilityId, "MEMBER");

    for (const personId of [member.personId, randomUUID(), "not-an-id"]) {
      await expect(setTeamRoles(db, coordinator, personId, ["COACH"])).rejects.toThrow(
        TeamNotFoundError,
      );
    }
    expect(await rolesAt(facilityId, member.personId)).toEqual(["MEMBER"]);
  });

  it("refuses coordinator rights without Staff or Coach", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const coach = await personWith(facilityId, "COACH", "COORDINATOR");

    await expect(setTeamRoles(db, coordinator, coach.personId, ["COORDINATOR"])).rejects.toThrow(
      new TeamChangeRefusedError("coordinator-needs-staff-or-coach"),
    );
  });
});

describe("the last coordinator", () => {
  it("can't lose coordinator rights or be removed from the team", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");

    for (const roles of [["STAFF"], []]) {
      await expect(setTeamRoles(db, coordinator, coordinator.personId, roles)).rejects.toThrow(
        new TeamChangeRefusedError("last-coordinator"),
      );
    }
    expect(await rolesAt(facilityId, coordinator.personId)).toEqual(["STAFF", "COORDINATOR"]);
  });

  it("can step down once someone else has coordinator rights", async () => {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const coach = await personWith(facilityId, "COACH");
    await setTeamRoles(db, coordinator, coach.personId, ["COACH", "COORDINATOR"]);

    await setTeamRoles(db, coordinator, coordinator.personId, ["STAFF"]);

    expect(await coordinatorCount(facilityId)).toBe(1);
    await expect(listTeam(db, coordinator)).rejects.toThrow(FacilityAccessDeniedError);
  });

  it("stays when two coordinators take each other's rights at the same moment", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const facilityId = await createFacility(db);
      const first = await personWith(facilityId, "STAFF", "COORDINATOR");
      const second = await personWith(facilityId, "COACH", "COORDINATOR");

      const results = await Promise.allSettled([
        setTeamRoles(db, first, second.personId, ["COACH"]),
        setTeamRoles(db, second, first.personId, ["STAFF"]),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(await coordinatorCount(facilityId)).toBe(1);
    }
  });
});

describe("who manages the team", () => {
  it.each<FacilityRoleKind[]>([["STAFF"], ["COACH"], ["MEMBER"], ["PARENT"]])(
    "only coordinators: %s is refused everything, as not found",
    async (role) => {
      const facilityId = await createFacility(db);
      const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
      const other = await personWith(facilityId, role);
      const coach = await personWith(facilityId, "COACH");
      const { dependencies, emails } = setUp();
      await addTeamMember(dependencies, coordinator, {
        email: newEmail(),
        roles: ["STAFF"],
        locale: "pl",
      });
      const [invitation] = (await listTeam(db, coordinator)).invitations;

      const attempts = [
        () => listTeam(db, other),
        () =>
          addTeamMember(dependencies, other, { email: newEmail(), roles: ["COACH"], locale: "pl" }),
        () => setTeamRoles(db, other, coach.personId, ["COACH", "STAFF"]),
        () => setTeamRoles(db, other, other.personId, ["STAFF", "COORDINATOR"]),
        () => withdrawInvitation(db, other, invitation?.id ?? ""),
      ];
      for (const attempt of attempts) {
        await expect(attempt()).rejects.toThrow(FacilityAccessDeniedError);
      }
      expect(emails.sent).toHaveLength(1);
      expect(await rolesAt(facilityId, other.personId)).toEqual([role]);
      expect(await rolesAt(facilityId, coach.personId)).toEqual(["COACH"]);
      expect((await listTeam(db, coordinator)).invitations).toHaveLength(1);
    },
  );

  it("a coordinator of another facility is refused too", async () => {
    const facilityA = await createFacility(db);
    const facilityB = await createFacility(db);
    const coordinatorAtB = await personWith(facilityB, "STAFF", "COORDINATOR");

    await expect(listTeam(db, { ...coordinatorAtB, facilityId: facilityA })).rejects.toThrow(
      FacilityAccessDeniedError,
    );
  });
});

describe("invitations' facility separation", () => {
  let facilityA: string;
  let facilityB: string;
  let coordinatorA: TeamActor;
  let invitationAtB: string;

  beforeAll(async () => {
    facilityA = await createFacility(db);
    facilityB = await createFacility(db);
    coordinatorA = await personWith(facilityA, "STAFF", "COORDINATOR");
    const coordinatorB = await personWith(facilityB, "STAFF", "COORDINATOR");
    await addTeamMember(setUp().dependencies, coordinatorB, {
      email: newEmail(),
      roles: ["COACH"],
      locale: "pl",
    });
    const [invitation] = (await listTeam(db, coordinatorB)).invitations;
    invitationAtB = invitation?.id ?? "";
  });

  it("shows a facility only its own invitations", async () => {
    const seen = await withFacility(db, facilityA, async (tx) => ({
      all: await tx.teamInvitation.findMany({ where: { facilityId: facilityB } }),
      byId: await tx.teamInvitation.findUnique({ where: { id: invitationAtB } }),
    }));

    expect(seen).toEqual({ all: [], byId: null });
    expect((await listTeam(db, coordinatorA)).invitations).toEqual([]);
  });

  it("can't withdraw, change or create another facility's invitations", async () => {
    await expect(withdrawInvitation(db, coordinatorA, invitationAtB)).rejects.toThrow(
      TeamNotFoundError,
    );
    const changed = await withFacility(db, facilityA, (tx) =>
      tx.teamInvitation.updateMany({ where: { id: invitationAtB }, data: { roles: ["STAFF"] } }),
    );
    expect(changed).toEqual({ count: 0 });
    await expect(
      withFacility(db, facilityA, (tx) =>
        tx.teamInvitation.create({
          data: {
            facilityId: facilityB,
            email: newEmail(),
            roles: ["COACH"],
            expiresAt: new Date(Date.now() + dayMs),
          },
        }),
      ),
    ).rejects.toThrow(/row-level security/);

    const { rows } = await owner.query("select roles::text from team_invitation where id = $1", [
      invitationAtB,
    ]);
    expect(rows).toEqual([{ roles: "{COACH}" }]);
  });

  it("shows nothing with no facility selected", async () => {
    expect(await db.teamInvitation.findMany()).toEqual([]);
  });

  it("is accepted only by the database function, and only with no facility selected", async () => {
    await expect(
      withFacility(db, facilityA, (tx) => acceptTeamInvitations(tx, randomUUID())),
    ).rejects.toThrow(/runs with no facility selected/);
  });

  it("refuses Coordinator rights without Staff or Coach, an empty invitation, or an e-mail in capitals", async () => {
    const insert = (roles: string, email: string) =>
      withFacility(db, facilityA, (tx) =>
        tx.$executeRawUnsafe(
          `insert into team_invitation (id, email, roles, expires_at, updated_at)
           values ($1::uuid, $2, $3::facility_role_kind[], now(), now())`,
          randomUUID(),
          email,
          roles,
        ),
      );

    await expect(insert("{COORDINATOR}", newEmail())).rejects.toThrow(/team_invitation_roles/);
    await expect(insert("{MEMBER,COORDINATOR}", newEmail())).rejects.toThrow(
      /team_invitation_roles/,
    );
    await expect(insert("{}", newEmail())).rejects.toThrow(/team_invitation_roles/);
    await expect(insert("{COACH}", "Ola@Example.test")).rejects.toThrow(/team_invitation_email/);

    const accepted = [newEmail(), newEmail()];
    await expect(insert("{MEMBER}", accepted[0] ?? "")).resolves.toBe(1);
    await expect(insert("{COACH,MEMBER}", accepted[1] ?? "")).resolves.toBe(1);
    await withFacility(db, facilityA, (tx) =>
      tx.teamInvitation.deleteMany({ where: { email: { in: accepted } } }),
    );
  });

  it("looks across facilities as a role that can't bypass row-level security", async () => {
    const { rows } = await owner.query<{ owner: string; superuser: boolean; bypass: boolean }>(
      `select r.rolname as owner, r.rolsuper as superuser, r.rolbypassrls as bypass
         from pg_catalog.pg_proc p join pg_catalog.pg_roles r on r.oid = p.proowner
        where p.proname = 'accept_team_invitations'`,
    );
    expect(rows).toEqual([
      { owner: "grafiksport_invitation_matcher", superuser: false, bypass: false },
    ]);
  });
});

describe("a coach's future classes when the Coach role goes", () => {
  // Monday 30 November 2026, 13:00 in Warsaw: classes are on Tuesdays at 18:00.
  const now = new Date("2026-11-30T12:00:00Z");
  const tuesday = new Date("2026-12-01T17:00:00Z");
  const nextTuesday = new Date("2026-12-08T17:00:00Z");
  const lastTuesday = new Date("2026-11-24T17:00:00Z");

  /** A coordinator, a coach who may be taken off classes, and a group with its own coach. */
  async function setUpClasses() {
    const facilityId = await createFacility(db);
    const coordinator = await personWith(facilityId, "STAFF", "COORDINATOR");
    const coach = await personWith(facilityId, "COACH");
    const groupCoach = await createCoach(db, facilityId, "Ola");
    const { groupId } = await createGroup(db, facilityId, { coachIds: [groupCoach] });
    return { facilityId, coordinator, coach, groupCoach, groupId };
  }

  /** How many classes the person coaches, as the owner sees the table. */
  async function classesCoached(personId: string): Promise<number> {
    const { rows } = await owner.query<{ count: string }>(
      "select count(*) from session_coach where person_id = $1",
      [personId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  it("asks first, and changes nothing, when the Coach role goes with future classes", async () => {
    const { facilityId, coordinator, coach, groupCoach, groupId } = await setUpClasses();
    await createSession(db, facilityId, {
      groupId,
      startsAt: tuesday,
      coachIds: [coach.personId, groupCoach],
    });

    await expect(
      setTeamRoles(db, coordinator, coach.personId, [], { futureClasses: "ask", now }),
    ).rejects.toThrow(new TeamNeedsAnswerError(1));
    expect(await rolesAt(facilityId, coach.personId)).toEqual(["COACH"]);
    expect(await classesCoached(coach.personId)).toBe(1);
  });

  it("takes them off their future classes when asked to, and the other coaches stay", async () => {
    const { facilityId, coordinator, coach, groupCoach, groupId } = await setUpClasses();
    const first = await createSession(db, facilityId, {
      groupId,
      startsAt: tuesday,
      coachIds: [coach.personId, groupCoach],
    });
    const second = await createSession(db, facilityId, {
      groupId,
      startsAt: nextTuesday,
      coachIds: [coach.personId, groupCoach],
    });

    await setTeamRoles(db, coordinator, coach.personId, [], { futureClasses: "remove", now });

    expect(await rolesAt(facilityId, coach.personId)).toEqual([]);
    expect(await classesCoached(coach.personId)).toBe(0);
    const { rows } = await owner.query<{ session_id: string; person_id: string }>(
      "select session_id, person_id from session_coach where session_id = any($1::uuid[])",
      [[first, second]],
    );
    expect(rows.map((row) => row.person_id)).toEqual([groupCoach, groupCoach]);
  });

  it("leaves them on their future classes when asked to keep them there", async () => {
    const { facilityId, coordinator, coach, groupCoach, groupId } = await setUpClasses();
    await createSession(db, facilityId, {
      groupId,
      startsAt: tuesday,
      coachIds: [coach.personId, groupCoach],
    });

    await setTeamRoles(db, coordinator, coach.personId, [], { futureClasses: "keep", now });

    expect(await rolesAt(facilityId, coach.personId)).toEqual([]);
    expect(await classesCoached(coach.personId)).toBe(1);
  });

  it("refuses to take them off a class that would be left without a coach, and changes nothing", async () => {
    const { facilityId, coordinator, coach, groupId } = await setUpClasses();
    await createSession(db, facilityId, { groupId, startsAt: tuesday, coachIds: [coach.personId] });

    await expect(
      setTeamRoles(db, coordinator, coach.personId, [], { futureClasses: "remove", now }),
    ).rejects.toThrow(new TeamChangeRefusedError("classes-need-coach"));
    expect(await rolesAt(facilityId, coach.personId)).toEqual(["COACH"]);
    expect(await classesCoached(coach.personId)).toBe(1);
  });

  it("asks about nothing for past and cancelled classes", async () => {
    const { facilityId, coordinator, coach, groupId } = await setUpClasses();
    await createSession(db, facilityId, {
      groupId,
      startsAt: lastTuesday,
      coachIds: [coach.personId],
    });
    await createSession(db, facilityId, {
      groupId,
      startsAt: tuesday,
      coachIds: [coach.personId],
      cancelled: true,
    });

    await setTeamRoles(db, coordinator, coach.personId, [], { futureClasses: "ask", now });

    expect(await rolesAt(facilityId, coach.personId)).toEqual([]);
  });
});
