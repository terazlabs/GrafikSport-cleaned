import { describe, expect, it } from "vitest";

import { answerState } from "./booking-state";

describe("answerState", () => {
  it("says which kind of notice was given, in time or late", () => {
    expect(answerState({ ok: true, outcome: "given", inTime: true }, 1)).toEqual({
      problems: [],
      outcome: "givenInTime",
      attempt: 1,
    });
    expect(answerState({ ok: true, outcome: "given", inTime: false }, 1)).toEqual({
      problems: [],
      outcome: "givenLate",
      attempt: 1,
    });
  });

  it("keeps the other outcomes as they are", () => {
    expect(answerState({ ok: true, outcome: "alreadyNoticed" }, 0).outcome).toBe("alreadyNoticed");
    expect(answerState({ ok: true, outcome: "declined" }, 0).outcome).toBe("declined");
  });

  it("shows the refusal's problems, one or several", () => {
    expect(answerState({ ok: false, problem: "sessionStarted" }, 4)).toEqual({
      problems: ["sessionStarted"],
      outcome: null,
      attempt: 4,
    });
    expect(answerState({ ok: false, problems: ["full", "reasonRequired"] }, 0).problems).toEqual([
      "full",
      "reasonRequired",
    ]);
    expect(answerState({ ok: false }, 0).problems).toEqual([]);
  });

  it("names an outcome the form does not know as unexpected", () => {
    expect(answerState({ ok: true, outcome: "mystery" }, 0)).toEqual({
      problems: ["unexpected"],
      outcome: null,
      attempt: 0,
    });
  });
});
