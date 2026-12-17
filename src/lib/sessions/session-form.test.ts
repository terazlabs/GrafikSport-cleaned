import { describe, expect, it } from "vitest";

import { readCancelForm, readCapacityForm, readCoachesForm, readMoveForm } from "./session-form";

function form(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

describe("session forms", () => {
  it("read a move as date, clock times and space", () => {
    expect(
      readMoveForm(
        form([
          ["date", "2026-12-02"],
          ["start", "18:00"],
          ["end", "19:30"],
          ["spaceId", " court "],
        ]),
      ),
    ).toEqual({ date: "2026-12-02", startMinute: 1080, durationMinutes: 90, spaceId: "court" });
    // "00:00" as the end is midnight.
    expect(
      readMoveForm(
        form([
          ["date", "2026-12-02"],
          ["start", "23:00"],
          ["end", "00:00"],
        ]),
      ),
    ).toMatchObject({ durationMinutes: 60, spaceId: "" });
  });

  it("turn what can't be read into values the rules refuse", () => {
    expect(
      readMoveForm(
        form([
          ["date", "tomorrow"],
          ["start", "25:00"],
          ["end", "19:00"],
        ]),
      ),
    ).toEqual({ date: "", startMinute: -1, durationMinutes: 0, spaceId: "" });
    expect(
      readMoveForm(
        form([
          ["start", "19:00"],
          ["end", "18:00"],
        ]),
      ).durationMinutes,
    ).toBe(0);
  });

  it("read the chosen coaches once each, and whether the change is for the group", () => {
    expect(
      readCoachesForm(
        form([
          ["coachIds", "anna"],
          ["coachIds", "bartek"],
          ["coachIds", "anna"],
          ["coachIds", ""],
          ["permanent", "yes"],
        ]),
      ),
    ).toEqual({ coachIds: ["anna", "bartek"], permanent: true });
    expect(readCoachesForm(form([]))).toEqual({ coachIds: [], permanent: false });
  });

  it("read the capacity as a whole number", () => {
    expect(readCapacityForm(form([["capacity", " 12 "]]))).toBe(12);
    expect(readCapacityForm(form([["capacity", "1.5"]]))).toBeNaN();
    expect(readCapacityForm(form([]))).toBeNaN();
  });

  it("read the cancel form's credit answer, with no as the default", () => {
    // The question is preselected "no": a form that sends nothing gives no credit.
    expect(readCancelForm(form([]))).toEqual({ creditMembers: false });
    expect(readCancelForm(form([["credits", "no"]]))).toEqual({ creditMembers: false });
    expect(readCancelForm(form([["credits", "yes"]]))).toEqual({ creditMembers: true });
  });
});
