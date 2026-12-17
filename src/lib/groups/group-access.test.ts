import { describe, expect, it } from "vitest";

import type { FacilityRoleKind } from "@/generated/prisma/enums";

import { canManageGroups, canSeeGroups, canSetGroupLevel } from "./group-access";

describe("who may do what with groups", () => {
  it("lets everyone with a role at the facility see its groups", () => {
    for (const role of ["STAFF", "COORDINATOR", "COACH", "MEMBER", "PARENT"] as const) {
      expect(canSeeGroups([role])).toBe(true);
    }
    expect(canSeeGroups([])).toBe(false);
  });

  it.each<[readonly FacilityRoleKind[], boolean]>([
    [["COORDINATOR", "STAFF"], true],
    [["COORDINATOR", "COACH"], true],
    [["STAFF"], false],
    [["COACH"], false],
    [["MEMBER"], false],
    [["PARENT"], false],
  ])("lets %j manage groups: %s", (roles, allowed) => {
    expect(canManageGroups(roles)).toBe(allowed);
  });

  it("lets a group's own coach and every coordinator set its level", () => {
    const coaches = ["coach-a", "coach-b"];
    expect(canSetGroupLevel({ personId: "coach-b", roles: ["COACH"] }, coaches)).toBe(true);
    expect(canSetGroupLevel({ personId: "boss", roles: ["COORDINATOR", "STAFF"] }, coaches)).toBe(
      true,
    );
  });

  it("refuses a coach of another group, a listed coach without the Coach role, and members", () => {
    const coaches = ["coach-a"];
    expect(canSetGroupLevel({ personId: "coach-z", roles: ["COACH"] }, coaches)).toBe(false);
    expect(canSetGroupLevel({ personId: "coach-a", roles: ["STAFF"] }, coaches)).toBe(false);
    expect(canSetGroupLevel({ personId: "member", roles: ["MEMBER"] }, coaches)).toBe(false);
  });
});
