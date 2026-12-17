import { describe, expect, it } from "vitest";

import { localDateIn } from "@/lib/groups/local-date";

import {
  blockSpan,
  dayRange,
  firstOfMonth,
  inSameMonth,
  matchesFilters,
  monthWeeks,
  noFilters,
  parseScheduleView,
  problemMarkers,
  type ProblemSession,
  schedulePeriod,
  shiftMonth,
  tallyByDate,
} from "./schedule-views";

const warsaw = "Europe/Warsaw";

const ordinary = {
  cancelled: false,
  coachCount: 1,
  onList: 6,
  capacity: 8,
  waitingRequests: 0,
  lateAbsences: 0,
};

describe("the view and its period", () => {
  it("is the week view unless the address names another", () => {
    expect(parseScheduleView(undefined)).toBe("week");
    expect(parseScheduleView("junk")).toBe("week");
    expect(parseScheduleView("day")).toBe("day");
    expect(parseScheduleView("month")).toBe("month");
  });

  it("shows the day itself, the week it is in, or the weeks that cover its month", () => {
    expect(schedulePeriod("day", "2026-12-02")).toEqual({ from: "2026-12-02", days: 1 });
    // Wednesday 2 December 2026 is in the week from Monday 30 November.
    expect(schedulePeriod("week", "2026-12-02")).toEqual({ from: "2026-11-30", days: 7 });
    // December 2026 starts on a Tuesday and ends on a Thursday: five full weeks, 30 Nov – 3 Jan.
    expect(schedulePeriod("month", "2026-12-15")).toEqual({ from: "2026-11-30", days: 35 });
  });

  it("gives the month's grid Monday first, in full weeks, with the days of the next and last month in it", () => {
    const weeks = monthWeeks("2026-12-15");
    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]?.[0]).toBe("2026-11-30");
    expect(weeks[0]?.[1]).toBe("2026-12-01");
    expect(weeks.at(-1)?.at(-1)).toBe("2027-01-03");
    expect(inSameMonth("2026-11-30", "2026-12-15")).toBe(false);
    expect(inSameMonth("2026-12-31", "2026-12-15")).toBe(true);
  });

  it("moves by whole months across a year end, from the first day of the month", () => {
    expect(shiftMonth("2026-12-15", 1)).toBe("2027-01-01");
    expect(shiftMonth("2027-01-31", -1)).toBe("2026-12-01");
    expect(firstOfMonth("2026-02-28")).toBe("2026-02-01");
  });
});

describe("problem markers", () => {
  it("marks no coach, over the limit, full, waiting requests and late absences, in that order", () => {
    expect(
      problemMarkers({
        ...ordinary,
        coachCount: 0,
        onList: 9,
        waitingRequests: 2,
        lateAbsences: 1,
      }),
    ).toEqual(["noCoach", "overLimit", "waitingRequests", "lateAbsence"]);
  });

  it("marks a class exactly at capacity as full, and one over it as over the limit, never both", () => {
    expect(problemMarkers({ ...ordinary, onList: 8 })).toEqual(["full"]);
    expect(problemMarkers({ ...ordinary, onList: 9 })).toEqual(["overLimit"]);
    expect(problemMarkers(ordinary)).toEqual([]);
  });

  it("marks nothing for a cancelled class, whatever else is true", () => {
    expect(
      problemMarkers({
        ...ordinary,
        cancelled: true,
        coachCount: 0,
        onList: 9,
        waitingRequests: 3,
      }),
    ).toEqual([]);
  });
});

describe("filters", () => {
  const session = {
    coaches: [{ personId: "coach-a" }, { personId: "coach-b" }],
    spaceId: "court-1",
    levelId: "junior",
  };

  it("shows everything when no filter is chosen", () => {
    expect(matchesFilters(session, noFilters)).toBe(true);
  });

  it("requires each chosen filter to match: a coach among the coaches, the space, the level", () => {
    expect(matchesFilters(session, { ...noFilters, coachId: "coach-b" })).toBe(true);
    expect(matchesFilters(session, { ...noFilters, coachId: "coach-c" })).toBe(false);
    expect(matchesFilters(session, { ...noFilters, spaceId: "court-2" })).toBe(false);
    expect(
      matchesFilters(session, { coachId: "coach-a", spaceId: "court-1", levelId: "senior" }),
    ).toBe(false);
  });
});

