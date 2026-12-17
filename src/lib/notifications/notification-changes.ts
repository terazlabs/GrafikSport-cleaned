import type { LocalizedText } from "@/lib/content/localized-text";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { fromLocalDate, localDateIn, type LocalDate } from "@/lib/groups/local-date";
import type { DeclineReasonCode } from "@/lib/requests/decline-reasons";
import type { TeamRole } from "@/lib/team/team-roles";

import { uniqueRecipients } from "./recipients";
import { queueNotification, queueNotifications } from "./notification-queue";

/** A group's name as the facility wrote it, from the row. */
async function groupName(tx: FacilityTransaction, groupId: string): Promise<LocalizedText> {
  const group = await tx.group.findUniqueOrThrow({
    where: { id: groupId },
    select: { namePl: true, nameEn: true, nameUk: true },
  });
  return { pl: group.namePl, en: group.nameEn, uk: group.nameUk };
}

/** The facility's date today, in its time zone. */
async function todayAt(tx: FacilityTransaction, now: Date): Promise<LocalDate> {
  const facility = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
  return localDateIn(facility.timeZone, now);
}

/** The people on a group's roll from today: members not yet ended, and its coaches. */
async function groupPeople(
  tx: FacilityTransaction,
  groupId: string,
  today: LocalDate,
): Promise<string[]> {
  const members = await tx.groupMembership.findMany({
    where: {
      groupId,
      OR: [{ endsOn: null }, { endsOn: { gt: fromLocalDate(today) } }],
    },
    select: { personId: true },
  });
  const coaches = await tx.groupCoach.findMany({ where: { groupId }, select: { personId: true } });
  return uniqueRecipients(
    members.map((row) => row.personId),
    coaches.map((row) => row.personId),
  );
}

async function sessionPeople(
  tx: FacilityTransaction,
  session: { readonly id: string; readonly groupId: string; readonly localDate: Date },
): Promise<string[]> {
  const members = await tx.groupMembership.findMany({
    where: {
      groupId: session.groupId,
      startsOn: { lte: session.localDate },
      OR: [{ endsOn: null }, { endsOn: { gt: session.localDate } }],
    },
    select: { personId: true },
  });
  const places = await tx.sessionEnrolment.findMany({
    where: { sessionId: session.id, cancelledAt: null },
    select: { personId: true },
  });
  const waiting = await tx.joinRequest.findMany({
    where: { sessionId: session.id, status: "WAITING" },
    select: { personId: true },
  });
  const coaches = await tx.sessionCoach.findMany({
    where: { sessionId: session.id },
    select: { personId: true },
  });
  return uniqueRecipients(
    members.map((row) => row.personId),
    places.map((row) => row.personId),
    waiting.map((row) => row.personId),
    coaches.map((row) => row.personId),
  );
}

export async function notifyJoinRequestAccepted(
  tx: FacilityTransaction,
  input: { readonly groupId: string; readonly personId: string; readonly now: Date },
): Promise<void> {
  await queueNotification(
    tx,
    {
      kind: "JOIN_REQUEST_ACCEPTED",
      personId: input.personId,
      params: { groupName: await groupName(tx, input.groupId) },
    },
    input.now,
  );
}

/**
 * A person's request to join a group was declined, with the coach's reason: a
 * ready-made one (`reasonCode`, its words are written in the person's language
 * when the e-mail is made) or the typed text.
 */
export async function notifyJoinRequestDeclined(
  tx: FacilityTransaction,
  input: {
    readonly groupId: string;
    readonly personId: string;
    readonly reason: string;
    readonly reasonCode?: DeclineReasonCode | null;
    readonly now: Date;
  },
): Promise<void> {
  await queueNotification(
    tx,
    {
      kind: "JOIN_REQUEST_DECLINED",
      personId: input.personId,
      params: {
        groupName: await groupName(tx, input.groupId),
        reason: input.reason,
        ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
      },
    },
    input.now,
  );
}

export async function notifyAddedToGroup(
  tx: FacilityTransaction,
  input: { readonly groupId: string; readonly personId: string; readonly now: Date },
): Promise<void> {
  await queueNotification(
    tx,
    {
      kind: "ADDED_TO_GROUP",
      personId: input.personId,
      params: { groupName: await groupName(tx, input.groupId) },
    },
    input.now,
  );
}

/**
 * A person was given team roles at the facility, as someone who already had
 * an account (team.ts). The facility's name is read when the message is sent.
 */
export async function notifyAddedToTeam(
  tx: FacilityTransaction,
  input: { readonly personId: string; readonly roles: readonly TeamRole[]; readonly now: Date },
): Promise<void> {
  await queueNotification(
    tx,
    { kind: "ADDED_TO_TEAM", personId: input.personId, params: { roles: [...input.roles] } },
    input.now,
  );
}

/**
 * A group's weekly times changed (groups.ts). Called after the change, so the
 * group's name and roll are the ones after it.
 */
