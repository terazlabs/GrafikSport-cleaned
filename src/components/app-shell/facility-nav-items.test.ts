import { describe, expect, it } from "vitest";

import { facilityNavItems, isStaffRole } from "./facility-nav-items";

const segmentsOf = (roles: Parameters<typeof facilityNavItems>[0]) =>
  facilityNavItems(roles).map((item) => item.segment);

describe("facilityNavItems", () => {
  it("opens on the schedule and ends with the rest of the facility", () => {
    const items = facilityNavItems(["COORDINATOR"]);
    expect(items[0]?.key).toBe("schedule");
    expect(items.at(-1)?.key).toBe("more");
  });

  it("gives staff the inbox and the groups they may see", () => {
    expect(segmentsOf(["COORDINATOR"])).toEqual(["schedule", "inbox", "groups", "more"]);
    expect(segmentsOf(["COACH"])).toEqual(["schedule", "inbox", "groups", "more"]);
    expect(segmentsOf(["STAFF"])).toEqual(["schedule", "inbox", "groups", "more"]);
  });

  it("gives members and parents their own requests and the page to ask to join", () => {
    expect(segmentsOf(["MEMBER"])).toEqual(["schedule", "requests", "join", "more"]);
    expect(segmentsOf(["PARENT"])).toEqual(["schedule", "requests", "join", "more"]);
  });

  it("treats a member who also coaches as staff", () => {
    expect(segmentsOf(["MEMBER", "COACH"])).toEqual(["schedule", "inbox", "groups", "more"]);
  });

  it("offers nothing to someone with no role at the facility", () => {
    expect(facilityNavItems([])).toEqual([]);
  });

  it("knows which roles are staff", () => {
    expect(isStaffRole(["PARENT"])).toBe(false);
    expect(isStaffRole(["PARENT", "STAFF"])).toBe(true);
  });
});
