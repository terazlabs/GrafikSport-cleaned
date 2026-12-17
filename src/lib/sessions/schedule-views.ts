import { addDays, fromLocalDate, type LocalDate } from "@/lib/groups/local-date";

import { mondayOf } from "./session-times";

export const scheduleViews = ["day", "week", "month"] as const;
export type ScheduleView = (typeof scheduleViews)[number];

/** The view for a value from the address bar; the week view when it is none of them. */
export function parseScheduleView(value: unknown): ScheduleView {
  return scheduleViews.find((view) => view === value) ?? "week";
}

const millisecondsPerDay = 86_400_000;
const minutesPerHour = 60;
const minutesPerDay = 24 * minutesPerHour;

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round(
    (fromLocalDate(to).getTime() - fromLocalDate(from).getTime()) / millisecondsPerDay,
  );
}

/** The first day of the month `date` is in. */
export function firstOfMonth(date: LocalDate): LocalDate {
  return `${date.slice(0, 8)}01`;
}

/** The first day of the month `months` after (or before, if negative) the month of `date`. */
export function shiftMonth(date: LocalDate, months: number): LocalDate {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const index = year * 12 + (month - 1) + months;
  const shiftedYear = Math.floor(index / 12);
  const shiftedMonth = (index % 12) + 1;
  return `${String(shiftedYear).padStart(4, "0")}-${String(shiftedMonth).padStart(2, "0")}-01`;
}

/** The days a view shows: `days` days from `from`. */
export interface SchedulePeriod {
  readonly from: LocalDate;
  readonly days: number;
}

/**
 * The period a view shows around `date`: that day; the week it is in (Monday
 * to Sunday); or the weeks that cover its month, from the Monday on or before
 * its first day to the Sunday on or after its last, so every cell is a day.
 */
export function schedulePeriod(view: ScheduleView, date: LocalDate): SchedulePeriod {
  if (view === "day") return { from: date, days: 1 };
  if (view === "week") return { from: mondayOf(date), days: 7 };
  const first = firstOfMonth(date);
  const from = mondayOf(first);
  const lastDay = addDays(shiftMonth(first, 1), -1);
  const weeks = Math.ceil((daysBetween(from, lastDay) + 1) / 7);
  return { from, days: weeks * 7 };
}

/** The month's days in rows of seven, Monday first, as the month view draws them. */
export function monthWeeks(date: LocalDate): LocalDate[][] {
  const { from, days } = schedulePeriod("month", date);
  const dates = Array.from({ length: days }, (_, index) => addDays(from, index));
  const weeks: LocalDate[][] = [];
  for (let start = 0; start < dates.length; start += 7) {
    weeks.push(dates.slice(start, start + 7));
  }
  return weeks;
}

/** Whether `day` is in the month of `date`. */
export function inSameMonth(day: LocalDate, date: LocalDate): boolean {
  return day.slice(0, 7) === date.slice(0, 7);
}

/** The filters a person chose; null means "any". */
export interface ScheduleFilters {
  readonly coachId: string | null;
  readonly spaceId: string | null;
  readonly levelId: string | null;
}

export const noFilters: ScheduleFilters = { coachId: null, spaceId: null, levelId: null };

/** What a filter looks at in a session: its coaches, space and level. */
export interface FilterableSession {
  readonly coaches: readonly { readonly personId: string }[];
  readonly spaceId: string;
  readonly levelId: string;
}

/**
 * Whether a session is shown under the filters: a chosen coach, space and
 * level must each match the session.
 */
export function matchesFilters(session: FilterableSession, filters: ScheduleFilters): boolean {
  if (filters.coachId !== null && !session.coaches.some((c) => c.personId === filters.coachId)) {
    return false;
  }
  if (filters.spaceId !== null && session.spaceId !== filters.spaceId) return false;
  return filters.levelId === null || session.levelId === filters.levelId;
}

/**
 * A problem a session has, shown in every view with words as well as colour
 * (DESIGN.md → Visual Design). A cancelled session has none.
 */
export type ProblemMarker = "noCoach" | "overLimit" | "full" | "waitingRequests" | "lateAbsence";

