import type { PrismaClient } from "@/generated/prisma/client";
import type { FacilityRoleKind } from "@/generated/prisma/enums";
import { type AppLocale } from "@/i18n/locales";
import { type FacilityAccess, FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";
import type { EmailMessage, EmailSender } from "@/lib/email/email-sender";
import { releaseEndedGroupCoaching, runningGroupsCoachedBy } from "@/lib/groups/groups";
import { notifyAddedToTeam } from "@/lib/notifications/notification-changes";

import { may } from "./permissions";
import { memberInvitationEmail, teamInvitationEmail } from "./team-emails";
import {
  checkAddedTeamRoles,
  checkTeamRoleChange,
  invitationExpiry,
  normalizeEmail,
  type TeamRefusal,
  type TeamRole,
  teamRoles,
  teamRolesFrom,
} from "./team-roles";

/** The coordinator acting, at the facility they opened. */
export type TeamActor = Pick<FacilityAccess, "facilityId" | "personId">;

export interface TeamDependencies {
  readonly db: PrismaClient;
  readonly emailSender: EmailSender;
  /** The app's public origin, for links in e-mails. */
  readonly appUrl: string;
  readonly now?: () => Date;
}

/** Thrown when a change breaks a team rule; the screen explains which. */
export class TeamChangeRefusedError extends Error {
  override readonly name = "TeamChangeRefusedError";
  readonly reason: TeamRefusal;

  constructor(reason: TeamRefusal) {
    super(`The team change was refused: ${reason}.`);
    this.reason = reason;
  }
}

/** Thrown for a person who isn't on the team, or an invitation that doesn't exist. */
export class TeamNotFoundError extends Error {
  override readonly name = "TeamNotFoundError";
}

export type FutureClassesChoice = "remove" | "keep" | "ask";

/**
 * Thrown, before anything is written, when the Coach role is being taken away
 * from someone who coaches future classes and the coordinator hasn't said
 * what to do with them yet. The screen then asks, and the answer is sent back.
 */
export class TeamNeedsAnswerError extends Error {
  override readonly name = "TeamNeedsAnswerError";
  readonly classes: number;

  constructor(classes: number) {
    super(`The team change needs an answer about ${String(classes)} future classes.`);
    this.classes = classes;
  }
}

export interface TeamMember {
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly roles: readonly TeamRole[];
}

export interface TeamInvitationSummary {
  readonly id: string;
  readonly email: string;
  readonly roles: readonly TeamRole[];
  readonly expiresAt: Date;
  readonly expired: boolean;
}

export interface Team {
  /** By surname, then first name. */
  readonly members: readonly TeamMember[];
  /** Oldest first, including expired ones, which the coordinator can send again or withdraw. */
  readonly invitations: readonly TeamInvitationSummary[];
}

export interface AddTeamMemberResult {
  /** "added": the person had an account or profile and has the roles now; "invited": an invitation waits for them. */
  readonly outcome: "added" | "invited";
  readonly emailSent: boolean;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The facility's team, for its coordinators. */
export async function listTeam(
  db: PrismaClient,
  actor: TeamActor,
  now: Date = new Date(),
): Promise<Team> {
  return withFacility(db, actor.facilityId, async (tx) => {
    await requireTeamManager(tx, actor);
    const roles = await tx.facilityRole.findMany({
      where: { kind: { in: [...teamRoles] } },
      select: {
        kind: true,
        person: {
          select: { id: true, givenName: true, familyName: true, email: true, phone: true },
        },
      },
    });
    // Member-only invitations (from a group) are not team invitations: skipped here.
    const invitations = (
      await tx.teamInvitation.findMany({ orderBy: { createdAt: "asc" } })
    ).filter((invitation) => teamRolesFrom(invitation.roles).length > 0);

    const members = new Map<string, TeamMember>();
    for (const { kind, person } of roles) {
      const member = members.get(person.id);
      members.set(person.id, {
        personId: person.id,
        givenName: person.givenName,
        familyName: person.familyName,
        email: person.email,
        phone: person.phone,
        roles: teamRolesFrom([...(member?.roles ?? []), kind]),
      });
    }

    return {
      members: [...members.values()].sort(
        (a, b) =>
          a.familyName.localeCompare(b.familyName) || a.givenName.localeCompare(b.givenName),
      ),
      invitations: invitations.map((invitation) => ({
        id: invitation.id,
        email: invitation.email,
        roles: teamRolesFrom(invitation.roles),
        expiresAt: invitation.expiresAt,
        expired: invitation.expiresAt.getTime() <= now.getTime(),
      })),
    };
  });
}

/**
 * Adds someone to the team by e-mail with the `roles` ticked. Someone the app
 * already knows by that e-mail gets the roles straight away, and an e-mail
 * saying so. Anyone else gets an invitation by e-mail; the roles are theirs
 * when they first sign in with that address (`acceptTeamInvitations`).
 * Inviting the same address again sends a fresh invitation with the new
 * roles.
 *
 * `locale` is the coordinator's language, used for someone whose own isn't
 * known.
 */
export async function addTeamMember(
  dependencies: TeamDependencies,
  actor: TeamActor,
  input: { readonly email: unknown; readonly roles: Iterable<unknown>; readonly locale: AppLocale },
): Promise<AddTeamMemberResult> {
  const { db } = dependencies;
  const email = normalizeEmail(input.email);
  if (email === null) throw new TeamChangeRefusedError("invalid-email");
  const roles = teamRolesFrom(input.roles);
  if (roles.length === 0) throw new TeamChangeRefusedError("no-roles");

  const person = await db.person.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  const sentAt = dependencies.now?.() ?? new Date();

  const facilityName = await withFacility(db, actor.facilityId, async (tx) => {
    await beginTeamChange(tx, actor);
    const refusal = checkAddedTeamRoles(
      roles,
      person === null ? [] : await teamRolesOf(tx, person.id),
    );
    if (refusal !== null) throw new TeamChangeRefusedError(refusal);

    if (person === null) {
      // A Member invitation from a group (inviteMember) waiting for this
      // address stays one, with the team roles added.
      const waiting = await tx.teamInvitation.findUnique({
        where: { facilityId_email: { facilityId: actor.facilityId, email } },
        select: { roles: true },
      });
      const invitation = {
        roles: waiting?.roles.includes("MEMBER") ? [...roles, "MEMBER" as const] : roles,
        invitedById: actor.personId,
        expiresAt: invitationExpiry(sentAt),
      };
      await tx.teamInvitation.upsert({
        where: { facilityId_email: { facilityId: actor.facilityId, email } },
        create: { email, ...invitation },
        update: invitation,
      });
    } else {
      await tx.facilityRole.createMany({
        data: roles.map((kind) => ({ personId: person.id, kind })),
        skipDuplicates: true,
      });
      // An older invitation for the same address has nothing left to do.
      await tx.teamInvitation.deleteMany({ where: { email } });
      await notifyAddedToTeam(tx, { personId: person.id, roles, now: sentAt });
    }
    const facility = await tx.facility.findUniqueOrThrow({
      where: { id: actor.facilityId },
      select: { name: true },
    });
    return facility.name;
  });

  // Someone with an account gets the notice from the queue, in their language.
  if (person !== null) return { outcome: "added", emailSent: true };

  const message = {
    to: email,
    locale: input.locale,
    facilityName,
    roles,
    url: new URL("/sign-up", dependencies.appUrl).toString(),
  };
  const emailSent = await sendQuietly(dependencies.emailSender, teamInvitationEmail(message));
  return { outcome: "invited", emailSent };
}

/** An invitation to the facility as a Member, sent by e-mail to someone without an account. */
export interface MemberInvitation {
  readonly email: string;
  /** The facility's name, for the e-mail. */
  readonly facilityName: string;
}

export async function inviteMember(
  tx: FacilityTransaction,
  input: {
    readonly facilityId: string;
    readonly email: string;
    readonly invitedById: string;
    readonly now: Date;
  },
): Promise<MemberInvitation> {
  const key = { facilityId_email: { facilityId: input.facilityId, email: input.email } };
  const waiting = await tx.teamInvitation.findUnique({ where: key, select: { roles: true } });
  const roles: FacilityRoleKind[] =
    waiting === null ? ["MEMBER"] : [...new Set([...waiting.roles, "MEMBER" as const])];
  const invitation = {
    roles,
    invitedById: input.invitedById,
    expiresAt: invitationExpiry(input.now),
  };
  await tx.teamInvitation.upsert({
    where: key,
    create: { email: input.email, ...invitation },
    update: invitation,
  });
  const facility = await tx.facility.findUniqueOrThrow({
    where: { id: input.facilityId },
    select: { name: true },
  });
  return { email: input.email, facilityName: facility.name };
}

/**
 * Sends the e-mail for a Member invitation, in the coordinator's or coach's
 * language. Returns false when it couldn't be sent; the invitation is kept.
 */
export async function sendMemberInvitationEmail(
  dependencies: Pick<TeamDependencies, "emailSender" | "appUrl">,
  invitation: MemberInvitation,
  locale: AppLocale,
): Promise<boolean> {
  return sendQuietly(
    dependencies.emailSender,
    memberInvitationEmail({
      to: invitation.email,
      locale,
      facilityName: invitation.facilityName,
      url: new URL("/sign-up", dependencies.appUrl).toString(),
    }),
  );
}

export async function setTeamRoles(
  db: PrismaClient,
  actor: TeamActor,
  personId: string,
  roles: Iterable<unknown>,
  options: { readonly futureClasses?: FutureClassesChoice; readonly now?: Date } = {},
): Promise<void> {
  if (!uuidPattern.test(personId)) throw new TeamNotFoundError("No such team member.");
  const next = teamRolesFrom(roles);
  const futureClasses = options.futureClasses ?? "ask";
  const now = options.now ?? new Date();

  await withFacility(db, actor.facilityId, async (tx) => {
    await beginTeamChange(tx, actor);
    const current = await teamRolesOf(tx, personId);
    if (current.length === 0) throw new TeamNotFoundError("No such team member.");
    const coordinators = await tx.facilityRole.count({ where: { kind: "COORDINATOR" } });
    const refusal = checkTeamRoleChange({ current, next, coordinators });
    if (refusal !== null) throw new TeamChangeRefusedError(refusal);

    const removed = current.filter((role) => !next.includes(role));
    const added = next.filter((role) => !current.includes(role));
    if (removed.includes("COACH")) {
      if ((await runningGroupsCoachedBy(tx, personId)).length > 0) {
        throw new TeamChangeRefusedError("coaches-groups");
      }
      await releaseEndedGroupCoaching(tx, personId);
      await applyFutureClassesChoice(tx, personId, futureClasses, now);
    }
    if (removed.length > 0) {
      await tx.facilityRole.deleteMany({ where: { personId, kind: { in: removed } } });
    }
    if (added.length > 0) {
      await tx.facilityRole.createMany({ data: added.map((kind) => ({ personId, kind })) });
    }
  });
}

/** Withdraws an invitation: signing up with that address no longer grants anything. */
export async function withdrawInvitation(
  db: PrismaClient,
  actor: TeamActor,
  invitationId: string,
): Promise<void> {
  if (!uuidPattern.test(invitationId)) throw new TeamNotFoundError("No such invitation.");
  await withFacility(db, actor.facilityId, async (tx) => {
    await requireTeamManager(tx, actor);
    const { count } = await tx.teamInvitation.deleteMany({ where: { id: invitationId } });
    if (count === 0) throw new TeamNotFoundError("No such invitation.");
  });
}

/**
 * Starts a change to the team. Changes at one facility wait for each other
 * (a lock on the facility's row), so two coordinators taking each other's
 * rights at the same moment can't leave the facility with none.
 */
/**
 * The not-cancelled classes starting after `now` that the person coaches,
 * with everyone coaching each one. A class of an ended group is cancelled
 * already, so it doesn't count.
 */
async function futureClassesCoachedBy(
  tx: FacilityTransaction,
  personId: string,
  now: Date,
): Promise<{ readonly id: string; readonly coachIds: readonly string[] }[]> {
  const rows = await tx.session.findMany({
    where: { cancelled: false, startsAt: { gt: now }, coaches: { some: { personId } } },
    select: { id: true, coaches: { select: { personId: true } } },
  });
  return rows.map((row) => ({ id: row.id, coachIds: row.coaches.map((coach) => coach.personId) }));
}

/**
 * Takes someone off the future classes they coach, if the coordinator chose
 * that, or asks first (`TeamNeedsAnswerError`) when there are some. Leaves
 * them on the classes when the coordinator chose "keep". Refuses "remove"
 * when one of those classes would be left without a coach.
 */
async function applyFutureClassesChoice(
  tx: FacilityTransaction,
  personId: string,
  choice: FutureClassesChoice,
  now: Date,
): Promise<void> {
  const classes = await futureClassesCoachedBy(tx, personId, now);
  if (classes.length === 0 || choice === "keep") return;
  if (choice === "ask") throw new TeamNeedsAnswerError(classes.length);
  if (classes.some((classItem) => classItem.coachIds.length <= 1)) {
    throw new TeamChangeRefusedError("classes-need-coach");
  }
  await tx.sessionCoach.deleteMany({
    where: { personId, sessionId: { in: classes.map((classItem) => classItem.id) } },
  });
}

async function beginTeamChange(tx: FacilityTransaction, actor: TeamActor): Promise<void> {
  await tx.$queryRaw`select id from facility where id = current_facility_id() for update`;
  await requireTeamManager(tx, actor);
}

async function requireTeamManager(tx: FacilityTransaction, actor: TeamActor): Promise<void> {
  const held = await tx.facilityRole.findMany({
    where: { personId: actor.personId },
    select: { kind: true },
  });
  if (
    !may(
      held.map((role) => role.kind),
      "manageTeam",
    )
  ) {
    throw new FacilityAccessDeniedError("role-not-allowed");
  }
}

async function teamRolesOf(tx: FacilityTransaction, personId: string): Promise<TeamRole[]> {
  const held = await tx.facilityRole.findMany({
    where: { personId, kind: { in: [...teamRoles] } },
    select: { kind: true },
  });
  return teamRolesFrom(held.map((role) => role.kind));
}

/**
 * Sends a team e-mail. A failure doesn't undo the change: the coordinator is
 * told and can send it again by adding the address again. Logged without the
 * address (DESIGN.md → Observability).
 */
async function sendQuietly(sender: EmailSender, message: EmailMessage): Promise<boolean> {
  try {
    await sender.send(message);
    return true;
  } catch (error) {
    console.error(
      `A team e-mail was not sent: ${error instanceof Error ? error.name : "unknown error"}.`,
    );
    return false;
  }
}
