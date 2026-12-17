import { describe, expect, it } from "vitest";

import {
  compareSlots,
  dayKey,
  durationBetween,
  endMinuteOf,
  formatClockTime,
  isIsoDayOfWeek,
  isValidSlot,
  parseClockTime,
  slotsOverlap,
  type WeeklySlot,
} from "./weekly-time";

const slot = (dayOfWeek: WeeklySlot["dayOfWeek"], start: string, minutes: number): WeeklySlot => ({
  dayOfWeek,
  startMinute: parseClockTime(start) ?? Number.NaN,
  durationMinutes: minutes,
});

describe("clock times", () => {
  it.each([
    ["00:00", 0],
    ["18:00", 1080],
    ["07:05", 425],
    ["23:59", 1439],
    ["18:00:00", 1080],
    [" 18:30 ", 1110],
  ])("reads %j as %i minutes after midnight", (text, minutes) => {
    expect(parseClockTime(text)).toBe(minutes);
  });

  it.each(["24:00", "18:60", "7:00", "18", "", "18:00:30", "noon"])("refuses %j", (text) => {
    expect(parseClockTime(text)).toBeNull();
  });

  it("refuses what isn't text", () => {
    expect(parseClockTime(1080)).toBeNull();
    expect(parseClockTime(null)).toBeNull();
  });

  it("writes minutes as a 24-hour clock time, with midnight at the end of the day as 24:00", () => {
    expect(formatClockTime(0)).toBe("00:00");
    expect(formatClockTime(425)).toBe("07:05");
    expect(formatClockTime(1080)).toBe("18:00");
    expect(formatClockTime(1440)).toBe("24:00");
  });
});

describe("a class's length", () => {
  it("runs from start to end", () => {
    expect(durationBetween(1080, 1170)).toBe(90);
  });

  it("can end at midnight, written as 00:00", () => {
    expect(durationBetween(1380, 0)).toBe(60);
  });

  it("can't end at or before its start, or past midnight", () => {
    expect(durationBetween(1080, 1080)).toBeNull();
    expect(durationBetween(1080, 1020)).toBeNull();
    expect(durationBetween(1380, 30)).toBeNull();
  });
});

describe("weekly slots", () => {
  it("are valid within the day, ending by midnight", () => {
    expect(isValidSlot(slot(2, "18:00", 60))).toBe(true);
    expect(isValidSlot(slot(7, "23:00", 60))).toBe(true);
    expect(isValidSlot(slot(1, "00:00", 1440))).toBe(true);
  });

  it.each<[string, WeeklySlot]>([
    ["past midnight", { dayOfWeek: 7, startMinute: 1380, durationMinutes: 61 }],
    ["no length", { dayOfWeek: 1, startMinute: 600, durationMinutes: 0 }],
    ["a fractional start", { dayOfWeek: 1, startMinute: 600.5, durationMinutes: 60 }],
    ["a fractional length", { dayOfWeek: 1, startMinute: 600, durationMinutes: 59.5 }],
    ["a start before midnight", { dayOfWeek: 1, startMinute: -1, durationMinutes: 60 }],
    ["a start of 24:00", { dayOfWeek: 1, startMinute: 1440, durationMinutes: 1 }],
    ["day 0", { dayOfWeek: 0 as WeeklySlot["dayOfWeek"], startMinute: 600, durationMinutes: 60 }],
    ["day 8", { dayOfWeek: 8 as WeeklySlot["dayOfWeek"], startMinute: 600, durationMinutes: 60 }],
  ])("are invalid with %s", (_, invalid) => {
    expect(isValidSlot(invalid)).toBe(false);
  });

  it("know the ISO days of the week, Monday 1 to Sunday 7", () => {
    expect([0, 1, 7, 8, 1.5, "1"].map(isIsoDayOfWeek)).toEqual([
      false,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(dayKey(3)).toBe("3");
  });

  it("overlap only on the same day at overlapping times; touching is fine", () => {
    const tuesday18 = slot(2, "18:00", 60);
    expect(slotsOverlap(tuesday18, slot(2, "18:30", 60))).toBe(true);
    expect(slotsOverlap(tuesday18, slot(2, "17:30", 31))).toBe(true);
    expect(slotsOverlap(tuesday18, slot(2, "18:15", 15))).toBe(true);
    expect(slotsOverlap(tuesday18, slot(2, "19:00", 60))).toBe(false);
    expect(slotsOverlap(tuesday18, slot(2, "17:00", 60))).toBe(false);
    expect(slotsOverlap(tuesday18, slot(4, "18:00", 60))).toBe(false);
  });

  it("end at start plus length, and sort through the week", () => {
    expect(endMinuteOf(slot(2, "18:00", 90))).toBe(1170);
    const sorted = [slot(4, "18:00", 60), slot(2, "18:00", 60), slot(2, "09:00", 60)].sort(
      compareSlots,
    );
    expect(sorted.map((s) => [s.dayOfWeek, s.startMinute])).toEqual([
      [2, 540],
      [2, 1080],
      [4, 1080],
    ]);
  });
});
