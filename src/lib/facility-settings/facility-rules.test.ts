import { describe, expect, it } from "vitest";

import { checkFacilityName, facilityNameMaxLength, isFacilityTimeZone } from "./facility-rules";

describe("checkFacilityName", () => {
  it("returns the name trimmed, with single spaces inside", () => {
    expect(checkFacilityName("  Klub \n Sportowy  ")).toEqual({ ok: true, name: "Klub Sportowy" });
  });

  it("refuses an empty name", () => {
    expect(checkFacilityName(" \t")).toEqual({ ok: false, problem: "empty" });
  });

  it("accepts the longest name and refuses one character more", () => {
    const longest = "ż".repeat(facilityNameMaxLength);
    expect(checkFacilityName(longest)).toEqual({ ok: true, name: longest });
    expect(checkFacilityName(`${longest}ż`)).toEqual({ ok: false, problem: "tooLong" });
  });
});

describe("isFacilityTimeZone", () => {
  it("accepts canonical IANA names", () => {
    expect(isFacilityTimeZone("Europe/Warsaw")).toBe(true);
    expect(isFacilityTimeZone("Europe/Kyiv")).toBe(true);
    expect(isFacilityTimeZone("Europe/Kiev")).toBe(true);
    expect(isFacilityTimeZone("America/Argentina/Buenos_Aires")).toBe(true);
    expect(isFacilityTimeZone("Etc/GMT+1")).toBe(true);
  });

  it("refuses typos, wrong case and fixed offsets", () => {
    expect(isFacilityTimeZone("Europe/Warszawa")).toBe(false);
    expect(isFacilityTimeZone("europe/warsaw")).toBe(false);
    expect(isFacilityTimeZone("Europe/Nowhere")).toBe(false);
    expect(isFacilityTimeZone("+01:00")).toBe(false);
    expect(isFacilityTimeZone("UTC")).toBe(false);
    expect(isFacilityTimeZone("")).toBe(false);
  });
});
