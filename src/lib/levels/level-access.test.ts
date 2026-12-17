import { describe, expect, it } from "vitest";

import { canManageLevels } from "./level-access";

describe("canManageLevels", () => {
  it("is true for a coordinator, also one who is a coach or staff", () => {
    expect(canManageLevels(["COORDINATOR"])).toBe(true);
    expect(canManageLevels(["COACH", "COORDINATOR"])).toBe(true);
    expect(canManageLevels(["COORDINATOR", "STAFF"])).toBe(true);
  });

  it("is false for every other role", () => {
    expect(canManageLevels(["STAFF", "COACH", "MEMBER", "PARENT"])).toBe(false);
    expect(canManageLevels([])).toBe(false);
  });
});
