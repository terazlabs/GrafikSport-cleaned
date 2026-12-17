import { isLocalDate, type LocalDate } from "@/lib/groups/local-date";
import { isValidSlot } from "@/lib/groups/weekly-time";

import { isoDayOf, resolveLocalTime } from "./session-times";

/** Why a session change was refused; nothing is changed. */
export type SessionProblem =
  | "notFound"
  /** It was cancelled: nothing about it can change any more. */
  | "cancelled"
  /** It has started (or is over): it can't be changed. */
  | "started"
  /** Its group has ended. */
  | "groupEnded"
  /** Not a real date, a start and end on one day, or an end before the start. */
  | "timeInvalid"
  /** The new time is not after now. */
  | "timeInPast"
  /** The clock time doesn't exist or happens twice on that date (daylight saving). */
  | "timeOnClockChange"
  /** Not one of the facility's active spaces. */
  | "spaceInvalid"
  /** The space has another session at an overlapping time. */
  | "spaceTaken"
  | "coachRequired"
  /** Someone chosen doesn't hold the Coach role at the facility. */
  | "coachInvalid"
  /** A coach has another session at an overlapping time. */
  | "coachTaken"
  /** Not a whole number from 1 to `maxCapacity`. */
  | "capacityInvalid"
  /** Below the number of people on the session's list. */
  | "capacityBelowList"
  /** Making the coaches permanent for the group: the group can't be saved as it is. */
  | "groupChangeRefused"
  /** A move that would take someone off the list: their membership doesn't cover the new date. */
  | "listChanged";

/** Thrown when a change breaks a rule; nothing is changed. */
export class SessionChangeError extends Error {
  override readonly name = "SessionChangeError";
  readonly problems: readonly SessionProblem[];

  constructor(problems: readonly SessionProblem[]) {
    super(`The session was not changed: ${problems.join(", ")}.`);
    this.problems = problems;
  }
}

/** The most places a session can have: the same limit as a group's. */
export const maxCapacity = 500;

/** A session's time and place, and who coaches it, for double-booking checks. */
export interface Booking {
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly spaceId: string;
  readonly coachIds: readonly string[];
}

/** Another session that isn't cancelled, which a booking mustn't overlap. */
export interface OtherBooking extends Booking {
  readonly id: string;
}

function overlaps(a: Booking, b: Booking): boolean {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

/**
 * What a booking would double-book among `others`: its space, a coach, both
 * or nothing (PRINCIPLES.md constraint 1). The same rule as the database's
 * exclusion constraints, checked first to give a clear message; the
 * constraints still decide when two changes race.
 */
export function bookingConflicts(
  booking: Booking,
  others: readonly OtherBooking[],
): ("spaceTaken" | "coachTaken")[] {
  const problems = new Set<"spaceTaken" | "coachTaken">();
  for (const other of others) {
    if (!overlaps(booking, other)) continue;
    if (other.spaceId === booking.spaceId) problems.add("spaceTaken");
    if (other.coachIds.some((id) => booking.coachIds.includes(id))) problems.add("coachTaken");
  }
  return [...problems].sort();
}

/** A session's state, as the change rules need it. */
export interface SessionState {
  readonly startsAt: Date;
  readonly cancelled: boolean;
  readonly groupEnded: boolean;
}

/** Whether a session can still be changed at `now`; the problem if not. */
export function changeableProblem(session: SessionState, now: Date): SessionProblem | null {
  if (session.cancelled) return "cancelled";
  if (session.groupEnded) return "groupEnded";
  if (session.startsAt <= now) return "started";
  return null;
}

/** Where a coordinator wants to move a session: a local date and clock times. */
export interface MoveDraft {
  readonly date: LocalDate;
  readonly startMinute: number;
  readonly durationMinutes: number;
  readonly spaceId: string;
}

/** Where a moved session would be, if the move can be made. */
export interface MoveTarget {
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly spaceId: string;
}

/**
 * The moments a move gives, or the problems with it: a real time on one day
 * that exists exactly once on the facility's clock (a coordinator picking a
 * time is asked to pick one that isn't on a daylight-saving change), after
 * `now`, in an active space.
 */
export function checkMove(
  draft: MoveDraft,
  context: {
    readonly timeZone: string;
    readonly now: Date;
    readonly choosableSpaceIds: readonly string[];
  },
): { readonly target: MoveTarget } | { readonly problems: SessionProblem[] } {
  const problems: SessionProblem[] = [];
  if (!context.choosableSpaceIds.includes(draft.spaceId)) problems.push("spaceInvalid");
  if (!isLocalDate(draft.date)) return { problems: ["timeInvalid", ...problems] };
  const slot = {
    dayOfWeek: isoDayOf(draft.date),
    startMinute: draft.startMinute,
    durationMinutes: draft.durationMinutes,
  };
  if (!isValidSlot(slot)) return { problems: ["timeInvalid", ...problems] };

  const start = resolveLocalTime(context.timeZone, draft.date, draft.startMinute);
  const end = resolveLocalTime(
    context.timeZone,
    draft.date,
    draft.startMinute + draft.durationMinutes,
  );
  if (start.issue !== null || end.issue !== null) problems.unshift("timeOnClockChange");
  else if (start.instant <= context.now) problems.unshift("timeInPast");
  if (problems.length > 0) return { problems };
  return {
    target: {
      localDate: draft.date,
      startsAt: start.instant,
      endsAt: end.instant,
      spaceId: draft.spaceId,
    },
  };
}

export function checkCapacity(capacity: number, onList: number): SessionProblem[] {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > maxCapacity) {
    return ["capacityInvalid"];
  }
  return capacity < onList ? ["capacityBelowList"] : [];
}

export function checkCoaches(
  coachIds: readonly string[],
  facilityCoachIds: readonly string[],
): SessionProblem[] {
  if (coachIds.length === 0) return ["coachRequired"];
  return coachIds.every((id) => facilityCoachIds.includes(id)) ? [] : ["coachInvalid"];
}
