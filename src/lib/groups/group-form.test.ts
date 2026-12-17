import { describe, expect, it } from "vitest";

import {
  draftFromValues,
  emptyGroupValues,
  type GroupFormValues,
  groupValues,
  readGroupForm,
  refusedForm,
} from "./group-form";
import type { Group } from "./groups";

function form(entries: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    for (const item of typeof value === "string" ? [value] : value) data.append(key, item);
  }
  return data;
}

const juniorTennis = {
  "name.pl": "  Tenis juniorzy ",
  "name.en": "Junior tennis",
  "name.uk": "",
  "description.pl": "",
  "description.en": "",
  "description.uk": "",
  capacity: "8",
  level: "level-1",
  enrollmentMode: "MEMBERS",
  coach: ["coach-a", "coach-b", "coach-a"],
  "times.0.id": "",
  "times.0.day": "2",
  "times.0.start": "18:00",
  "times.0.end": "19:30",
  "times.0.space": "court-1",
  "times.3.id": "time-9",
  "times.3.day": "4",
  "times.3.start": "18:00",
  "times.3.end": "19:30",
  "times.3.space": "court-1",
};

describe("the group form", () => {
  it("reads what was typed, weekly time rows in order and each coach once", () => {
    const values = readGroupForm(form(juniorTennis));

    expect(values.name).toEqual({ pl: "  Tenis juniorzy ", en: "Junior tennis", uk: "" });
    expect(values.coachIds).toEqual(["coach-a", "coach-b"]);
    expect(values.times.map((time) => [time.id, time.day])).toEqual([
      ["", "2"],
      ["time-9", "4"],
    ]);
  });

  it("turns it into a draft: trimmed names, times in minutes, new and kept times", () => {
    const result = draftFromValues(readGroupForm(form(juniorTennis)));

    expect(result).toEqual({
      ok: true,
      draft: {
        name: { pl: "Tenis juniorzy", en: "Junior tennis", uk: null },
        description: null,
        capacity: 8,
        levelId: "level-1",
        enrollmentMode: "MEMBERS",
        coachIds: ["coach-a", "coach-b"],
        weeklyTimes: [
          { id: null, dayOfWeek: 2, startMinute: 1080, durationMinutes: 90, spaceId: "court-1" },
          {
            id: "time-9",
            dayOfWeek: 4,
            startMinute: 1080,
            durationMinutes: 90,
            spaceId: "court-1",
          },
        ],
      },
    });
  });

  it("leaves out fully empty weekly time rows", () => {
    const result = draftFromValues(
      readGroupForm(
        form({
          ...juniorTennis,
          "times.5.id": "",
          "times.5.day": "",
          "times.5.start": "",
          "times.5.end": "",
          "times.5.space": "",
        }),
      ),
    );
    expect(result.ok && result.draft.weeklyTimes).toHaveLength(2);
  });

  it("refuses a missing Polish name, even with translations", () => {
    expect(draftFromValues(readGroupForm(form({ ...juniorTennis, "name.pl": "   " })))).toEqual({
      ok: false,
      problems: ["nameRequired"],
    });
  });

  it("refuses names and descriptions that are too long", () => {
    const result = draftFromValues(
      readGroupForm(
        form({
          ...juniorTennis,
          "name.uk": "я".repeat(101),
          "description.pl": "x".repeat(1001),
        }),
      ),
    );
    expect(result).toEqual({ ok: false, problems: ["nameTooLong", "descriptionTooLong"] });
  });

  it("keeps a description in three languages, and needs the Polish one if translated", () => {
    const described = draftFromValues(
      readGroupForm(
        form({ ...juniorTennis, "description.pl": "Dla dzieci", "description.uk": "Для дітей" }),
      ),
    );
    expect(described.ok && described.draft.description).toEqual({
      pl: "Dla dzieci",
      en: null,
      uk: "Для дітей",
    });

    expect(
      draftFromValues(readGroupForm(form({ ...juniorTennis, "description.en": "For kids" }))),
    ).toEqual({ ok: false, problems: ["descriptionNeedsPolish"] });
  });

  it.each(["", "eight", "-1", "2.5", "12345"])("refuses a capacity of %j", (capacity) => {
    expect(draftFromValues(readGroupForm(form({ ...juniorTennis, capacity })))).toEqual({
      ok: false,
      problems: ["capacityInvalid"],
    });
  });

  it("refuses an unknown enrollment mode", () => {
    expect(
      draftFromValues(readGroupForm(form({ ...juniorTennis, enrollmentMode: "ALWAYS" }))),
    ).toEqual({ ok: false, problems: ["enrollmentModeInvalid"] });
  });

  it.each([
    ["no day", { "times.0.day": "" }],
    ["day 8", { "times.0.day": "8" }],
    ["no start", { "times.0.start": "" }],
    ["an end before the start", { "times.0.end": "17:00" }],
    ["no space", { "times.0.space": "" }],
  ])("refuses a weekly time with %s, once however many rows are wrong", (_, change) => {
    expect(
      draftFromValues(readGroupForm(form({ ...juniorTennis, ...change, "times.3.start": "nope" }))),
    ).toEqual({ ok: false, problems: ["weeklyTimeInvalid"] });
  });

  it("lets a class end at midnight", () => {
    const result = draftFromValues(
      readGroupForm(form({ ...juniorTennis, "times.0.start": "23:00", "times.0.end": "00:00" })),
    );
    expect(result.ok && result.draft.weeklyTimes[0]?.durationMinutes).toBe(60);
  });

  it("reads missing fields as empty", () => {
    const values = readGroupForm(form({}));
    expect(values).toEqual({
      ...emptyGroupValues(),
      enrollmentMode: "",
      times: [],
    });
  });

  it("starts a new group's form with one empty weekly time, members only", () => {
    expect(emptyGroupValues("level-1")).toMatchObject({
      levelId: "level-1",
      enrollmentMode: "MEMBERS",
      times: [{ id: "", day: "", start: "", end: "", space: "" }],
    });
  });

  it("fills in an existing group's form, ending at midnight as 00:00", () => {
    const group: Group = {
      id: "group-1",
      name: { pl: "Tenis", en: null, uk: "Теніс" },
      description: { pl: "Opis", en: null, uk: null },
      capacity: 10,
      level: { id: "level-2", name: { pl: "Średni", en: null, uk: null } },
      enrollmentMode: "BOTH",
      endedAt: null,
      weeklyTimes: [
        {
          id: "time-1",
          dayOfWeek: 5,
          startMinute: 23 * 60,
          durationMinutes: 60,
          spaceId: "court-1",
          spaceName: "Kort 1",
        },
      ],
      coaches: [{ personId: "coach-a", givenName: "Ala", familyName: "Nowak" }],
      currentMembers: 3,
    };

    const values: GroupFormValues = groupValues(group);

    expect(values).toEqual({
      name: { pl: "Tenis", en: "", uk: "Теніс" },
      description: { pl: "Opis", en: "", uk: "" },
      capacity: "10",
      levelId: "level-2",
      enrollmentMode: "BOTH",
      coachIds: ["coach-a"],
      times: [{ id: "time-1", day: "5", start: "23:00", end: "00:00", space: "court-1" }],
    });
    // And it reads back as the same group.
    const draft = draftFromValues(values);
    expect(draft.ok && draft.draft.weeklyTimes[0]).toEqual({
      id: "time-1",
      dayOfWeek: 5,
      startMinute: 1380,
      durationMinutes: 60,
      spaceId: "court-1",
    });
  });

  it("counts refused submissions, keeping what was typed", () => {
    const values = emptyGroupValues();
    const first = refusedForm({ problems: [], values, attempt: 0 }, values, ["nameRequired"]);
    expect(first).toEqual({ problems: ["nameRequired"], values, attempt: 1 });
    expect(refusedForm(first, values, []).attempt).toBe(2);
  });
});
