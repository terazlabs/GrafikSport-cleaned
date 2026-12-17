import type { SessionClockIssue } from "@/generated/prisma/enums";
import { addDays, fromLocalDate, type LocalDate } from "@/lib/groups/local-date";
import { type IsoDayOfWeek, minutesPerDay } from "@/lib/groups/weekly-time";

/** How many days ahead sessions are generated: 8 weeks (task Implementation Notes). */
export const generationWindowDays = 56;

/** A moment for a local clock time, and whether a daylight-saving change got in the way. */
export interface ResolvedClockTime {
  readonly instant: Date;
  readonly issue: SessionClockIssue | null;
}

const wallClockFormats = new Map<string, Intl.DateTimeFormat>();

function wallClockFormat(timeZone: string): Intl.DateTimeFormat {
  let format = wallClockFormats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    wallClockFormats.set(timeZone, format);
  }
  return format;
}

/**
 * What a clock on the wall in `timeZone` shows at `instant`, as minutes
 * since 1970-01-01 00:00 of that clock (so offsets are plain subtraction).
 */
function wallClockMinutes(timeZone: string, instant: number): number {
  const parts = wallClockFormat(timeZone).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value ?? "0");
  return (
    Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute")) / 60_000
  );
}

/** The zone's offset from UTC at `instant`, in minutes (Warsaw: 60 in winter, 120 in summer). */
function offsetMinutes(timeZone: string, instant: number): number {
  return wallClockMinutes(timeZone, instant) - Math.floor(instant / 60_000);
}

/**
 * The moment at which the clock in `timeZone` shows `minute` (after
 * midnight; 1440 is the next midnight) on `date`, with a flag when that
 * clock time doesn't exist or happens twice on that date.
 */
export function resolveLocalTime(
  timeZone: string,
  date: LocalDate,
  minute: number,
): ResolvedClockTime {
  const wanted = fromLocalDate(date).getTime() / 60_000 + minute;
  // Offsets a day either side cover any single daylight-saving change.
  const before = offsetMinutes(timeZone, (wanted - minutesPerDay) * 60_000);
  const after = offsetMinutes(timeZone, (wanted + minutesPerDay) * 60_000);
  const candidates = [...new Set([before, after])]
    .map((offset) => wanted - offset)
    .filter((utcMinute) => wallClockMinutes(timeZone, utcMinute * 60_000) === wanted)
    .sort((a, b) => a - b);

  const [first, second] = candidates;
  if (first === undefined) {
    // In the gap: read with the offset from before the jump, which lands
    // the same distance past the jump as the clock time is into the gap.
    return { instant: new Date((wanted - before) * 60_000), issue: "NONEXISTENT" };
  }
  return { instant: new Date(first * 60_000), issue: second === undefined ? null : "AMBIGUOUS" };
}

/** ISO day of the week of a date: 1 = Monday … 7 = Sunday. */
export function isoDayOf(date: LocalDate): IsoDayOfWeek {
  return (((fromLocalDate(date).getUTCDay() + 6) % 7) + 1) as IsoDayOfWeek;
}

/** The Monday of the week `date` is in. */
export function mondayOf(date: LocalDate): LocalDate {
  return addDays(date, 1 - isoDayOf(date));
}

/** A weekly time, as session generation needs it. */
export interface WeeklyTimeForSessions {
  readonly id: string;
  readonly dayOfWeek: IsoDayOfWeek;
  readonly startMinute: number;
  readonly durationMinutes: number;
  readonly spaceId: string;
}

/** Where and when one weekly time's session in one week should be. */
export interface PlannedSession {
  readonly weeklyTimeId: string;
  /** Monday of its week: with the weekly time, what identifies the session. */
  readonly weekOf: LocalDate;
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly spaceId: string;
  readonly clockIssue: SessionClockIssue | null;
}

/**
 * The session of `time` on `date` (which falls on its day of the week). It
 * ends at the end clock time; a session whose start or end clock time is
 * caught by a daylight-saving change is flagged.
 */
export function plannedSession(
  timeZone: string,
  time: WeeklyTimeForSessions,
  date: LocalDate,
): PlannedSession {
  const start = resolveLocalTime(timeZone, date, time.startMinute);
  const end = resolveLocalTime(timeZone, date, time.startMinute + time.durationMinutes);
  // A class inside the gap (02:10–02:40 on spring-forward night) would end
  // when it starts; keep its length instead.
  const endsAt =
    end.instant > start.instant
      ? end.instant
      : new Date(start.instant.getTime() + time.durationMinutes * 60_000);
  return {
    weeklyTimeId: time.id,
    weekOf: mondayOf(date),
    localDate: date,
    startsAt: start.instant,
    endsAt,
    spaceId: time.spaceId,
    clockIssue: start.issue ?? end.issue,
  };
}

/**
 * Every session the weekly times give from `today` for the window
 * (`generationWindowDays`, from `today` to the day before `today` + window),
 * that hasn't started at `now`. By start, then weekly time.
 */
export function plannedSessions(
  timeZone: string,
  times: readonly WeeklyTimeForSessions[],
  today: LocalDate,
  now: Date,
  windowDays: number = generationWindowDays,
): PlannedSession[] {
  const planned: PlannedSession[] = [];
  for (let day = 0; day < windowDays; day += 1) {
    const date = addDays(today, day);
    const isoDay = isoDayOf(date);
    for (const time of times) {
      if (time.dayOfWeek !== isoDay) continue;
      const session = plannedSession(timeZone, time, date);
      if (session.startsAt > now) planned.push(session);
    }
  }
  return planned.sort(
    (a, b) =>
      a.startsAt.getTime() - b.startsAt.getTime() || a.weeklyTimeId.localeCompare(b.weeklyTimeId),
  );
}

/** The local clock time (minutes after midnight) of `instant` in `timeZone`. */
export function localMinuteOf(timeZone: string, instant: Date): number {
  const minutes = wallClockMinutes(timeZone, instant.getTime());
  return ((minutes % minutesPerDay) + minutesPerDay) % minutesPerDay;
}