/** What the problem markers look at. */
export interface MarkerFacts {
  readonly cancelled: boolean;
  readonly coachCount: number;
  readonly onList: number;
  readonly capacity: number;
  /** Requests to join its group waiting for a decision. */
  readonly waitingRequests: number;
  /** Active absence notices given after the deadline: they free no place. */
  readonly lateAbsences: number;
}

/**
 * The problems of one session, in the order they are shown: no coach; over
 * the limit, or full (exactly at capacity); requests to join waiting for a
 * decision; late absence notices. Empty for a cancelled session.
 */
export function problemMarkers(facts: MarkerFacts): ProblemMarker[] {
  if (facts.cancelled) return [];
  const markers: ProblemMarker[] = [];
  if (facts.coachCount === 0) markers.push("noCoach");
  if (facts.onList > facts.capacity) markers.push("overLimit");
  else if (facts.onList === facts.capacity) markers.push("full");
  if (facts.waitingRequests > 0) markers.push("waitingRequests");
  if (facts.lateAbsences > 0) markers.push("lateAbsence");
  return markers;
}

/** What a scheduled session's problem markers read: its coaches, places and requests. */
export interface ProblemSession {
  readonly cancelled: boolean;
  readonly coaches: readonly { readonly personId: string }[];
  readonly onList: number;
  readonly capacity: number;
  readonly waitingRequests: number;
  readonly lateAbsences: number;
}

/** The problem markers of a session the schedule shows. */
export function sessionProblems(session: ProblemSession): ProblemMarker[] {
  return problemMarkers({
    cancelled: session.cancelled,
    coachCount: session.coaches.length,
    onList: session.onList,
    capacity: session.capacity,
    waitingRequests: session.waitingRequests,
    lateAbsences: session.lateAbsences,
  });
}

/** What a day's cell in the month view counts. */
export interface DayTally {
  /** Every session on the day, cancelled ones too. */
  readonly sessions: number;
  readonly cancelled: number;
  /** Sessions with at least one problem marker. */
  readonly needAttention: number;
}

export function tallyByDate(
  sessions: readonly (ProblemSession & { readonly localDate: LocalDate })[],
): Map<LocalDate, DayTally> {
  const tallies = new Map<LocalDate, DayTally>();
  for (const session of sessions) {
    const current = tallies.get(session.localDate) ?? {
      sessions: 0,
      cancelled: 0,
      needAttention: 0,
    };
    tallies.set(session.localDate, {
      sessions: current.sessions + 1,
      cancelled: current.cancelled + (session.cancelled ? 1 : 0),
      needAttention: current.needAttention + (sessionProblems(session).length > 0 ? 1 : 0),
    });
  }
  return tallies;
}

/** A span of a day in minutes after midnight, its end exclusive. */
export interface DaySpan {
  readonly startMinute: number;
  readonly endMinute: number;
}

/** The hours the day view draws: whole hours, the last one exclusive. */
export interface DayRange {
  readonly firstHour: number;
  readonly lastHour: number;
}

/** The day view starts no later than 08:00 and ends no earlier than 21:00. */
export const dayViewHours = { earliest: 8, latest: 21 } as const;

/** A span's end in minutes; an end at or before its start is midnight (a class ends by midnight). */
function endOf(span: DaySpan): number {
  return span.endMinute <= span.startMinute ? minutesPerDay : span.endMinute;
}

/** The whole hours a day's spans need, never narrower than the day view's hours. */
export function dayRange(spans: readonly DaySpan[]): DayRange {
  const firstHour = Math.min(
    dayViewHours.earliest,
    ...spans.map((span) => Math.floor(span.startMinute / minutesPerHour)),
  );
  const lastHour = Math.max(
    dayViewHours.latest,
    ...spans.map((span) => Math.ceil(endOf(span) / minutesPerHour)),
  );
  const first = Math.max(0, Math.min(23, firstHour));
  return { firstHour: first, lastHour: Math.min(24, Math.max(first + 1, lastHour)) };
}

/** Where a block sits in the day view: its top and height, in hours from the range's first hour. */
export interface BlockSpan {
  readonly top: number;
  readonly height: number;
}

/** A span's block in the day view. */
export function blockSpan(span: DaySpan, range: DayRange): BlockSpan {
  return {
    top: (span.startMinute - range.firstHour * minutesPerHour) / minutesPerHour,
    height: (endOf(span) - span.startMinute) / minutesPerHour,
  };
}
