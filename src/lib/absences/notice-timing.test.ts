import { describe, expect, it } from "vitest";

import { noticeTiming } from "./notice-timing";

describe("noticeTiming", () => {
  it("is in time exactly the notice period before the start, and late one millisecond later", () => {
    // Session Wednesday 2 December 2026 at 18:00 Warsaw (CET, UTC+1).
    const startsAt = new Date("2026-12-02T17:00:00.000Z");
    const noticeHours = 24;

    // Tuesday 1 December 2026 at 18:00 Warsaw: exactly 24 hours before.
    expect(
      noticeTiming({ givenAt: new Date("2026-12-01T17:00:00.000Z"), startsAt, noticeHours }),
    ).toBe("inTime");
    // 18:00:00.001 on Tuesday: one millisecond too late.
    expect(
      noticeTiming({ givenAt: new Date("2026-12-01T17:00:00.001Z"), startsAt, noticeHours }),
    ).toBe("late");
  });

  it("counts instants across the spring daylight-saving change, so the boundary does not move", () => {
    // Session Sunday 28 March 2027 at 18:00 Warsaw (CEST, UTC+2, after the clocks went forward).
    const startsAt = new Date("2027-03-28T16:00:00.000Z");
    const noticeHours = 24;

    // Saturday 27 March 2027 at 17:00 Warsaw (CET, UTC+1): exactly 24 hours before, in time.
    // Wall-clock arithmetic would call 17:00 "23 hours", so this is the case that proves it.
    expect(
      noticeTiming({ givenAt: new Date("2027-03-27T16:00:00.000Z"), startsAt, noticeHours }),
    ).toBe("inTime");
    // Saturday 18:00 Warsaw (17:00 UTC): 23 hours before in instants, so late.
    expect(
      noticeTiming({ givenAt: new Date("2027-03-27T17:00:00.000Z"), startsAt, noticeHours }),
    ).toBe("late");
  });

  it("counts instants across the autumn daylight-saving change too", () => {
    // Session Sunday 25 October 2026 at 12:00 Warsaw (CET, UTC+1, after the clocks went back).
    const startsAt = new Date("2026-10-25T11:00:00.000Z");
    const noticeHours = 24;

    // Saturday 24 October 2026 at 13:00 Warsaw (CEST, UTC+2): exactly 24 hours before.
    expect(
      noticeTiming({ givenAt: new Date("2026-10-24T11:00:00.000Z"), startsAt, noticeHours }),
    ).toBe("inTime");
    expect(
      noticeTiming({ givenAt: new Date("2026-10-24T11:00:00.001Z"), startsAt, noticeHours }),
    ).toBe("late");
  });

  it("takes the facility's own notice period, whatever it is", () => {
    const startsAt = new Date("2026-12-02T17:00:00.000Z");
    // 44 hours: given exactly 44 hours before the start is in time; a
    // notice given 35 hours before (the day before at 06:00 Warsaw) is late.
    expect(
      noticeTiming({
        givenAt: new Date("2026-11-30T21:00:00.000Z"),
        startsAt,
        noticeHours: 44,
      }),
    ).toBe("inTime");
    expect(
      noticeTiming({
        givenAt: new Date("2026-12-01T06:00:00.000Z"),
        startsAt,
        noticeHours: 44,
      }),
    ).toBe("late");
  });

  it("with no notice period, a notice is in time until the start itself", () => {
    const startsAt = new Date("2026-12-02T17:00:00.000Z");
    expect(noticeTiming({ givenAt: startsAt, startsAt, noticeHours: 0 })).toBe("inTime");
    expect(
      noticeTiming({ givenAt: new Date("2026-12-02T17:00:00.001Z"), startsAt, noticeHours: 0 }),
    ).toBe("late");
  });

  it("is late for a notice given after the session has started", () => {
    const startsAt = new Date("2026-12-02T17:00:00.000Z");
    expect(
      noticeTiming({ givenAt: new Date("2026-12-02T18:00:00.000Z"), startsAt, noticeHours: 0 }),
    ).toBe("late");
  });
});
