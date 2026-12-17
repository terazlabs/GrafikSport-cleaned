import { daysBetween } from "@/lib/sessions/schedule-views";
import type { LocalDate } from "@/lib/groups/local-date";

const millisecondsPerHour = 3_600_000;

export function noticeDeadline(input: {
  readonly startsAt: Date;
  readonly noticeHours: number;
}): Date {
  return new Date(input.startsAt.getTime() - input.noticeHours * millisecondsPerHour);
}

/**
 * Whether a notice given at `now` is in time: at or before the deadline (the
 * boundary is inclusive, as in notice-timing.ts). The screen says "in time until"
 * the deadline while this holds, and "late, no make-up credit" after it.
 */
export function isInTimeAt(input: { readonly now: Date; readonly deadline: Date }): boolean {
  return input.now.getTime() <= input.deadline.getTime();
}

/** Days from `today` to the last day a credit can be used on: 0 on that day, never negative. */
export function creditDaysLeft(input: {
  readonly today: LocalDate;
  readonly expiresOn: LocalDate;
}): number {
  return Math.max(0, daysBetween(input.today, input.expiresOn));
}

/** A credit is booked straight into a class with a free place, or sent as a request when the class is full. */
export function creditAction(open: number): "book" | "request" {
  return open > 0 ? "book" : "request";
}
