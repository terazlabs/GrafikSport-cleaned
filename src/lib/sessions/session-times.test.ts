import { describe, expect, it } from "vitest";

import {
  generationWindowDays,
  isoDayOf,
  localMinuteOf,
  mondayOf,
  plannedSession,
  plannedSessions,
  resolveLocalTime,
  type WeeklyTimeForSessions,
} from "./session-times";

// Daylight saving in Europe/Warsaw, 2026: clocks go forward from 02:00 to
// 03:00 on Sunday 29 March, and back from 03:00 to 02:00 on Sunday 25 October.
const warsaw = "Europe/Warsaw";

const tuesday18: WeeklyTimeForSessions = {
  id: "tuesday",
  dayOfWeek: 2,
  startMinute: 18 * 60,
  durationMinutes: 90,
  spaceId: "court-1",
};

function iso(date: Date): string {
  return date.toISOString();
}

describe("local clock times to moments", () => {
  it("are an hour further from UTC in summer than in winter", () => {
    expect(resolveLocalTime(warsaw, "2026-12-01", 18 * 60)).toEqual({
      instant: new Date("2026-12-01T17:00:00Z"),
      issue: null,
    });
    expect(resolveLocalTime(warsaw, "2026-07-14", 18 * 60)).toEqual({
      instant: new Date("2026-07-14T16:00:00Z"),
      issue: null,
    });
    expect(resolveLocalTime("UTC", "2026-07-14", 18 * 60).instant).toEqual(
      new Date("2026-07-14T18:00:00Z"),
    );
  });

  it("flag a time that doesn't exist (spring forward) and put it after the jump", () => {
    const resolved = resolveLocalTime(warsaw, "2026-03-29", 2 * 60 + 30);
    expect(resolved.issue).toBe("NONEXISTENT");
    // 02:30 winter time would be 01:30 UTC, which the clock shows as 03:30.
    expect(iso(resolved.instant)).toBe("2026-03-29T01:30:00.000Z");
    expect(localMinuteOf(warsaw, resolved.instant)).toBe(3 * 60 + 30);
  });

  it("flag a time that happens twice (fall back) and take the first", () => {
    const resolved = resolveLocalTime(warsaw, "2026-10-25", 2 * 60 + 30);
    expect(resolved.issue).toBe("AMBIGUOUS");
    // 02:30 summer time (UTC+2) comes before 02:30 winter time (UTC+1).
    expect(iso(resolved.instant)).toBe("2026-10-25T00:30:00.000Z");
  });

  it("leave the times either side of a change alone", () => {
    expect(resolveLocalTime(warsaw, "2026-03-29", 60).issue).toBeNull(); // 01:00
    expect(resolveLocalTime(warsaw, "2026-03-29", 3 * 60).issue).toBeNull(); // 03:00
    expect(resolveLocalTime(warsaw, "2026-10-25", 60).issue).toBeNull(); // 01:00
    expect(resolveLocalTime(warsaw, "2026-10-25", 3 * 60).issue).toBeNull(); // 03:00
    expect(iso(resolveLocalTime(warsaw, "2026-10-25", 3 * 60).instant)).toBe(
      "2026-10-25T02:00:00.000Z",
    );
  });

  it("take midnight at the end of a day as the next day's 00:00", () => {
    expect(iso(resolveLocalTime(warsaw, "2026-12-01", 24 * 60).instant)).toBe(
      "2026-12-01T23:00:00.000Z",
    );
  });

  it("work in a zone west of UTC, with its own change dates", () => {
    // New York springs forward on 8 March 2026 at 02:00.
    expect(resolveLocalTime("America/New_York", "2026-03-08", 2 * 60 + 30).issue).toBe(
      "NONEXISTENT",
    );
    expect(iso(resolveLocalTime("America/New_York", "2026-03-09", 18 * 60).instant)).toBe(
      "2026-03-09T22:00:00.000Z",
    );
  });
});

describe("days and weeks", () => {
  it("give the ISO day of the week and the week's Monday", () => {
    expect(isoDayOf("2026-11-30")).toBe(1); // Monday
    expect(isoDayOf("2026-12-01")).toBe(2);
    expect(isoDayOf("2026-12-06")).toBe(7); // Sunday
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });
});

