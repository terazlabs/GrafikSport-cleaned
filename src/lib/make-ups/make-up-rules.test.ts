import { describe, expect, it } from "vitest";

import { localDateIn } from "@/lib/groups/local-date";

import {
  cancelOutcome,
  countInMonth,
  decideLateGrant,
  decideMakeUpBooking,
  expiryOf,
  isMonth,
  isSpent,
  type MakeUpBookingFacts,
  monthBounds,
  monthOf,
  withinValidity,
} from "./make-up-rules";

const warsaw = (instant: string) => localDateIn("Europe/Warsaw", new Date(instant));

describe("expiry and validity", () => {
  it("counts the expiry from the missed class: 3 December plus 30 days is 2 January", () => {
    expect(expiryOf("2026-12-03", 30)).toBe("2027-01-02");
  });

  it("adds whole days across the spring daylight-saving change, not hours", () => {
    // Poland changes its clocks on 28 March 2027; the expiry is still a date.
    expect(expiryOf("2027-03-10", 30)).toBe("2027-04-09");
    expect(expiryOf("2027-03-27", 1)).toBe("2027-03-28");
  });

  it("accepts a make-up that starts on the expiry date at 23:00 local time (summer time)", () => {
    const expiresOn = expiryOf("2027-03-10", 30);
    // 23:00 CEST on 9 April 2027 is 21:00 UTC.
    const startsAt = "2027-04-09T21:00:00.000Z";
    expect(withinValidity(warsaw(startsAt), expiresOn)).toBe(true);
  });

  it("refuses a make-up that starts the day after the expiry date, 30 minutes past midnight (summer time)", () => {
    const expiresOn = expiryOf("2027-03-10", 30);
    // 00:30 CEST on 10 April 2027 is 22:30 UTC on 9 April: the UTC date is still
    // the 9th, but the facility's date is the 10th, which is refused.
    const startsAt = "2027-04-09T22:30:00.000Z";
    expect(withinValidity(warsaw(startsAt), expiresOn)).toBe(false);
  });

  it("uses the facility's local date, not the UTC date, at the start of the day after", () => {
    const expiresOn = expiryOf("2027-03-10", 30);
    // 01:30 CEST on 10 April is 23:30 UTC on 9 April.
    expect(withinValidity(warsaw("2027-04-09T23:30:00.000Z"), expiresOn)).toBe(false);
  });

  it("accepts and refuses on the same rule after the autumn change (winter time)", () => {
    const expiresOn = "2027-01-02";
    // 23:00 CET on 2 January is 22:00 UTC; 00:30 CET on 3 January is 23:30 UTC on the 2nd.
    expect(withinValidity(warsaw("2027-01-02T22:00:00.000Z"), expiresOn)).toBe(true);
    expect(withinValidity(warsaw("2027-01-02T23:30:00.000Z"), expiresOn)).toBe(false);
  });
});

