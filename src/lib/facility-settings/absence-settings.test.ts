import { describe, expect, it } from "vitest";

import {
  absenceNoticeHoursRange,
  checkAbsenceSettings,
  checkWholeNumber,
  makeUpValidityDaysRange,
} from "./facility-rules";

describe("absence setting defaults", () => {
  it("are 24 hours and 30 days, the examples in the domain decisions", () => {
    expect(absenceNoticeHoursRange.default).toBe(24);
    expect(makeUpValidityDaysRange.default).toBe(30);
  });
});

describe("checkWholeNumber", () => {
  it("accepts both ends of the range, as numbers or as typed text", () => {
    expect(checkWholeNumber("0", absenceNoticeHoursRange)).toEqual({ ok: true, value: 0 });
    expect(checkWholeNumber(168, absenceNoticeHoursRange)).toEqual({ ok: true, value: 168 });
    expect(checkWholeNumber(" 24 ", absenceNoticeHoursRange)).toEqual({ ok: true, value: 24 });
    expect(checkWholeNumber("1", makeUpValidityDaysRange)).toEqual({ ok: true, value: 1 });
    expect(checkWholeNumber("365", makeUpValidityDaysRange)).toEqual({ ok: true, value: 365 });
  });

  it.each([
    ["169", absenceNoticeHoursRange, "outOfRange"],
    ["-1", absenceNoticeHoursRange, "outOfRange"],
    ["0", makeUpValidityDaysRange, "outOfRange"],
    ["366", makeUpValidityDaysRange, "outOfRange"],
  ] as const)("refuses %s as out of range", (raw, range, problem) => {
    expect(checkWholeNumber(raw, range)).toEqual({ ok: false, problem });
  });

  it.each(["", "  ", "1.5", "24h", "twenty", "1e2", "1,5"])(
    "refuses %j as not a whole number",
    (raw) => {
      expect(checkWholeNumber(raw, absenceNoticeHoursRange)).toEqual({
        ok: false,
        problem: "notWhole",
      });
    },
  );

  it("refuses a missing value and values that aren't numbers", () => {
    expect(checkWholeNumber(null, absenceNoticeHoursRange)).toEqual({
      ok: false,
      problem: "notWhole",
    });
    expect(checkWholeNumber(undefined, makeUpValidityDaysRange)).toEqual({
      ok: false,
      problem: "notWhole",
    });
    expect(checkWholeNumber(1.5, makeUpValidityDaysRange)).toEqual({
      ok: false,
      problem: "notWhole",
    });
    expect(checkWholeNumber(Number.NaN, absenceNoticeHoursRange)).toEqual({
      ok: false,
      problem: "notWhole",
    });
  });
});

describe("checkAbsenceSettings", () => {
  it("returns both settings when both are valid", () => {
    expect(checkAbsenceSettings({ noticeHours: "48", makeUpValidityDays: "30" })).toEqual({
      ok: true,
      settings: { noticeHours: 48, makeUpValidityDays: 30 },
    });
  });

  it("reports every problem at once, and saves nothing", () => {
    expect(checkAbsenceSettings({ noticeHours: "169", makeUpValidityDays: "0" })).toEqual({
      ok: false,
      issues: [
        { field: "noticeHours", problem: "outOfRange" },
        { field: "makeUpValidityDays", problem: "outOfRange" },
      ],
    });
  });

  it("reports only the setting that is wrong", () => {
    expect(checkAbsenceSettings({ noticeHours: "24", makeUpValidityDays: "x" })).toEqual({
      ok: false,
      issues: [{ field: "makeUpValidityDays", problem: "notWhole" }],
    });
  });
});
