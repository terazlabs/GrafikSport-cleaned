import { describe, expect, it } from "vitest";

import { readContent } from "./notification-kinds";

const group = { pl: "Tenis juniorzy", en: null, uk: null };
const start = "2026-12-01T17:00:00.000Z";

describe("reading a stored notification back", () => {
  it("accepts the parameters each kind needs", () => {
    expect(readContent("JOIN_REQUEST_ACCEPTED", { groupName: group })).toEqual({
      kind: "JOIN_REQUEST_ACCEPTED",
      params: { groupName: group },
    });
    expect(readContent("JOIN_REQUEST_DECLINED", { groupName: group, reason: "Pełna" })).toEqual({
      kind: "JOIN_REQUEST_DECLINED",
      params: { groupName: group, reason: "Pełna" },
    });
    // Roles come back in the team's own order (team-roles.ts), whatever the order stored.
    expect(readContent("ADDED_TO_TEAM", { roles: ["COACH", "STAFF"] })).toEqual({
      kind: "ADDED_TO_TEAM",
      params: { roles: ["STAFF", "COACH"] },
    });
    expect(
      readContent("SESSION_MOVED", {
        groupName: group,
        previousStartsAt: start,
        startsAt: start,
        endsAt: start,
        spaceName: "Kort 1",
      }),
    ).toMatchObject({ kind: "SESSION_MOVED", params: { spaceName: "Kort 1" } });
    expect(
      readContent("SESSION_CANCELLED", { groupName: group, startsAt: start, endsAt: start }),
    ).toMatchObject({ kind: "SESSION_CANCELLED" });
    expect(readContent("GROUP_TIME_CHANGED", { groupName: group })).toMatchObject({
      kind: "GROUP_TIME_CHANGED",
    });
    expect(readContent("GROUP_ENDED", { groupName: group })).toMatchObject({ kind: "GROUP_ENDED" });
    expect(
      readContent("SESSION_REQUEST_ACCEPTED", { groupName: group, startsAt: start }),
    ).toMatchObject({ kind: "SESSION_REQUEST_ACCEPTED" });
    expect(
      readContent("SESSION_REQUEST_DECLINED", {
        groupName: group,
        startsAt: start,
        reason: "Pełna",
      }),
    ).toMatchObject({ kind: "SESSION_REQUEST_DECLINED", params: { reason: "Pełna" } });
    expect(() =>
      readContent("SESSION_REQUEST_DECLINED", { groupName: group, startsAt: start }),
    ).toThrow(/SESSION_REQUEST_DECLINED/);
  });

  it("keeps the ready-made reason of a decline, and ignores an unknown one", () => {
    expect(
      readContent("JOIN_REQUEST_DECLINED", {
        groupName: group,
        reason: "",
        reasonCode: "COACH_AWAY",
      }),
    ).toEqual({
      kind: "JOIN_REQUEST_DECLINED",
      params: { groupName: group, reason: "", reasonCode: "COACH_AWAY" },
    });
    expect(
      readContent("JOIN_REQUEST_DECLINED", {
        groupName: group,
        reason: "Pełna",
        reasonCode: "NOPE",
      }),
    ).toEqual({
      kind: "JOIN_REQUEST_DECLINED",
      params: { groupName: group, reason: "Pełna" },
    });
  });

  it("refuses a kind it doesn't know", () => {
    expect(() => readContent("SMS_SENT", { groupName: group })).toThrow(/not valid/);
  });

  it("refuses parameters that aren't an object", () => {
    expect(() => readContent("GROUP_ENDED", null)).toThrow(/not valid/);
    expect(() => readContent("GROUP_ENDED", ["Tenis"])).toThrow(/not valid/);
  });

  it("refuses parameters missing what the kind needs", () => {
    expect(() => readContent("GROUP_ENDED", {})).toThrow(/GROUP_ENDED/);
    expect(() => readContent("JOIN_REQUEST_DECLINED", { groupName: group })).toThrow(
      /JOIN_REQUEST_DECLINED/,
    );
    expect(() => readContent("ADDED_TO_TEAM", { roles: ["MEMBER"] })).toThrow(/ADDED_TO_TEAM/);
    expect(() =>
      readContent("SESSION_CANCELLED", { groupName: group, startsAt: "not a time", endsAt: start }),
    ).toThrow(/SESSION_CANCELLED/);
  });
});