describe("month counts in the facility's local time", () => {
  /** A session that starts at `startsAt` (an instant), dated in the facility's time zone as the app stores it. */
  function sessionAt(
    startsAt: string,
    change: Partial<ProblemSession> = {},
  ): ProblemSession & { localDate: string } {
    const instant = new Date(startsAt);
    return {
      localDate: localDateIn(warsaw, instant),
      cancelled: false,
      coaches: [{ personId: "coach" }],
      onList: 1,
      capacity: 8,
      waitingRequests: 0,
      lateAbsences: 0,
      ...change,
    };
  }

  it("counts a class at 00:30 on the 1st in Warsaw on the 1st, though it is still the 30th in UTC", () => {
    const tallies = tallyByDate([sessionAt("2026-11-30T23:30:00Z")]);
    expect(tallies.get("2026-12-01")?.sessions).toBe(1);
    expect(tallies.has("2026-11-30")).toBe(false);
  });

  it("counts a class at 23:30 on the 1st in Warsaw on the 1st, though it is still the 1st in UTC", () => {
    const tallies = tallyByDate([sessionAt("2026-12-01T22:30:00Z")]);
    expect(tallies.get("2026-12-01")?.sessions).toBe(1);
  });

  it("counts each date's sessions, including on the night the clocks change", () => {
    // Warsaw's clocks go forward on Sunday 28 March 2027, at 02:00 local time.
    const tallies = tallyByDate([
      sessionAt("2027-03-27T23:30:00Z"), // 00:30 on 28 March (still winter time)
      sessionAt("2027-03-28T16:00:00Z"), // 18:00 on 28 March (summer time)
      sessionAt("2027-03-28T22:30:00Z"), // 00:30 on 29 March
      sessionAt("2027-03-28T20:00:00Z", { cancelled: true }),
    ]);
    expect(tallies.get("2027-03-28")).toEqual({ sessions: 3, cancelled: 1, needAttention: 0 });
    expect(tallies.get("2027-03-29")?.sessions).toBe(1);
  });

  it("counts the sessions on each date of the month grid, with the ones that need attention", () => {
    const tallies = tallyByDate([
      sessionAt("2026-12-01T16:00:00Z"),
      sessionAt("2026-12-01T17:00:00Z", { coaches: [] }),
      sessionAt("2026-12-01T18:00:00Z", { cancelled: true, coaches: [] }),
      sessionAt("2026-12-03T16:00:00Z", { waitingRequests: 2 }),
    ]);
    const grid = monthWeeks("2026-12-15").flat();
    const counts = grid.map((day) => tallies.get(day)?.sessions ?? 0);
    // Only 1 and 3 December have sessions; the rest of the grid is empty.
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(4);
    expect(tallies.get("2026-12-01")).toEqual({ sessions: 3, cancelled: 1, needAttention: 1 });
    expect(tallies.get("2026-12-03")).toEqual({ sessions: 1, cancelled: 0, needAttention: 1 });
    expect(grid.indexOf("2026-12-01")).toBe(1);
  });
});

describe("the day view's layout", () => {
  it("draws eight in the morning to nine at night, widened for any class outside those hours", () => {
    expect(dayRange([{ startMinute: 18 * 60, endMinute: 19 * 60 + 30 }])).toEqual({
      firstHour: 8,
      lastHour: 21,
    });
    expect(dayRange([{ startMinute: 6 * 60, endMinute: 23 * 60 }])).toEqual({
      firstHour: 6,
      lastHour: 23,
    });
  });

  it("places a block at its start and as long as it lasts, a class ending at midnight included", () => {
    const range = dayRange([{ startMinute: 9 * 60, endMinute: 10 * 60 }]);
    expect(blockSpan({ startMinute: 9 * 60 + 30, endMinute: 10 * 60 + 30 }, range)).toEqual({
      top: 1.5,
      height: 1,
    });
    // An end at 00:00 is midnight of the same day: the block runs to the bottom.
    expect(blockSpan({ startMinute: 22 * 60, endMinute: 0 }, range)).toEqual({
      top: 14,
      height: 2,
    });
  });
});
