import { describe, expect, it } from "vitest";

import { creditAction, creditDaysLeft, isInTimeAt, noticeDeadline } from "./my-week-rules";

describe("noticeDeadline", () => {
  it("is the class's start less the facility's notice period, as an instant", () => {
    const startsAt = new Date("2026-12-04T17:00:00.000Z");
    expect(noticeDeadline({ startsAt, noticeHours: 24 })).toEqual(
      new Date("2026-12-03T17:00:00.000Z"),
    );
    expect(noticeDeadline({ startsAt, noticeHours: 0 })).toEqual(startsAt);
  });
});

describe("isInTimeAt", () => {
  const deadline = new Date("2026-12-03T17:00:00.000Z");

  it("is in time at the deadline itself, the boundary being inclusive", () => {
    expect(isInTimeAt({ now: deadline, deadline })).toBe(true);
  });

  it("is in time before the deadline, and late one millisecond after it", () => {
    expect(isInTimeAt({ now: new Date("2026-12-03T16:59:59.999Z"), deadline })).toBe(true);
    expect(isInTimeAt({ now: new Date("2026-12-03T17:00:00.001Z"), deadline })).toBe(false);
  });
});

describe("creditDaysLeft", () => {
  it("counts the days to the last day, and is zero on that day or after it", () => {
    expect(creditDaysLeft({ today: "2026-12-01", expiresOn: "2026-12-04" })).toBe(3);
    expect(creditDaysLeft({ today: "2026-12-04", expiresOn: "2026-12-04" })).toBe(0);
    expect(creditDaysLeft({ today: "2026-12-06", expiresOn: "2026-12-04" })).toBe(0);
  });
});

describe("creditAction", () => {
  it("books straight into a class with a free place, and sends a request to a full one", () => {
    expect(creditAction(1)).toBe("book");
    expect(creditAction(0)).toBe("request");
    expect(creditAction(-2)).toBe("request");
  });
});