describe("calendar months", () => {
  it("recognises a month written YYYY-MM only", () => {
    expect(isMonth("2026-12")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
    expect(isMonth("2026-1")).toBe(false);
    expect(isMonth(202612)).toBe(false);
  });

  it("gives the month of a local date, and its bounds to the first day of the next month", () => {
    expect(monthOf("2026-12-31")).toBe("2026-12");
    expect(monthBounds("2026-12")).toEqual({ from: "2026-12-01", until: "2027-01-01" });
    expect(monthBounds("2027-06")).toEqual({ from: "2027-06-01", until: "2027-07-01" });
  });

  it("counts absences on 31 December and 1 January in different months", () => {
    const dates = ["2026-12-31", "2027-01-01"];
    expect(countInMonth(dates, "2026-12")).toBe(1);
    expect(countInMonth(dates, "2027-01")).toBe(1);
    expect(countInMonth(dates, "2027-02")).toBe(0);
  });
});

describe("the notice deadline for cancelling a make-up", () => {
  const startsAt = new Date("2026-12-03T17:00:00.000Z"); // 18:00 in Warsaw
  const noticeHours = 24;

  it("returns the credit at the deadline itself, and uses it one millisecond later", () => {
    const deadline = new Date("2026-12-02T17:00:00.000Z");
    expect(cancelOutcome({ now: deadline, startsAt, noticeHours })).toBe("returned");
    expect(cancelOutcome({ now: new Date(deadline.getTime() + 1), startsAt, noticeHours })).toBe(
      "used",
    );
  });

  it("returns the credit well before the deadline, and uses it after the class has started", () => {
    expect(
      cancelOutcome({ now: new Date("2026-11-30T10:00:00.000Z"), startsAt, noticeHours }),
    ).toBe("returned");
    expect(
      cancelOutcome({ now: new Date("2026-12-03T17:30:00.000Z"), startsAt, noticeHours }),
    ).toBe("used");
  });

  it("keeps the deadline an instant across the spring daylight-saving change", () => {
    // Class at 18:00 CEST on Sunday 28 March 2027 (16:00 UTC). The clocks change
    // at 01:00 UTC that day, inside the 24 hours before it, so the deadline is
    // 24 hours of elapsed time earlier: 17:00 CET on Saturday, not 18:00.
    const classStart = new Date("2027-03-28T16:00:00.000Z");
    const deadline = new Date("2027-03-27T16:00:00.000Z");
    expect(cancelOutcome({ now: deadline, startsAt: classStart, noticeHours: 24 })).toBe(
      "returned",
    );
    expect(
      cancelOutcome({
        now: new Date(deadline.getTime() + 1),
        startsAt: classStart,
        noticeHours: 24,
      }),
    ).toBe("used");
  });
});

describe("spent credits", () => {
  it("treats a booked or used credit as spent, and an unused or withdrawn one as not", () => {
    expect(isSpent("BOOKED")).toBe(true);
    expect(isSpent("USED")).toBe(true);
    expect(isSpent("UNUSED")).toBe(false);
    expect(isSpent("WITHDRAWN")).toBe(false);
  });
});

describe("booking a make-up", () => {
  const open: MakeUpBookingFacts = {
    mayBook: true,
    creditStatus: "UNUSED",
    bookedHere: false,
    expired: false,
    sessionCancelled: false,
    sessionStarted: false,
    groupEnded: false,
    onList: false,
    alreadyBooked: false,
    alreadyWaiting: false,
    openPlaces: 2,
  };

  it("gives a place when the class has one free", () => {
    expect(decideMakeUpBooking(open)).toEqual({ kind: "place" });
  });

  it("asks to join the class when it is full, and when it is over capacity", () => {
    expect(decideMakeUpBooking({ ...open, openPlaces: 0 })).toEqual({ kind: "request" });
    expect(decideMakeUpBooking({ ...open, openPlaces: -1 })).toEqual({ kind: "request" });
  });

  it("refuses a person who may not book it, before anything else is said", () => {
    expect(
      decideMakeUpBooking({ ...open, mayBook: false, creditStatus: "USED", expired: true }),
    ).toEqual({ kind: "refused", problem: "notAllowed" });
  });

  it("answers a repeat for the same session without a second place or request", () => {
    expect(decideMakeUpBooking({ ...open, bookedHere: true })).toEqual({
      kind: "already",
      as: "place",
    });
    expect(decideMakeUpBooking({ ...open, bookedHere: true, alreadyWaiting: true })).toEqual({
      kind: "already",
      as: "request",
    });
  });

  it("refuses a credit that is booked or used elsewhere, or withdrawn", () => {
    for (const creditStatus of ["BOOKED", "USED", "WITHDRAWN"] as const) {
      expect(decideMakeUpBooking({ ...open, creditStatus })).toEqual({
        kind: "refused",
        problem: "creditUsed",
      });
    }
  });

  it("refuses a cancelled, started or ended class", () => {
    expect(decideMakeUpBooking({ ...open, sessionCancelled: true })).toEqual({
      kind: "refused",
      problem: "sessionCancelled",
    });
    expect(decideMakeUpBooking({ ...open, sessionStarted: true })).toEqual({
      kind: "refused",
      problem: "sessionStarted",
    });
    expect(decideMakeUpBooking({ ...open, groupEnded: true })).toEqual({
      kind: "refused",
      problem: "groupEnded",
    });
  });

  it("refuses a class taken on the group's own list, and a class for which the credit has expired", () => {
    expect(decideMakeUpBooking({ ...open, onList: true })).toEqual({
      kind: "refused",
      problem: "alreadyOnList",
    });
    expect(decideMakeUpBooking({ ...open, expired: true })).toEqual({
      kind: "refused",
      problem: "creditExpired",
    });
  });

  it("answers a holder who already has a place or a request, without a second one", () => {
    expect(decideMakeUpBooking({ ...open, alreadyBooked: true })).toEqual({
      kind: "already",
      as: "place",
    });
    expect(decideMakeUpBooking({ ...open, alreadyWaiting: true })).toEqual({
      kind: "already",
      as: "request",
    });
  });
});

describe("a credit for a late notice", () => {
  const granted = {
    manages: true,
    noticeActive: true,
    inTime: false,
    alreadyGranted: false,
    sessionCancelled: false,
  };

  it("is granted by the group's coach or a coordinator, for a late notice that stands", () => {
    expect(decideLateGrant(granted)).toEqual({ kind: "allowed" });
  });

  it("refuses anyone else first", () => {
    expect(decideLateGrant({ ...granted, manages: false, inTime: true })).toEqual({
      kind: "refused",
      problem: "notAllowed",
    });
  });

  it("refuses a withdrawn notice, a cancelled class, an in-time notice and a second grant", () => {
    expect(decideLateGrant({ ...granted, noticeActive: false })).toEqual({
      kind: "refused",
      problem: "noticeWithdrawn",
    });
    expect(decideLateGrant({ ...granted, sessionCancelled: true })).toEqual({
      kind: "refused",
      problem: "sessionCancelled",
    });
    expect(decideLateGrant({ ...granted, inTime: true })).toEqual({
      kind: "refused",
      problem: "notLate",
    });
    expect(decideLateGrant({ ...granted, alreadyGranted: true })).toEqual({
      kind: "refused",
      problem: "alreadyGranted",
    });
  });
});
