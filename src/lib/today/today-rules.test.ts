import { describe, expect, it } from "vitest";

import {
  acceptingOverCapacity,
  isOverCapacity,
  isSubstituteCoach,
  noticeableLaterClasses,
  placesTaken,
  splitAttendance,
} from "./today-rules";

const person = (personId: string, givenName: string, familyName: string) => ({
  personId,
  givenName,
  familyName,
});

describe("splitAttendance", () => {
  const members = [
    person("m1", "Maja", "Kowalska"),
    person("m2", "Ola", "Nowak"),
    person("m3", "Ada", "Zielińska"),
  ];
  const names = new Map(
    members.map((p) => [p.personId, { givenName: p.givenName, familyName: p.familyName }]),
  );

  it("lists members with no notice as coming, and the drop-ins and make-ups with their badge", () => {
    const { coming, absent } = splitAttendance({
      members,
      enrolments: [
        { ...person("d1", "Tomek", "Wójcik") },
        { ...person("u1", "Lena", "Kaczmarek"), makeUp: true },
      ],
      notices: [],
      names,
    });
    expect(absent).toEqual([]);
    expect(coming.map((p) => [p.familyName, p.kind])).toEqual([
      ["Kaczmarek", "makeUp"],
      ["Kowalska", "member"],
      ["Nowak", "member"],
      ["Wójcik", "dropIn"],
      ["Zielińska", "member"],
    ]);
  });

  it("moves a member with an in-time or a late notice under absences, marked, and out of who is coming", () => {
    const { coming, absent } = splitAttendance({
      members,
      enrolments: [],
      notices: [
        { noticeId: "n1", personId: "m1", inTime: true },
        { noticeId: "n2", personId: "m2", inTime: false },
      ],
      names,
    });
    expect(coming.map((p) => p.personId)).toEqual(["m3"]);
    expect(absent).toEqual([
      { noticeId: "n1", personId: "m1", givenName: "Maja", familyName: "Kowalska", inTime: true },
      { noticeId: "n2", personId: "m2", givenName: "Ola", familyName: "Nowak", inTime: false },
    ]);
  });

  it("lists a person once even when they are both a member and an enrolment", () => {
    const { coming } = splitAttendance({
      members: [person("m1", "Maja", "Kowalska")],
      enrolments: [{ ...person("m1", "Maja", "Kowalska") }],
      notices: [],
      names,
    });
    expect(coming.map((p) => p.personId)).toEqual(["m1"]);
  });
});

describe("placesTaken", () => {
  it("frees the places of in-time notices only: a late notice keeps its place", () => {
    expect(placesTaken({ listed: 10, inTimeNotices: 2 })).toBe(8);
    expect(placesTaken({ listed: 10, inTimeNotices: 0 })).toBe(10);
  });
});

describe("the capacity bar's over state", () => {
  it("is over only above the capacity", () => {
    expect(isOverCapacity(10, 10)).toBe(false);
    expect(isOverCapacity(11, 10)).toBe(true);
  });

  it("warns before an accept that would take the class over its capacity", () => {
    expect(acceptingOverCapacity(9, 10)).toBe(false);
    expect(acceptingOverCapacity(10, 10)).toBe(true);
  });
});

describe("isSubstituteCoach", () => {
  it("is true for a coach of this class who is not a coach of the group", () => {
    expect(
      isSubstituteCoach({ personId: "c2", sessionCoachIds: ["c2"], groupCoachIds: ["c1"] }),
    ).toBe(true);
  });

  it("is false for the group's own coach, or for someone who does not coach the class", () => {
    expect(
      isSubstituteCoach({ personId: "c1", sessionCoachIds: ["c1"], groupCoachIds: ["c1"] }),
    ).toBe(false);
    expect(
      isSubstituteCoach({ personId: "c3", sessionCoachIds: ["c1"], groupCoachIds: ["c1"] }),
    ).toBe(false);
  });
});

describe("noticeableLaterClasses", () => {
  const now = new Date("2026-12-01T10:00:00.000Z");
  const later = (
    sessionId: string,
    localDate: string,
    overrides: Partial<{
      startsAt: Date;
      cancelled: boolean;
      onList: boolean;
      noticed: boolean;
    }> = {},
  ) => ({
    sessionId,
    localDate,
    startsAt: new Date("2026-12-08T17:00:00.000Z"),
    cancelled: false,
    onList: true,
    noticed: false,
    ...overrides,
  });

  it("offers the member's later classes that are on their list, not noticed, not cancelled and not started, by date", () => {
    const offered = noticeableLaterClasses(
      [
        later("s3", "2026-12-10"),
        later("s2", "2026-12-08"),
        later("today", "2026-12-01", { startsAt: new Date("2026-12-01T18:00:00.000Z") }),
        later("started", "2026-11-30", { startsAt: new Date("2026-11-30T18:00:00.000Z") }),
        later("noticed", "2026-12-09", { noticed: true }),
        later("cancelled", "2026-12-11", { cancelled: true }),
        later("notOnList", "2026-12-12", { onList: false }),
        later("here", "2026-12-07"),
      ],
      { now, exceptSessionId: "here" },
    );
    expect(offered.map((session) => session.sessionId)).toEqual(["today", "s2", "s3"]);
  });
});
