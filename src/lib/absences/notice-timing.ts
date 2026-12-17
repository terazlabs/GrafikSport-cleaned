export type NoticeTiming = "inTime" | "late";

const millisecondsPerHour = 3_600_000;

/**
 * "inTime" when the notice was given at least `noticeHours` before the
 * session starts. The boundary is inclusive: a notice given exactly that long
 * before the start is in time; one millisecond later it is late.
 */
export function noticeTiming(input: {
  readonly givenAt: Date;
  readonly startsAt: Date;
  readonly noticeHours: number;
}): NoticeTiming {
  const before = input.startsAt.getTime() - input.givenAt.getTime();
  return before >= input.noticeHours * millisecondsPerHour ? "inTime" : "late";
}
