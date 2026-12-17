import { describe, expect, it } from "vitest";

import type { FacilityRoleKind } from "@/generated/prisma/enums";

import { type FacilityPermission, may, mayActAsCoach, rolesThatMay } from "./permissions";

const permissions: readonly FacilityPermission[] = [
  "manageFacility",
  "manageTeam",
  "manageLevels",
  "manageGroups",
];

describe("may", () => {
  it.each(permissions)("lets a coordinator %s", (permission) => {
    expect(may(["COORDINATOR", "STAFF"], permission)).toBe(true);
    expect(may(["COACH", "COORDINATOR"], permission)).toBe(true);
  });

  it.each<[FacilityRoleKind[]]>([[["STAFF"]], [["COACH"]], [["MEMBER"]], [["PARENT"]], [[]]])(
    "refuses everything else to roles %j, without coordinator rights",
    (roles) => {
      for (const permission of permissions) expect(may(roles, permission)).toBe(false);
    },
  );
});

describe("rolesThatMay", () => {
  it("names the roles that hold a permission", () => {
    expect(rolesThatMay("manageTeam")).toEqual(["COORDINATOR"]);
  });
});

describe("mayActAsCoach", () => {
  const coach = "coach-1";
  const otherCoach = "coach-2";

  it("lets each of a group's coaches act as its coach, all with the same rights", () => {
    expect(mayActAsCoach({ personId: coach, roles: ["COACH"] }, [coach, otherCoach])).toBe(true);
    expect(mayActAsCoach({ personId: otherCoach, roles: ["COACH"] }, [coach, otherCoach])).toBe(
      true,
    );
  });

  it("refuses a coach of other groups", () => {
    expect(mayActAsCoach({ personId: coach, roles: ["COACH"] }, [otherCoach])).toBe(false);
  });

  it("refuses someone listed as the group's coach who no longer has the Coach role", () => {
    expect(mayActAsCoach({ personId: coach, roles: ["STAFF", "MEMBER"] }, [coach])).toBe(false);
  });

  it("lets a coordinator act as coach of any group, even one without coaches", () => {
    expect(mayActAsCoach({ personId: "someone", roles: ["STAFF", "COORDINATOR"] }, [])).toBe(true);
  });

  it("refuses members, parents and staff", () => {
    for (const roles of [["MEMBER"], ["PARENT"], ["STAFF"]] as const) {
      expect(mayActAsCoach({ personId: coach, roles }, [coach])).toBe(false);
    }
  });
});
