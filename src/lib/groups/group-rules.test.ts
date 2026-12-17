import { describe, expect, it } from "vitest";

import {
  checkGroupDraft,
  checkLevelChange,
  coversDate,
  endsOnWhenGroupEnds,
  GroupChangeError,
  type GroupContext,
  type GroupDraft,
  isCurrentMembership,
  isEnrollmentMode,
  type WeeklyTimeDraft,
} from "./group-rules";

const tuesday18: WeeklyTimeDraft = {
  id: null,
  dayOfWeek: 2,
  startMinute: 18 * 60,
  durationMinutes: 60,
  spaceId: "court-1",
};
const thursday18: WeeklyTimeDraft = { ...tuesday18, dayOfWeek: 4 };

const draft: GroupDraft = {
  name: { pl: "Tenis juniorzy", en: "Junior tennis", uk: null },
  description: null,
  capacity: 8,
  levelId: "entry",
  enrollmentMode: "MEMBERS",
  coachIds: ["coach-a"],
  weeklyTimes: [tuesday18, thursday18],
};

const context: GroupContext = {
  levelIds: ["entry", "medium"],
  choosableSpaceIds: ["court-1", "court-2"],
  coachIds: ["coach-a", "coach-b"],
  otherGroupTimes: [],
  currentMembers: 0,
  weeklyTimeIds: [],
};

