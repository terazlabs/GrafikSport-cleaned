/** ISO day of the week: 1 = Monday … 7 = Sunday. */
export type IsoDayOfWeek = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const isoDaysOfWeek: readonly IsoDayOfWeek[] = [1, 2, 3, 4, 5, 6, 7];

export const minutesPerDay = 24 * 60;

/** When a group meets each week, in local clock time. */
export interface WeeklySlot {
  readonly dayOfWeek: IsoDayOfWeek;
  /** Minutes after local midnight: 18:00 is 1080. */
  readonly startMinute: number;
  /** Length in minutes; the class ends by midnight of the same day. */
  readonly durationMinutes: number;
}

/** The message catalogs' key for a day: "1" for Monday … "7" for Sunday. */
export function dayKey(day: IsoDayOfWeek): `${IsoDayOfWeek}` {
  return String(day) as `${IsoDayOfWeek}`;
}

export function isIsoDayOfWeek(value: unknown): value is IsoDayOfWeek {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 7;
}

/** Whether a slot keeps the limits the database checks. */
export function isValidSlot(slot: WeeklySlot): boolean {
  return (
    isIsoDayOfWeek(slot.dayOfWeek) &&
    Number.isInteger(slot.startMinute) &&
    Number.isInteger(slot.durationMinutes) &&
    slot.startMinute >= 0 &&
    slot.startMinute < minutesPerDay &&
    slot.durationMinutes >= 1 &&
    slot.startMinute + slot.durationMinutes <= minutesPerDay
  );
}

const clockPattern = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/;

/**
 * Minutes after midnight for a clock time as a time input sends it ("18:00",
 * or "18:00:00"), or null for anything else.
 */
export function parseClockTime(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = clockPattern.exec(value.trim());
  if (match === null) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** "18:00" for 1080; 1440 (the end of the day) is "24:00". */
export function formatClockTime(minute: number): string {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * The slot's length from a start and an end clock time, or null when the end
 * isn't after the start. An end of "00:00" means midnight at the end of the
 * day, so a class can run until midnight but not past it.
 */
export function durationBetween(startMinute: number, endMinute: number): number | null {
  const end = endMinute === 0 ? minutesPerDay : endMinute;
  return end > startMinute ? end - startMinute : null;
}

/** When the slot ends, in minutes after midnight (up to 1440). */
export function endMinuteOf(slot: WeeklySlot): number {
  return slot.startMinute + slot.durationMinutes;
}

/** Whether two slots meet on the same day at overlapping times (touching is fine). */
export function slotsOverlap(a: WeeklySlot, b: WeeklySlot): boolean {
  return (
    a.dayOfWeek === b.dayOfWeek && a.startMinute < endMinuteOf(b) && b.startMinute < endMinuteOf(a)
  );
}

/** Orders slots through the week: by day, then by start. */
export function compareSlots(a: WeeklySlot, b: WeeklySlot): number {
  return a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute;
}
