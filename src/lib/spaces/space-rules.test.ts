import { describe, expect, it } from "vitest";

import {
  checkSpaceName,
  isChoosableSpace,
  normalizeSpaceName,
  spaceNameMaxLength,
} from "./space-rules";

describe("normalizeSpaceName", () => {
  it("trims the ends and keeps single spaces inside", () => {
    expect(normalizeSpaceName("  Kort \t 1\n")).toBe("Kort 1");
  });
});

describe("checkSpaceName", () => {
  it("accepts a new name and returns it normalized", () => {
    expect(checkSpaceName("  Hala   główna ", ["Kort 1"])).toEqual({
      ok: true,
      name: "Hala główna",
    });
  });

  it("refuses a name that is empty or only spaces", () => {
    expect(checkSpaceName("", [])).toEqual({ ok: false, problem: "empty" });
    expect(checkSpaceName(" \t ", [])).toEqual({ ok: false, problem: "empty" });
  });

  it("accepts a name of exactly the longest length and refuses one character more", () => {
    const longest = "a".repeat(spaceNameMaxLength);
    expect(checkSpaceName(longest, [])).toEqual({ ok: true, name: longest });
    expect(checkSpaceName(`${longest}a`, [])).toEqual({ ok: false, problem: "tooLong" });
  });

  it("counts characters, not UTF-16 units, as the database does", () => {
    const emoji = "🎾".repeat(spaceNameMaxLength);
    expect(checkSpaceName(emoji, [])).toEqual({ ok: true, name: emoji });
  });

  it("refuses the name of another active space, ignoring case and spacing", () => {
    expect(checkSpaceName("kort  1", ["Kort 1"])).toEqual({ ok: false, problem: "taken" });
    expect(checkSpaceName("ŁAWKA", ["ławka"])).toEqual({ ok: false, problem: "taken" });
  });
});

describe("isChoosableSpace", () => {
  it("lets an active space be chosen, and not an archived one", () => {
    expect(isChoosableSpace({ archivedAt: null })).toBe(true);
    expect(isChoosableSpace({ archivedAt: new Date("2026-11-30T10:00:00Z") })).toBe(false);
  });
});