export async function notifyGroupTimeChanged(
  tx: FacilityTransaction,
  input: { readonly groupId: string; readonly now: Date },
): Promise<void> {
  const today = await todayAt(tx, input.now);
  const people = await groupPeople(tx, input.groupId, today);
  const name = await groupName(tx, input.groupId);
  await queueNotifications(
    tx,
    people.map((personId) => ({
      kind: "GROUP_TIME_CHANGED" as const,
      personId,
      params: { groupName: name },
    })),
    input.now,
  );
}

export async function notifyGroupEnded(
  tx: FacilityTransaction,
  input: { readonly groupId: string; readonly now: Date },
): Promise<void> {
  const today = await todayAt(tx, input.now);
  const roll = await groupPeople(tx, input.groupId, today);
  const places = await tx.sessionEnrolment.findMany({
    where: {
      cancelledAt: null,
      session: { groupId: input.groupId, cancelled: false, startsAt: { gt: input.now } },
    },
    select: { personId: true },
  });
  const waiting = await tx.joinRequest.findMany({
    where: { groupId: input.groupId, status: "WAITING" },
    select: { personId: true },
  });
  const people = uniqueRecipients(
    roll,
    places.map((row) => row.personId),
    waiting.map((row) => row.personId),
  );
  const name = await groupName(tx, input.groupId);
  await queueNotifications(
    tx,
    people.map((personId) => ({
      kind: "GROUP_ENDED" as const,
      personId,
      params: { groupName: name },
    })),
    input.now,
  );
}

/**
 * A coordinator moved a session (sessions.ts). Called after the move: the
 * list is the one for its new date, and the notice gives the new time and
 * place and the old start.
 */
export async function notifySessionMoved(
  tx: FacilityTransaction,
  input: { readonly sessionId: string; readonly previousStartsAt: Date; readonly now: Date },
): Promise<void> {
  const session = await sessionOf(tx, input.sessionId);
  const people = await sessionPeople(tx, session);
  await queueNotifications(
    tx,
    people.map((personId) => ({
      kind: "SESSION_MOVED" as const,
      personId,
      params: {
        groupName: session.groupName,
        previousStartsAt: input.previousStartsAt.toISOString(),
        startsAt: session.startsAt.toISOString(),
        endsAt: session.endsAt.toISOString(),
        spaceName: session.spaceName,
      },
    })),
    input.now,
  );
}

/**
 * A coordinator cancelled a session (sessions.ts). Called before the change, so
 * the people on it now (members, places, waiting requests and coaches) are told,
 * each once.
 */
export async function notifySessionCancelled(
  tx: FacilityTransaction,
  input: { readonly sessionId: string; readonly now: Date },
): Promise<void> {
  const session = await sessionOf(tx, input.sessionId);
  const people = await sessionPeople(tx, session);
  await queueNotifications(
    tx,
    people.map((personId) => ({
      kind: "SESSION_CANCELLED" as const,
      personId,
      params: {
        groupName: session.groupName,
        startsAt: session.startsAt.toISOString(),
        endsAt: session.endsAt.toISOString(),
      },
    })),
    input.now,
  );
}

export async function notifySessionRequestAccepted(
  tx: FacilityTransaction,
  input: { readonly sessionId: string; readonly personId: string; readonly now: Date },
): Promise<void> {
  const session = await sessionOf(tx, input.sessionId);
  await queueNotification(
    tx,
    {
      kind: "SESSION_REQUEST_ACCEPTED",
      personId: input.personId,
      params: { groupName: session.groupName, startsAt: session.startsAt.toISOString() },
    },
    input.now,
  );
}

/** A coach or coordinator declined a person's request for a place in a session, with the reason. */
export async function notifySessionRequestDeclined(
  tx: FacilityTransaction,
  input: {
    readonly sessionId: string;
    readonly personId: string;
    readonly reason: string;
    readonly reasonCode?: DeclineReasonCode | null;
    readonly now: Date;
  },
): Promise<void> {
  const session = await sessionOf(tx, input.sessionId);
  await queueNotification(
    tx,
    {
      kind: "SESSION_REQUEST_DECLINED",
      personId: input.personId,
      params: {
        groupName: session.groupName,
        startsAt: session.startsAt.toISOString(),
        reason: input.reason,
        ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
      },
    },
    input.now,
  );
}

/** What a session's notices need, read from the row as it is now. */
async function sessionOf(tx: FacilityTransaction, sessionId: string) {
  const row = await tx.session.findUniqueOrThrow({
    where: { id: sessionId },
    select: {
      id: true,
      groupId: true,
      localDate: true,
      startsAt: true,
      endsAt: true,
      group: { select: { namePl: true, nameEn: true, nameUk: true } },
      space: { select: { name: true } },
    },
  });
  return {
    id: row.id,
    groupId: row.groupId,
    localDate: row.localDate,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    groupName: { pl: row.group.namePl, en: row.group.nameEn, uk: row.group.nameUk },
    spaceName: row.space.name,
  };
}
