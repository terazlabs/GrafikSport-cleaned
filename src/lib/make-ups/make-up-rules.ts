import type { MakeUpCreditStatus } from "@/generated/prisma/enums";
import { noticeTiming } from "@/lib/absences/notice-timing";
import { addDays, type LocalDate } from "@/lib/groups/local-date";

/**
 * Why a make-up step was refused. `notAllowed` and `notFound` are refusals of the
 * person (shown as "not found"); the others have a message to show.
 */
export type MakeUpProblem =
  | "notFound"
  | "notAllowed"
  | "creditUsed"
  | "creditExpired"
  | "sessionCancelled"
  | "sessionStarted"
  | "groupEnded"
  | "alreadyOnList"
  | "notBooked"
  | "notLate"
  | "alreadyGranted"
  | "noticeWithdrawn";

/** A calendar month, "YYYY-MM". */
export type Month = string;

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Whether `value` is a month written "YYYY-MM". */
export function isMonth(value: unknown): value is Month {
  return typeof value === "string" && monthPattern.test(value);
}

/** The month a local date falls in. */
export function monthOf(date: LocalDate): Month {
  return date.slice(0, 7);
}

/** The first local date of `month` and the first of the next month (the end is not in the month). */
export function monthBounds(month: Month): { readonly from: LocalDate; readonly until: LocalDate } {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  const nextYear = monthNumber === 12 ? year + 1 : year;
  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;
  return {
    from: `${month}-01`,
    until: `${String(nextYear)}-${String(nextMonth).padStart(2, "0")}-01`,
  };
}

/** How many of these local dates fall in `month`. */
export function countInMonth(dates: readonly LocalDate[], month: Month): number {
  const { from, until } = monthBounds(month);
  return dates.filter((date) => date >= from && date < until).length;
}

export function expiryOf(missedOn: LocalDate, validityDays: number): LocalDate {
  return addDays(missedOn, validityDays);
}

/**
 * Whether a make-up class taking place on `classDate` (its local date at the
 * facility) is within the credit's validity. The class must start on or before
 * the expiry date; the day after is refused.
 */
export function withinValidity(classDate: LocalDate, expiresOn: LocalDate): boolean {
  return classDate <= expiresOn;
}

/** Whether a credit is spent: booked (a place or a waiting request) or used. */
export function isSpent(status: MakeUpCreditStatus): boolean {
  return status === "BOOKED" || status === "USED";
}

export interface MakeUpBookingFacts {
  readonly mayBook: boolean;
  readonly creditStatus: MakeUpCreditStatus;
  /** The credit is already booked into this very session. */
  readonly bookedHere: boolean;
  readonly expired: boolean;
  readonly sessionCancelled: boolean;
  readonly sessionStarted: boolean;
  readonly groupEnded: boolean;
  /** A group membership covers the session: the holder already has a place in it. */
  readonly onList: boolean;
  /** The holder already has an active place in the session (a drop-in or a make-up). */
  readonly alreadyBooked: boolean;
  /** The holder already has a waiting request for the session. */
  readonly alreadyWaiting: boolean;
  /** Places still free (negative when the session is over capacity). */
  readonly openPlaces: number;
}

export type MakeUpBookingDecision =
  | { readonly kind: "place" }
  | { readonly kind: "request" }
  | { readonly kind: "already"; readonly as: "place" | "request" }
  | { readonly kind: "refused"; readonly problem: MakeUpProblem };

export function decideMakeUpBooking(facts: MakeUpBookingFacts): MakeUpBookingDecision {
  if (!facts.mayBook) return { kind: "refused", problem: "notAllowed" };
  if (facts.bookedHere) {
    return { kind: "already", as: facts.alreadyWaiting ? "request" : "place" };
  }
  if (facts.creditStatus !== "UNUSED") return { kind: "refused", problem: "creditUsed" };
  if (facts.sessionCancelled) return { kind: "refused", problem: "sessionCancelled" };
  if (facts.sessionStarted) return { kind: "refused", problem: "sessionStarted" };
  if (facts.groupEnded) return { kind: "refused", problem: "groupEnded" };
  if (facts.expired) return { kind: "refused", problem: "creditExpired" };
  if (facts.onList) return { kind: "refused", problem: "alreadyOnList" };
  if (facts.alreadyBooked) return { kind: "already", as: "place" };
  if (facts.alreadyWaiting) return { kind: "already", as: "request" };
  return facts.openPlaces > 0 ? { kind: "place" } : { kind: "request" };
}

export function cancelOutcome(input: {
  readonly now: Date;
  readonly startsAt: Date;
  readonly noticeHours: number;
}): "returned" | "used" {
  return noticeTiming({
    givenAt: input.now,
    startsAt: input.startsAt,
    noticeHours: input.noticeHours,
  }) === "inTime"
    ? "returned"
    : "used";
}

/** What a coach's or coordinator's grant of a credit for a late notice needs to know. */
export interface LateGrantFacts {
  /** The person may act as coach of the session's group (its coach, or a coordinator). */
  readonly manages: boolean;
  readonly noticeActive: boolean;
  readonly inTime: boolean;
  readonly alreadyGranted: boolean;
  readonly sessionCancelled: boolean;
}

export function decideLateGrant(
  facts: LateGrantFacts,
): { readonly kind: "allowed" } | { readonly kind: "refused"; readonly problem: MakeUpProblem } {
  if (!facts.manages) return { kind: "refused", problem: "notAllowed" };
  if (!facts.noticeActive) return { kind: "refused", problem: "noticeWithdrawn" };
  if (facts.sessionCancelled) return { kind: "refused", problem: "sessionCancelled" };
  if (facts.inTime) return { kind: "refused", problem: "notLate" };
  if (facts.alreadyGranted) return { kind: "refused", problem: "alreadyGranted" };
  return { kind: "allowed" };
}
