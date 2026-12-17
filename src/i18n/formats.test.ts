import { createFormatter } from "next-intl";
import { describe, expect, it } from "vitest";

import { defaultTimeZone, formats } from "./formats";
import type { AppLocale } from "./locales";

// A fixed instant: Thursday 3 December 2026, 17:05 in Warsaw (16:05 UTC).
const instant = new Date(Date.UTC(2026, 11, 3, 16, 5));

function formatterFor(locale: AppLocale) {
  return createFormatter({ locale, formats, timeZone: defaultTimeZone });
}

describe("formats follow each language's conventions", () => {
  it("writes dates with that language's month names and order", () => {
    expect(formatterFor("pl").dateTime(instant, "date")).toBe("3 grudnia 2026");
    expect(formatterFor("en").dateTime(instant, "date")).toBe("December 3, 2026");
    expect(formatterFor("uk").dateTime(instant, "date")).toBe("3 грудня 2026 р.");
  });

  it("shows times on a 24-hour clock in the facility's time zone, in every language", () => {
    for (const locale of ["pl", "en", "uk"] as const) {
      expect(formatterFor(locale).dateTime(instant, "time")).toBe("17:05");
    }
  });

  it("groups digits the way each language does", () => {
    // Polish and Ukrainian group with a no-break space; Polish only from five digits.
    expect(formatterFor("pl").number(12345.6, "integer")).toBe("12 346");
    expect(formatterFor("pl").number(1234, "integer")).toBe("1234");
    expect(formatterFor("en").number(12345.6, "integer")).toBe("12,346");
    expect(formatterFor("uk").number(12345.6, "integer")).toBe("12 346");
  });
});
