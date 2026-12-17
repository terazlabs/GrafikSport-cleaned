import type { Prisma } from "@/generated/prisma/client";
import type { MakeUpCreditSource, MakeUpCreditStatus } from "@/generated/prisma/enums";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { fromLocalDate, type LocalDate, localDateIn, toLocalDate } from "@/lib/groups/local-date";
import { type FacilityActor, mayActAsCoach } from "@/lib/team/permissions";

import { expiryOf, type Month, monthBounds } from "./make-up-rules";

const creditIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `value` could be a credit id (checked before it reaches a uuid column). */
export function isCreditId(value: string): boolean {
  return creditIdPattern.test(value);
}

/** A credit as the booking and absence rules need it. */
export interface CreditRow {
  readonly id: string;
  readonly personId: string;
  readonly status: MakeUpCreditStatus;
  readonly missedOn: LocalDate;
  readonly expiresOn: LocalDate;
  readonly bookedSessionId: string | null;
  readonly absenceNoticeId: string | null;
}

/** Locks the credit row until the transaction ends and reads it; null if it isn't at the facility. */
export async function lockCredit(
  tx: FacilityTransaction,
  creditId: string,
): Promise<CreditRow | null> {
  if (!isCreditId(creditId)) return null;
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    select id from make_up_credit where id = ${creditId}::uuid for update`;
  if (locked === undefined) return null;
  const row = await tx.makeUpCredit.findUniqueOrThrow({
    where: { id: creditId },
    select: {
      id: true,
      personId: true,
      status: true,
      missedOn: true,
      expiresOn: true,
      bookedSessionId: true,
      absenceNoticeId: true,
    },
  });
  return {
    id: row.id,
    personId: row.personId,
    status: row.status,
    missedOn: toLocalDate(row.missedOn),
    expiresOn: toLocalDate(row.expiresOn),
    bookedSessionId: row.bookedSessionId,
    absenceNoticeId: row.absenceNoticeId,
  };
}

/**
 * The credit an absence notice gave, locked; null if the notice gave none. The
 * caller holds the notice's session lock, which every change of a notice and of
 * its credit's issue also takes, so the credit can't appear or go under it.
 */
export async function creditOfNotice(
  tx: FacilityTransaction,
  noticeId: string,
): Promise<CreditRow | null> {
  const found = await tx.makeUpCredit.findFirst({
    where: { absenceNoticeId: noticeId },
    select: { id: true },
  });
  return found === null ? null : lockCredit(tx, found.id);
}

export async function issueCredit(
  tx: FacilityTransaction,
  input: {
    readonly personId: string;
    readonly source: MakeUpCreditSource;
    readonly absenceNoticeId: string | null;
    readonly missedSessionId: string;
    readonly missedOn: LocalDate;
    readonly validityDays: number;
    readonly now: Date;
  },
): Promise<void> {
  await tx.makeUpCredit.create({
    data: {
      personId: input.personId,
      source: input.source,
      absenceNoticeId: input.absenceNoticeId,
      missedSessionId: input.missedSessionId,
      missedOn: fromLocalDate(input.missedOn),
      expiresOn: fromLocalDate(expiryOf(input.missedOn, input.validityDays)),
      createdAt: input.now,
      updatedAt: input.now,
    },
  });
}

/*
 * The credit transitions. A credit's status changes only in the functions below,
 * and each one names the status it starts from:
 *
 *   markBooked      UNUSED  -> BOOKED   (a place, or a waiting request for one)
 *   returnCredits   BOOKED  -> UNUSED   (the booking ended without using the credit)
 *   markUsed        BOOKED  -> USED     (the booking ended and the credit is spent)
 *   withdrawCredit  UNUSED  -> WITHDRAWN (the notice it came from was withdrawn)
 *
 * The batch ones leave a credit alone when it isn't in the status they start
 * from, so an ending that already happened does nothing. `markBooked` is the one
 * exception: the booking checks the credit is UNUSED under its lock first, so
 * finding it otherwise is a bug, and throwing undoes the transaction.
 */

/** The booking fields a credit loses when its booking ends. */
const unbooked = { bookedSessionId: null, bookedAt: null } as const;

/** Marks a credit booked into a session (a place or a waiting request). The caller holds its lock. */
export async function markBooked(
  tx: FacilityTransaction,
  input: { readonly creditId: string; readonly sessionId: string; readonly now: Date },
): Promise<void> {
  const { count } = await tx.makeUpCredit.updateMany({
    where: { id: input.creditId, status: "UNUSED" },
    data: { status: "BOOKED", bookedSessionId: input.sessionId, bookedAt: input.now },
  });
  if (count !== 1) throw new Error(`make-up credit ${input.creditId} is not unused`);
}

/**
 * Gives back the credits that are booked (not used): they are unused again, and
 * valid until their own expiry date. A credit that isn't booked is left alone.
 */
export async function returnCredits(
  tx: FacilityTransaction,
  creditIds: readonly string[],
): Promise<void> {
  if (creditIds.length === 0) return;
  await backToUnused(tx, { id: { in: [...creditIds] } });
}

/**
 * Gives back the credits booked into any of these sessions, whatever booked them:
 * a cancelled class releases its make-up places this way. Its waiting requests
 * release their credits through request-ending.ts.
 */
export async function returnCreditsBookedInto(
  tx: FacilityTransaction,
  sessionIds: readonly string[],
): Promise<void> {
  if (sessionIds.length === 0) return;
  await backToUnused(tx, { bookedSessionId: { in: [...sessionIds] } });
}

/** BOOKED -> UNUSED for the booked credits that match `where`. */
async function backToUnused(
  tx: FacilityTransaction,
  where: Prisma.MakeUpCreditWhereInput,
): Promise<void> {
  await tx.makeUpCredit.updateMany({
    where: { ...where, status: "BOOKED" },
    data: { status: "UNUSED", ...unbooked },
  });
}

/**
 * Uses booked credits: their make-up was cancelled after the deadline, or the
 * person was given a place by their membership instead. The place rows keep
 * which credit they named.
 */
export async function markUsed(
  tx: FacilityTransaction,
  creditIds: readonly string[],
  now: Date,
): Promise<void> {
  if (creditIds.length === 0) return;
  await tx.makeUpCredit.updateMany({
    where: { id: { in: [...creditIds] }, status: "BOOKED" },
    data: { status: "USED", usedAt: now, ...unbooked },
  });
}

/** Removes an unused credit with its notice. A credit that is booked or used isn't touched. */
export async function withdrawCredit(
  tx: FacilityTransaction,
  input: { readonly creditId: string; readonly now: Date },
): Promise<void> {
  await tx.makeUpCredit.updateMany({
    where: { id: input.creditId, status: "UNUSED" },
    data: { status: "WITHDRAWN", withdrawnAt: input.now },
  });
}

/** The credits held by requests that match `where`, before those requests change. */
export async function creditIdsOfRequests(
  tx: FacilityTransaction,
  where: Prisma.JoinRequestWhereInput,
): Promise<string[]> {
  const requests = await tx.joinRequest.findMany({
    where: { ...where, makeUpCreditId: { not: null } },
    select: { makeUpCreditId: true },
  });
  return requests.map((request) => request.makeUpCreditId).filter(isPresent);
}

/** Keeps the ids that are there; the queries above only return rows that have one. */
function isPresent(value: string | null): value is string {
  return value !== null;
}

/** One unused credit, as a person sees it: when it was missed and when it expires. */
export interface CreditLine {
  readonly id: string;
  readonly missedOn: LocalDate;
  readonly expiresOn: LocalDate;
}

/** A person's absences and unused credits for one calendar month (by the missed class's date). */
export interface MemberMakeUps {
  readonly month: Month;
  /** Active absence notices for classes of the month that were not cancelled. */
  readonly absences: number;
  /** Unused credits for classes of the month that have not expired today. */
  readonly unusedCredits: readonly CreditLine[];
}

export async function memberMakeUps(
  tx: FacilityTransaction,
  input: {
    readonly personId: string;
    readonly actor: FacilityActor;
    readonly month: Month;
    readonly now: Date;
  },
): Promise<MemberMakeUps | null> {
  const facility = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
  const today = localDateIn(facility.timeZone, input.now);
  const memberships = await tx.groupMembership.findMany({
    where: {
      personId: input.personId,
      OR: [{ endsOn: null }, { endsOn: { gt: fromLocalDate(today) } }],
    },
    select: { groupId: true },
  });
  const groupIds = [...new Set(memberships.map((membership) => membership.groupId))];
  const coaches = await tx.groupCoach.findMany({
    where: { groupId: { in: groupIds } },
    select: { groupId: true, personId: true },
  });
  const visible =
    input.actor.personId === input.personId ||
    groupIds.some((groupId) =>
      mayActAsCoach(
        input.actor,
        coaches.filter((coach) => coach.groupId === groupId).map((coach) => coach.personId),
      ),
    ) ||
    input.actor.roles.includes("COORDINATOR");
  if (!visible) return null;

  const { from, until } = monthBounds(input.month);
  const monthFrom = fromLocalDate(from);
  const monthUntil = fromLocalDate(until);
  const absences = await tx.absenceNotice.count({
    where: {
      personId: input.personId,
      status: "ACTIVE",
      session: { is: { cancelled: false, localDate: { gte: monthFrom, lt: monthUntil } } },
    },
  });
  const credits = await tx.makeUpCredit.findMany({
    where: {
      personId: input.personId,
      status: "UNUSED",
      expiresOn: { gte: fromLocalDate(today) },
      missedOn: { gte: monthFrom, lt: monthUntil },
    },
    orderBy: [{ missedOn: "asc" }, { id: "asc" }],
    select: { id: true, missedOn: true, expiresOn: true },
  });
  return {
    month: input.month,
    absences,
    unusedCredits: credits.map((credit) => ({
      id: credit.id,
      missedOn: toLocalDate(credit.missedOn),
      expiresOn: toLocalDate(credit.expiresOn),
    })),
  };
}
