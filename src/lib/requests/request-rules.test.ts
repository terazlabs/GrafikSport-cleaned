import { describe, expect, it } from "vitest";

import {
  checkCapacity,
  checkDeclineReason,
  checkJoinable,
  declineReasonMaxLength,
  endsOnFor,
  planJoin,
  planLeave,
  startsOnFor,
  takesMembers,
} from "./request-rules";

describe("checkJoinable", () => {
  it("refuses an ended group and a drop-ins-only group, and accepts the rest", () => {
    expect(checkJoinable({ ended: true, enrollmentMode: "MEMBERS" })).toEqual(["ended"]);
    expect(checkJoinable({ ended: false, enrollmentMode: "DROP_INS" })).toEqual(["dropInsOnly"]);
    expect(checkJoinable({ ended: false, enrollmentMode: "MEMBERS" })).toEqual([]);
    expect(checkJoinable({ ended: false, enrollmentMode: "BOTH" })).toEqual([]);
  });

  it("says a drop-ins-only group takes no members at all", () => {
    expect(takesMembers("DROP_INS")).toBe(false);
    expect(takesMembers("MEMBERS")).toBe(true);
    expect(takesMembers("BOTH")).toBe(true);
  });
});

describe("checkDeclineReason", () => {
  it("needs a reason, trimmed, of at most 300 characters", () => {
    expect(checkDeclineReason("  Pełna grupa  ")).toEqual({ ok: true, reason: "Pełna grupa" });
    expect(checkDeclineReason("")).toEqual({ ok: false, problems: ["reasonRequired"] });
    expect(checkDeclineReason("   ")).toEqual({ ok: false, problems: ["reasonRequired"] });
    expect(checkDeclineReason(undefined)).toEqual({ ok: false, problems: ["reasonRequired"] });
  });

  it("counts characters, not UTF-16 units, at the limit", () => {
    const atLimit = "ł".repeat(declineReasonMaxLength);
    expect(checkDeclineReason(atLimit)).toEqual({ ok: true, reason: atLimit });
    expect(checkDeclineReason(`${atLimit}x`)).toEqual({
      ok: false,
      problems: ["reasonTooLong"],
    });
    // One astral character (two UTF-16 units) is still one character.
    const emoji = "😀".repeat(declineReasonMaxLength);
    expect(checkDeclineReason(emoji).ok).toBe(true);
  });
});

describe("checkCapacity", () => {
  it("is fine with a place left, and refuses a full group without confirmation", () => {
    expect(checkCapacity(7, 8, false)).toEqual([]);
    expect(checkCapacity(8, 8, false)).toEqual(["full"]);
    expect(checkCapacity(9, 8, false)).toEqual(["full"]);
  });

  it("lets a confirmed acceptance go beyond capacity", () => {
    expect(checkCapacity(8, 8, true)).toEqual([]);
  });
});

describe("from the next class", () => {
  const today = "2026-12-01";

  it("starts from the next class, or tomorrow when there is none", () => {
    expect(startsOnFor("2026-12-03", today)).toBe("2026-12-03");
    expect(startsOnFor("2026-12-01", today)).toBe("2026-12-01");
    expect(startsOnFor(null, today)).toBe("2026-12-02");
  });

  it("ends at the next class, or tomorrow when there is none", () => {
    expect(endsOnFor("2026-11-01", "2026-12-03", today)).toBe("2026-12-03");
    expect(endsOnFor("2026-11-01", null, today)).toBe("2026-12-02");
  });

  it("never ends before its own start, so a membership that hasn't started ends empty", () => {
    expect(endsOnFor("2026-12-08", "2026-12-01", today)).toBe("2026-12-08");
    expect(endsOnFor("2026-12-08", null, today)).toBe("2026-12-08");
  });
});

describe("planJoin", () => {
  const closed = { id: "old", startsOn: "2026-11-01", endsOn: "2026-12-10" };

  it("does nothing when an open membership exists, even one starting later", () => {
    expect(planJoin([{ id: "open", startsOn: "2026-12-20", endsOn: null }], "2026-12-03")).toEqual({
      kind: "alreadyMember",
    });
  });

  it("reopens a membership that still covers classes from the new start", () => {
    expect(planJoin([closed], "2026-12-03")).toEqual({ kind: "reopen", membershipId: "old" });
  });

  it("starts a new membership when the old one ended before the new start", () => {
    expect(planJoin([closed], "2026-12-10")).toEqual({ kind: "startNew" });
    expect(planJoin([], "2026-12-03")).toEqual({ kind: "startNew" });
  });
});

describe("planLeave", () => {
  const open = { id: "open", startsOn: "2026-11-01", endsOn: null };
  const ending = { id: "ending", startsOn: "2026-11-01", endsOn: "2026-12-03" };
  const past = { id: "past", startsOn: "2026-09-01", endsOn: "2026-10-01" };

  it("ends the open membership, even one that starts later", () => {
    expect(planLeave([past, open])).toEqual({
      kind: "end",
      membershipId: "open",
      startsOn: "2026-11-01",
    });
    expect(planLeave([{ id: "later", startsOn: "2026-12-08", endsOn: null }])).toEqual({
      kind: "end",
      membershipId: "later",
      startsOn: "2026-12-08",
    });
  });

  it("changes nothing for a membership that is already ending, or has ended", () => {
    expect(planLeave([ending])).toEqual({ kind: "alreadyEnding" });
    expect(planLeave([past, ending])).toEqual({ kind: "alreadyEnding" });
    expect(planLeave([past])).toEqual({ kind: "alreadyEnding" });
  });

  it("finds nothing to leave for someone who was never in the group", () => {
    expect(planLeave([])).toEqual({ kind: "notMember" });
  });
});
