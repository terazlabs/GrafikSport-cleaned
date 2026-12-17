import { describe, expect, it } from "vitest";

import { sessionTone } from "./session-tone";

const ordinary = { cancelled: false, coachCount: 1, onList: 6, capacity: 8 };

describe("sessionTone", () => {
  it("is a plain class when it has a coach and free places, painted in its coach's colour", () => {
    expect(sessionTone(ordinary)).toBe("class");
    expect(sessionTone({ ...ordinary, onList: 8 })).toBe("class");
  });

  it("is over the limit when more people are on the list than places (an amber word chip)", () => {
    expect(sessionTone({ ...ordinary, onList: 9 })).toBe("overLimit");
  });

  it("is a class with no coach when nobody coaches it (a red border and its word)", () => {
    expect(sessionTone({ ...ordinary, coachCount: 0 })).toBe("noCoach");
  });

  it("is cancelled whatever else is true, so a cancelled class never shows another problem", () => {
    expect(sessionTone({ ...ordinary, cancelled: true, coachCount: 0, onList: 9 })).toBe(
      "cancelled",
    );
  });

  it("shows no coach before over the limit", () => {
    expect(sessionTone({ ...ordinary, coachCount: 0, onList: 9 })).toBe("noCoach");
  });
});
