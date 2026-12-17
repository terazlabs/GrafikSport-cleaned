import { describe, expect, it } from "vitest";

import { addDays, fromLocalDate, isLocalDate, localDateIn, toLocalDate } from "./local-date";

describe("local dates", () => {
  it("are the date at the facility, not in UTC", () => {
    // 23:30 UTC on 30 November is already 1 December in Warsaw (UTC+1).
    const moment = new Date("2026-11-30T23:30:00Z");
    expect(localDateIn("Europe/Warsaw", moment)).toBe("2026-12-01");
    expect(localDateIn("UTC", moment)).toBe("2026-11-30");
    expect(localDateIn("America/New_York", moment)).toBe("2026-11-30");
  });

  it("follow daylight saving: 22:30 UTC in summer is already the next day in Warsaw", () => {
    expect(localDateIn("Europe/Warsaw", new Date("2026-07-14T22:30:00Z"))).toBe("2026-07-15");
    expect(localDateIn("Europe/Warsaw", new Date("2026-01-14T22:30:00Z"))).toBe("2026-01-14");
  });

  it("add days across months, years and the leap day", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("go to and from a date column's value, UTC midnight", () => {
    expect(fromLocalDate("2026-12-01").toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(toLocalDate(new Date("2026-12-01T00:00:00.000Z"))).toBe("2026-12-01");
  });

  it("are only real calendar dates written YYYY-MM-DD", () => {
    expect(isLocalDate("2026-12-01")).toBe(true);
    expect(isLocalDate("2028-02-29")).toBe(true);
    expect(isLocalDate("2026-02-29")).toBe(false);
    expect(isLocalDate("2026-13-01")).toBe(false);
    expect(isLocalDate("2026-12-1")).toBe(false);
    expect(isLocalDate(20261201)).toBe(false);
  });
});
