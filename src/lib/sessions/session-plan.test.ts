import { describe, expect, it } from "vitest";

import {
  type ExistingSession,
  planGroupSessions,
  sessionKey,
  sessionsToCancelWhenEnded,
} from "./session-plan";
import type { PlannedSession } from "./session-times";

const now = new Date("2026-11-30T12:00:00Z");

function planned(date: string, change: Partial<PlannedSession> = {}): PlannedSession {
  return {
    weeklyTimeId: "tuesday",
    weekOf: "2026-11-30",
    localDate: date,
    startsAt: new Date(`${date}T17:00:00Z`),
    endsAt: new Date(`${date}T18:00:00Z`),
    spaceId: "court-1",
    clockIssue: null,
    ...change,
  };
}

function existing(id: string, from: PlannedSession, change: Partial<ExistingSession> = {}) {
  return {
    id,
    weeklyTimeId: from.weeklyTimeId,
    weekOf: from.weekOf,
    localDate: from.localDate,
    startsAt: from.startsAt,
    endsAt: from.endsAt,
    spaceId: from.spaceId,
    clockIssue: from.clockIssue,
    cancelled: false,
    moved: false,
    ...change,
  };
}

describe("planning a group's sessions", () => {
  const tuesday = planned("2026-12-01");
  const nextTuesday = planned("2026-12-08", { weekOf: "2026-12-07" });

  it("creates what is missing and nothing that exists", () => {
    expect(planGroupSessions([tuesday, nextTuesday], [], now)).toEqual({
      create: [tuesday, nextTuesday],
      move: [],
      cancel: [],
    });
    expect(planGroupSessions([tuesday, nextTuesday], [existing("a", tuesday)], now).create).toEqual(
      [nextTuesday],
    );
    expect(
      planGroupSessions(
        [tuesday, nextTuesday],
        [existing("a", tuesday), existing("b", nextTuesday)],
        now,
      ),
    ).toEqual({ create: [], move: [], cancel: [] });
  });

  it("moves a session whose weekly time changed, including only its space or flag", () => {
    const later = planned("2026-12-02", { startsAt: new Date("2026-12-02T18:00:00Z") });
    expect(planGroupSessions([later], [existing("a", tuesday)], now).move).toEqual([
      { id: "a", to: later },
    ]);
    const otherCourt = { ...tuesday, spaceId: "court-2" };
    expect(planGroupSessions([otherCourt], [existing("a", tuesday)], now).move).toHaveLength(1);
    const flagged = { ...tuesday, clockIssue: "AMBIGUOUS" as const };
    expect(planGroupSessions([flagged], [existing("a", tuesday)], now).move).toHaveLength(1);
  });

  it("leaves alone sessions that started, are cancelled or were moved by hand", () => {
    const later = planned("2026-12-02", { startsAt: new Date("2026-12-02T18:00:00Z") });
    const started = existing("a", tuesday, { startsAt: new Date("2026-11-30T11:00:00Z") });
    expect(planGroupSessions([later], [started], now)).toEqual({
      create: [],
      move: [],
      cancel: [],
    });
    expect(planGroupSessions([later], [existing("a", tuesday, { cancelled: true })], now)).toEqual({
      create: [],
      move: [],
      cancel: [],
    });
    expect(planGroupSessions([later], [existing("a", tuesday, { moved: true })], now)).toEqual({
      create: [],
      move: [],
      cancel: [],
    });
  });

  it("cancels future sessions no weekly time gives any more, but not hand-moved ones", () => {
    const removed = existing("a", tuesday);
    const handMoved = existing("b", nextTuesday, { moved: true });
    const past = existing("c", planned("2026-11-24", { weekOf: "2026-11-23" }), {
      startsAt: new Date("2026-11-24T17:00:00Z"),
    });
    const alreadyCancelled = existing("d", planned("2026-12-15", { weekOf: "2026-12-14" }), {
      cancelled: true,
    });
    expect(planGroupSessions([], [removed, handMoved, past, alreadyCancelled], now).cancel).toEqual(
      ["a"],
    );
  });

  it("identifies sessions by weekly time and week", () => {
    expect(sessionKey(tuesday)).toBe("tuesday/2026-11-30");
  });

  it("cancels every future session of an ended group", () => {
    const sessions = [
      existing("past", tuesday, { startsAt: new Date("2026-11-30T11:00:00Z") }),
      existing("future", nextTuesday),
      existing("moved", nextTuesday, { id: "moved", moved: true }),
      existing("cancelled", nextTuesday, { cancelled: true }),
    ];
    expect(sessionsToCancelWhenEnded(sessions, now)).toEqual(["future", "moved"]);
  });
});
