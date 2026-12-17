import { describe, expect, it } from "vitest";

import {
  canChangeSessions,
  canSeeClockIssues,
  canSeeSchedule,
  canSeeSessionList,
} from "./session-access";

const coach = "11111111-1111-4111-8111-111111111111";
const otherCoach = "22222222-2222-4222-8222-222222222222";

describe("who may do what with sessions", () => {
  it("lets everyone with a role see the schedule", () => {
    expect(canSeeSchedule(["MEMBER"])).toBe(true);
    expect(canSeeSchedule(["PARENT"])).toBe(true);
    expect(canSeeSchedule([])).toBe(false);
  });

  it("shows a session's list to its coaches and coordinators only", () => {
    expect(canSeeSessionList({ personId: coach, roles: ["COACH"] }, [coach])).toBe(true);
    expect(canSeeSessionList({ personId: otherCoach, roles: ["COACH"] }, [coach])).toBe(false);
    expect(canSeeSessionList({ personId: otherCoach, roles: ["STAFF", "COORDINATOR"] }, [])).toBe(
      true,
    );
    expect(canSeeSessionList({ personId: coach, roles: ["MEMBER"] }, [coach])).toBe(false);
    expect(canSeeSessionList({ personId: otherCoach, roles: ["STAFF"] }, [coach])).toBe(false);
  });

  it("lets only coordinators change sessions", () => {
    expect(canChangeSessions(["COACH", "COORDINATOR"])).toBe(true);
    expect(canChangeSessions(["COACH"])).toBe(false);
    expect(canChangeSessions(["STAFF"])).toBe(false);
  });

  it("shows daylight-saving warnings to staff and coordinators", () => {
    expect(canSeeClockIssues(["STAFF"])).toBe(true);
    expect(canSeeClockIssues(["COACH", "COORDINATOR"])).toBe(true);
    expect(canSeeClockIssues(["COACH"])).toBe(false);
    expect(canSeeClockIssues(["MEMBER"])).toBe(false);
  });
});