describe("checking a group", () => {
  it("accepts a group with a level, a coach and two weekly times", () => {
    expect(checkGroupDraft(draft, context)).toEqual([]);
  });

  it("needs one of the facility's levels and a known enrollment mode", () => {
    expect(
      checkGroupDraft(
        { ...draft, levelId: "other-facility", enrollmentMode: "SOMETIMES" as "MEMBERS" },
        context,
      ),
    ).toEqual(["levelInvalid", "enrollmentModeInvalid"]);
    expect(["MEMBERS", "DROP_INS", "BOTH", "members", 1].map(isEnrollmentMode)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it.each([0, -1, 2.5, 501, Number.NaN])("refuses a capacity of %d", (capacity) => {
    expect(checkGroupDraft({ ...draft, capacity }, context)).toEqual(["capacityInvalid"]);
  });

  it("accepts capacities 1 and 500", () => {
    expect(checkGroupDraft({ ...draft, capacity: 1 }, context)).toEqual([]);
    expect(checkGroupDraft({ ...draft, capacity: 500 }, context)).toEqual([]);
  });

  it("can't set the capacity below the current members, but exactly at it", () => {
    const withMembers = { ...context, currentMembers: 6 };
    expect(checkGroupDraft({ ...draft, capacity: 5 }, withMembers)).toEqual([
      "capacityBelowMembers",
    ]);
    expect(checkGroupDraft({ ...draft, capacity: 6 }, withMembers)).toEqual([]);
  });

  it("needs at least one coach, each holding the Coach role here", () => {
    expect(checkGroupDraft({ ...draft, coachIds: [] }, context)).toEqual(["coachRequired"]);
    expect(checkGroupDraft({ ...draft, coachIds: ["coach-a", "member"] }, context)).toEqual([
      "coachInvalid",
    ]);
    expect(checkGroupDraft({ ...draft, coachIds: ["coach-a", "coach-b"] }, context)).toEqual([]);
  });

  it("needs at least one valid weekly time in an active space", () => {
    expect(checkGroupDraft({ ...draft, weeklyTimes: [] }, context)).toEqual(["weeklyTimeRequired"]);
    expect(
      checkGroupDraft(
        { ...draft, weeklyTimes: [{ ...tuesday18, startMinute: 23 * 60, durationMinutes: 61 }] },
        context,
      ),
    ).toEqual(["weeklyTimeInvalid"]);
    expect(
      checkGroupDraft({ ...draft, weeklyTimes: [{ ...tuesday18, spaceId: "archived" }] }, context),
    ).toEqual(["spaceInvalid"]);
  });

  it("refuses the group's own weekly times overlapping, but not touching", () => {
    const overlapping = { ...tuesday18, startMinute: 18 * 60 + 30, spaceId: "court-2" };
    expect(checkGroupDraft({ ...draft, weeklyTimes: [overlapping, tuesday18] }, context)).toEqual([
      "weeklyTimesOverlap",
    ]);
    const after = { ...tuesday18, startMinute: 19 * 60 };
    expect(checkGroupDraft({ ...draft, weeklyTimes: [tuesday18, after] }, context)).toEqual([]);
  });

  it("refuses a space another running group uses at an overlapping time", () => {
    const other = { ...tuesday18, startMinute: 18 * 60 + 45, coachIds: ["coach-b"] };
    expect(checkGroupDraft(draft, { ...context, otherGroupTimes: [other] })).toEqual([
      "spaceTaken",
    ]);
    // The same time in another space, or right after, is fine.
    expect(
      checkGroupDraft(draft, {
        ...context,
        otherGroupTimes: [
          { ...other, spaceId: "court-2" },
          { ...other, startMinute: 19 * 60 },
        ],
      }),
    ).toEqual([]);
  });

  it("refuses a coach who has another running group at an overlapping time", () => {
    const other = { ...thursday18, spaceId: "court-2", coachIds: ["coach-a"] };
    expect(checkGroupDraft(draft, { ...context, otherGroupTimes: [other] })).toEqual([
      "coachTaken",
    ]);
  });

  it("only changes the group's own weekly times, each once", () => {
    const own = { ...context, weeklyTimeIds: ["time-1"] };
    expect(
      checkGroupDraft({ ...draft, weeklyTimes: [{ ...tuesday18, id: "time-1" }] }, own),
    ).toEqual([]);
    expect(
      checkGroupDraft({ ...draft, weeklyTimes: [{ ...tuesday18, id: "someone-elses" }] }, own),
    ).toEqual(["notFound"]);
    expect(
      checkGroupDraft(
        {
          ...draft,
          weeklyTimes: [
            { ...tuesday18, id: "time-1" },
            { ...thursday18, id: "time-1" },
          ],
        },
        own,
      ),
    ).toEqual(["notFound"]);
  });

  it("names every problem at once", () => {
    expect(
      checkGroupDraft(
        { ...draft, levelId: "x", capacity: 0, coachIds: [], weeklyTimes: [] },
        context,
      ).sort(),
    ).toEqual(["capacityInvalid", "coachRequired", "levelInvalid", "weeklyTimeRequired"]);
    expect(new GroupChangeError(["ended", "notFound"]).message).toBe(
      "The group was not changed: ended, notFound.",
    );
  });

  it("sets a level only to one of the facility's levels", () => {
    expect(checkLevelChange("medium", context.levelIds)).toEqual([]);
    expect(checkLevelChange("elsewhere", context.levelIds)).toEqual(["levelInvalid"]);
  });
});

describe("memberships", () => {
  const joinedTuesday = { startsOn: "2026-12-01", endsOn: null };
  const leftFrom15th = { startsOn: "2026-12-01", endsOn: "2026-12-15" };

  it("cover classes from their first date up to, not including, their end", () => {
    expect(coversDate(joinedTuesday, "2026-11-30")).toBe(false);
    expect(coversDate(joinedTuesday, "2026-12-01")).toBe(true);
    expect(coversDate(joinedTuesday, "2027-06-01")).toBe(true);
    expect(coversDate(leftFrom15th, "2026-12-14")).toBe(true);
    expect(coversDate(leftFrom15th, "2026-12-15")).toBe(false);
  });

  it("are current until they have ended, including one starting later", () => {
    expect(isCurrentMembership(joinedTuesday, "2026-11-20")).toBe(true);
    expect(isCurrentMembership(leftFrom15th, "2026-12-14")).toBe(true);
    expect(isCurrentMembership(leftFrom15th, "2026-12-15")).toBe(false);
  });

  describe("when the group ends today", () => {
    const today = "2026-12-10";

    it("an open membership ends tomorrow, still covering today", () => {
      expect(endsOnWhenGroupEnds(joinedTuesday, today)).toBe("2026-12-11");
    });

    it("one ending later ends tomorrow too", () => {
      expect(endsOnWhenGroupEnds(leftFrom15th, today)).toBe("2026-12-11");
    });

    it("one that hasn't started ends on its start date, covering nothing", () => {
      expect(endsOnWhenGroupEnds({ startsOn: "2026-12-17", endsOn: null }, today)).toBe(
        "2026-12-17",
      );
    });

    it("one ending by tomorrow anyway is left alone", () => {
      expect(endsOnWhenGroupEnds({ startsOn: "2026-12-01", endsOn: "2026-12-11" }, today)).toBe(
        null,
      );
      expect(endsOnWhenGroupEnds({ startsOn: "2026-11-01", endsOn: "2026-11-20" }, today)).toBe(
        null,
      );
    });
  });
});
