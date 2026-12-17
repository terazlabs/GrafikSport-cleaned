import { describe, expect, it } from "vitest";

import { type ScheduleAddress, scheduleHref } from "./schedule-address";

const facilityId = "11111111-1111-4111-8111-111111111111";
const coachId = "22222222-2222-4222-8222-222222222222";
const levelId = "33333333-3333-4333-8333-333333333333";

const address: ScheduleAddress = {
  view: "week",
  date: "2026-12-02",
  coachId: null,
  spaceId: null,
  levelId: null,
  sessionId: null,
};

describe("scheduleHref", () => {
  it("names the view and the date, and nothing that is not set", () => {
    expect(scheduleHref(facilityId, address)).toBe(
      `/facilities/${facilityId}/schedule?view=week&date=2026-12-02`,
    );
  });

  it("keeps the filters and the open session when the view changes", () => {
    expect(
      scheduleHref(facilityId, {
        ...address,
        view: "month",
        coachId,
        levelId,
        sessionId: coachId,
      }),
    ).toBe(
      `/facilities/${facilityId}/schedule?view=month&date=2026-12-02&coach=${coachId}&level=${levelId}&session=${coachId}`,
    );
  });

  it("adds a fragment only when one is asked for, so a return path never carries one", () => {
    expect(scheduleHref(facilityId, address, "#session-panel")).toBe(
      `/facilities/${facilityId}/schedule?view=week&date=2026-12-02#session-panel`,
    );
  });
});