describe("sessions from a weekly time", () => {
  it("start at 18:00 local time every Tuesday across the end of daylight saving", () => {
    // From Monday 12 October 2026 for three weeks: 13, 20 and 27 October.
    const sessions = plannedSessions(
      warsaw,
      [tuesday18],
      "2026-10-12",
      new Date("2026-10-12T00:00:00Z"),
      21,
    );
    expect(sessions.map((session) => session.localDate)).toEqual([
      "2026-10-13",
      "2026-10-20",
      "2026-10-27",
    ]);
    expect(sessions.map((session) => localMinuteOf(warsaw, session.startsAt))).toEqual([
      1080, 1080, 1080,
    ]);
    // The UTC moment moves by an hour after the change on 25 October.
    expect(sessions.map((session) => iso(session.startsAt))).toEqual([
      "2026-10-13T16:00:00.000Z",
      "2026-10-20T16:00:00.000Z",
      "2026-10-27T17:00:00.000Z",
    ]);
    expect(sessions.every((session) => session.clockIssue === null)).toBe(true);
    expect(sessions[2]?.endsAt).toEqual(new Date("2026-10-27T18:30:00Z"));
  });

  it("start at 18:00 local time across the start of daylight saving", () => {
    const sessions = plannedSessions(
      warsaw,
      [tuesday18],
      "2026-03-23",
      new Date("2026-03-23T00:00:00Z"),
      14,
    );
    expect(sessions.map((session) => iso(session.startsAt))).toEqual([
      "2026-03-24T17:00:00.000Z",
      "2026-03-31T16:00:00.000Z",
    ]);
  });

  it("flag a Sunday 02:30 class on both change nights, and no other week", () => {
    const sunday0230: WeeklyTimeForSessions = {
      id: "night",
      dayOfWeek: 7,
      startMinute: 150,
      durationMinutes: 60,
      spaceId: "court-1",
    };
    const spring = plannedSessions(
      warsaw,
      [sunday0230],
      "2026-03-22",
      new Date("2026-03-01T00:00:00Z"),
      14,
    );
    expect(spring.map((session) => [session.localDate, session.clockIssue])).toEqual([
      ["2026-03-22", null],
      ["2026-03-29", "NONEXISTENT"],
    ]);
    const autumn = plannedSessions(
      warsaw,
      [sunday0230],
      "2026-10-25",
      new Date("2026-10-01T00:00:00Z"),
      8,
    );
    expect(autumn.map((session) => [session.localDate, session.clockIssue])).toEqual([
      ["2026-10-25", "AMBIGUOUS"],
      ["2026-11-01", null],
    ]);
  });

  it("flag a class whose end falls in the gap, and keep a class inside the gap its length", () => {
    const endsInGap = plannedSession(
      warsaw,
      { ...tuesday18, dayOfWeek: 7, startMinute: 60, durationMinutes: 90 },
      "2026-03-29",
    );
    expect(endsInGap.clockIssue).toBe("NONEXISTENT");
    expect(iso(endsInGap.startsAt)).toBe("2026-03-29T00:00:00.000Z"); // 01:00 winter time
    expect(iso(endsInGap.endsAt)).toBe("2026-03-29T01:30:00.000Z"); // shown as 03:30

    const insideGap = plannedSession(
      warsaw,
      { ...tuesday18, dayOfWeek: 7, startMinute: 130, durationMinutes: 20 },
      "2026-03-29",
    );
    expect(insideGap.clockIssue).toBe("NONEXISTENT");
    expect(insideGap.endsAt.getTime() - insideGap.startsAt.getTime()).toBe(20 * 60_000);
  });

  it("cover eight weeks, skip what has started, and come in order of start", () => {
    const thursday: WeeklyTimeForSessions = { ...tuesday18, id: "thursday", dayOfWeek: 4 };
    // Tuesday 1 December at 18:30 in Warsaw: that day's class has started.
    const now = new Date("2026-12-01T17:30:00Z");
    const sessions = plannedSessions(warsaw, [thursday, tuesday18], "2026-12-01", now);
    expect(generationWindowDays).toBe(56);
    expect(sessions).toHaveLength(15);
    expect(sessions[0]).toMatchObject({ weeklyTimeId: "thursday", localDate: "2026-12-03" });
    expect(sessions[1]).toMatchObject({ weeklyTimeId: "tuesday", localDate: "2026-12-08" });
    expect(sessions.at(-1)).toMatchObject({ localDate: "2027-01-21", weekOf: "2027-01-18" });
    expect(sessions[0]?.weekOf).toBe("2026-11-30");
    expect(sessions[0]?.spaceId).toBe("court-1");
  });

  it("are none without weekly times", () => {
    expect(plannedSessions(warsaw, [], "2026-12-01", new Date("2026-12-01T00:00:00Z"))).toEqual([]);
  });
});
