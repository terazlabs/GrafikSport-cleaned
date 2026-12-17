import { describe, expect, it } from "vitest";

import { inboxShowsGroup, placesFree } from "./inbox-rules";

const coordinator = { personId: "maria", roles: ["COORDINATOR"] } as const;
const coach = { personId: "anna", roles: ["COACH"] } as const;
const staffOnly = { personId: "tomek", roles: ["STAFF"] } as const;
const member = { personId: "basia", roles: ["MEMBER"] } as const;
const runningGroup = { ended: false, coachIds: ["anna"] };

describe("inboxShowsGroup", () => {
  it("shows a running group to a coordinator, whoever coaches it", () => {
    expect(inboxShowsGroup(coordinator, { ended: false, coachIds: ["piotr"] })).toBe(true);
    expect(inboxShowsGroup(coordinator, { ended: false, coachIds: [] })).toBe(true);
  });

  it("shows a running group to its own coach, and not another coach's group", () => {
    expect(inboxShowsGroup(coach, runningGroup)).toBe(true);
    expect(inboxShowsGroup(coach, { ended: false, coachIds: ["piotr"] })).toBe(false);
  });

  it("shows nothing to a coach whose coaching has no running group", () => {
    expect(inboxShowsGroup(coach, { ended: true, coachIds: ["anna"] })).toBe(false);
  });

  it("hides an ended group even from a coordinator", () => {
    expect(inboxShowsGroup(coordinator, { ended: true, coachIds: ["anna"] })).toBe(false);
  });

  it("shows nothing to staff without coaching, or to a member", () => {
    expect(inboxShowsGroup(staffOnly, runningGroup)).toBe(false);
    expect(inboxShowsGroup(member, runningGroup)).toBe(false);
  });

  it("shows nothing to a coach whose Coach role was taken away", () => {
    expect(inboxShowsGroup({ personId: "anna", roles: ["MEMBER"] }, runningGroup)).toBe(false);
  });
});

describe("placesFree", () => {
  it("counts the places not taken by current members", () => {
    expect(placesFree(12, 9)).toBe(3);
    expect(placesFree(12, 0)).toBe(12);
  });

  it("is zero for a full group, and never negative when it is over capacity", () => {
    expect(placesFree(12, 12)).toBe(0);
    expect(placesFree(12, 14)).toBe(0);
  });
});
