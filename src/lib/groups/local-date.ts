/** A calendar date, "YYYY-MM-DD". */
export type LocalDate = string;

const localDatePattern = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Whether `value` is a real calendar date written "YYYY-MM-DD". */
export function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== "string" || !localDatePattern.test(value)) return false;
  return toLocalDate(fromLocalDate(value)) === value;
}

/** The date it is at `moment` in `timeZone` (an IANA name). */
export function localDateIn(timeZone: string, moment: Date): LocalDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(moment);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The date `days` days after (or, if negative, before) `date`. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const moment = fromLocalDate(date);
  moment.setUTCDate(moment.getUTCDate() + days);
  return toLocalDate(moment);
}

/** A `date` column's value as Prisma returns it (UTC midnight) to a LocalDate. */
export function toLocalDate(value: Date): LocalDate {
  return value.toISOString().slice(0, 10);
}

/** A LocalDate as Prisma writes a `date` column: UTC midnight of that date. */
export function fromLocalDate(date: LocalDate): Date {
  return new Date(`${date}T00:00:00.000Z`);
}
