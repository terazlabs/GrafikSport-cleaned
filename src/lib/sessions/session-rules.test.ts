import { describe, expect, it } from "vitest";

import {
  bookingConflicts,
  changeableProblem,
  checkCapacity,
  checkCoaches,
  checkMove,
  maxCapacity,
  SessionChangeError,
} from "./session-rules";

const now = new Date("2026-11-30T12:00:00Z");
const at = (iso: string) => new Date(iso);

describe("double bookings", () => {
  const booking = {
    startsAt: at("2026-12-01T17:00:00Z"),
    endsAt: at("2026-12-01T18:00:00Z"),
    spaceId: "court-1",
    coachIds: ["anna"],
  };

  it("find the space, a coach, or both, at overlapping times", () => {
    const other = { ...booking, id: "x", coachIds: ["bartek"] };
    expect(bookingConflicts(booking, [other])).toEqual(["spaceTaken"]);
    expect(bookingConflicts(booking, [{ ...booking, id: "y", spaceId: "court-2" }])).toEqual([
      "coachTaken",
    ]);
    expect(bookingConflicts(booking, [{ ...booking, id: "z" }])).toEqual([
      "coachTaken",
      "spaceTaken",
    ]);
  });

  it("ignore sessions that only touch", () => {
    const after = {
      ...booking,
      id: "x",
      startsAt: booking.endsAt,
      endsAt: at("2026-12-01T19:00:00Z"),
    };
    expect(bookingConflicts(booking, [after])).toEqual([]);
    expect(bookingConflicts(booking, [])).toEqual([]);
  });
});

describe("whether a session can change", () => {
  const future = { startsAt: at("2026-12-01T17:00:00Z"), cancelled: false, groupEnded: false };

  it("says why not", () => {
    expect(changeableProblem(future, now)).toBeNull();
    expect(changeableProblem({ ...future, cancelled: true }, now)).toBe("cancelled");
    expect(changeableProblem({ ...future, groupEnded: true }, now)).toBe("groupEnded");
    expect(changeableProblem({ ...future, startsAt: now }, now)).toBe("started");
  });

  it("is refused with every problem named", () => {
    const error = new SessionChangeError(["spaceTaken", "coachTaken"]);
    expect(error.message).toBe("The session was not changed: spaceTaken, coachTaken.");
    expect(error.name).toBe("SessionChangeError");
  });
});

describe("moving a session", () => {
  const context = { timeZone: "Europe/Warsaw", now, choosableSpaceIds: ["court-1"] };
  const draft = { date: "2026-12-02", startMinute: 1080, durationMinutes: 60, spaceId: "court-1" };

  it("gives its new moments in the facility's time", () => {
    expect(checkMove(draft, context)).toEqual({
      target: {
        localDate: "2026-12-02",
        startsAt: at("2026-12-02T17:00:00Z"),
        endsAt: at("2026-12-02T18:00:00Z"),
        spaceId: "court-1",
      },
    });
    // Until midnight is fine.
    expect(checkMove({ ...draft, startMinute: 1380, durationMinutes: 60 }, context)).toHaveProperty(
      "target.endsAt",
      at("2026-12-02T23:00:00Z"),
    );
  });

  it("refuses invalid times, the past, daylight-saving changes and other spaces", () => {
    expect(checkMove({ ...draft, date: "2026-13-01" }, context)).toEqual({
      problems: ["timeInvalid"],
    });
    expect(checkMove({ ...draft, durationMinutes: 0, spaceId: "x" }, context)).toEqual({
      problems: ["timeInvalid", "spaceInvalid"],
    });
    expect(checkMove({ ...draft, date: "2026-11-30", startMinute: 600 }, context)).toEqual({
      problems: ["timeInPast"],
    });
    expect(checkMove({ ...draft, date: "2027-03-28", startMinute: 150 }, context)).toEqual({
      problems: ["timeOnClockChange"],
    });
    expect(checkMove({ ...draft, date: "2027-10-31", startMinute: 150 }, context)).toEqual({
      problems: ["timeOnClockChange"],
    });
    expect(checkMove({ ...draft, spaceId: "court-9" }, context)).toEqual({
      problems: ["spaceInvalid"],
    });
  });
});

describe("capacity and coaches", () => {
  it("keep capacity whole, positive, bounded and not below the list", () => {
    expect(checkCapacity(8, 8)).toEqual([]);
    expect(checkCapacity(7, 8)).toEqual(["capacityBelowList"]);
    expect(checkCapacity(0, 0)).toEqual(["capacityInvalid"]);
    expect(checkCapacity(2.5, 0)).toEqual(["capacityInvalid"]);
    expect(checkCapacity(Number.NaN, 0)).toEqual(["capacityInvalid"]);
    expect(checkCapacity(maxCapacity + 1, 0)).toEqual(["capacityInvalid"]);
  });

  it("need at least one coach, each holding the Coach role", () => {
    expect(checkCoaches(["anna"], ["anna", "bartek"])).toEqual([]);
    expect(checkCoaches([], ["anna"])).toEqual(["coachRequired"]);
    expect(checkCoaches(["anna", "zoe"], ["anna"])).toEqual(["coachInvalid"]);
  });
});
