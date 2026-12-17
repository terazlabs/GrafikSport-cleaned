import { describe, expect, it } from "vitest";

import {
  checkAddedTeamRoles,
  checkTeamRoleChange,
  checkTeamRoles,
  invitationExpiry,
  isTeamRole,
  normalizeEmail,
  type TeamRole,
  teamRolesFrom,
} from "./team-roles";

describe("teamRolesFrom", () => {
  it("keeps team roles once each, in display order", () => {
    expect(teamRolesFrom(["COORDINATOR", "COACH", "COACH", "STAFF"])).toEqual([
      "STAFF",
      "COACH",
      "COORDINATOR",
    ]);
  });

  it("ignores roles the team screen doesn't give, and anything else", () => {
    expect(teamRolesFrom(["MEMBER", "PARENT", "ADMIN", 7, null, "COACH"])).toEqual(["COACH"]);
  });

  it("tells team roles apart", () => {
    expect([isTeamRole("STAFF"), isTeamRole("MEMBER"), isTeamRole(undefined)]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("checkTeamRoles", () => {
  it("accepts Staff, Coach, or either with coordinator rights", () => {
    const valid: TeamRole[][] = [
      ["STAFF"],
      ["COACH"],
      ["STAFF", "COORDINATOR"],
      ["COACH", "COORDINATOR"],
    ];
    for (const roles of valid) expect(checkTeamRoles(roles)).toBeNull();
  });

  it("refuses coordinator rights on their own", () => {
    expect(checkTeamRoles(["COORDINATOR"])).toBe("coordinator-needs-staff-or-coach");
  });

  it("accepts no roles at all: not on the team", () => {
    expect(checkTeamRoles([])).toBeNull();
  });
});

describe("checkAddedTeamRoles", () => {
  it("needs at least one role", () => {
    expect(checkAddedTeamRoles([])).toBe("no-roles");
    expect(checkAddedTeamRoles([], ["STAFF"])).toBe("no-roles");
  });

  it("applies the same rules as any change", () => {
    expect(checkAddedTeamRoles(["COORDINATOR"])).toBe("coordinator-needs-staff-or-coach");
    expect(checkAddedTeamRoles(["COACH"])).toBeNull();
  });

  it("counts the roles someone already holds", () => {
    expect(checkAddedTeamRoles(["COORDINATOR"], ["STAFF"])).toBeNull();
  });
});

describe("checkTeamRoleChange", () => {
  it("refuses taking coordinator rights from the last coordinator", () => {
    expect(
      checkTeamRoleChange({ current: ["STAFF", "COORDINATOR"], next: ["STAFF"], coordinators: 1 }),
    ).toBe("last-coordinator");
  });

  it("refuses removing the last coordinator from the team", () => {
    expect(
      checkTeamRoleChange({ current: ["COACH", "COORDINATOR"], next: [], coordinators: 1 }),
    ).toBe("last-coordinator");
  });

  it("allows it while another coordinator stays", () => {
    expect(
      checkTeamRoleChange({ current: ["STAFF", "COORDINATOR"], next: [], coordinators: 2 }),
    ).toBeNull();
  });

  it("lets the last coordinator change their other roles", () => {
    expect(
      checkTeamRoleChange({
        current: ["STAFF", "COORDINATOR"],
        next: ["COACH", "COORDINATOR"],
        coordinators: 1,
      }),
    ).toBeNull();
  });

  it("refuses leaving coordinator rights without Staff or Coach", () => {
    expect(
      checkTeamRoleChange({
        current: ["COACH", "COORDINATOR"],
        next: ["COORDINATOR"],
        coordinators: 1,
      }),
    ).toBe("coordinator-needs-staff-or-coach");
  });

  it("lets someone without coordinator rights leave the team", () => {
    expect(checkTeamRoleChange({ current: ["COACH"], next: [], coordinators: 1 })).toBeNull();
  });
});

describe("normalizeEmail", () => {
  it("trims and lower-cases an address", () => {
    expect(normalizeEmail("  Ola.Nowak@Example.TEST ")).toBe("ola.nowak@example.test");
  });

  it.each([undefined, 42, "", "ola", "ola@", "@example.test", "ola nowak@example.test", "a@b"])(
    "refuses %j",
    (value) => {
      expect(normalizeEmail(value)).toBeNull();
    },
  );

  it("refuses an address longer than e-mail allows", () => {
    expect(normalizeEmail(`${"a".repeat(250)}@example.test`)).toBeNull();
  });
});

describe("invitationExpiry", () => {
  it("is 14 days after sending, to the millisecond", () => {
    expect(invitationExpiry(new Date("2026-11-30T10:00:00.000Z")).toISOString()).toBe(
      "2026-12-14T10:00:00.000Z",
    );
  });
});
