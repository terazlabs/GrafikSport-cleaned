import { describe, expect, it } from "vitest";

import en from "@/messages/en.json";
import pl from "@/messages/pl.json";
import uk from "@/messages/uk.json";

import {
  bookingOutcomes,
  bookingProblems,
  doneState,
  idleActionState,
  refusedState,
  toBookingProblem,
} from "./action-state";

describe("the form states", () => {
  it("names an unknown problem as unexpected, and keeps a known one", () => {
    expect(toBookingProblem("full")).toBe("full");
    expect(toBookingProblem("someNewRule")).toBe("unexpected");
  });

  it("shows a refusal's problems, or an outcome, and never both", () => {
    expect(refusedState(["full", "nope"], 2)).toEqual({
      problems: ["full", "unexpected"],
      outcome: null,
      attempt: 2,
    });
    expect(doneState("booked", 3)).toEqual({ problems: [], outcome: "booked", attempt: 3 });
    expect(idleActionState).toEqual({ problems: [], outcome: null, attempt: 0 });
  });
});

describe("the Booking catalog", () => {
  it("has every problem and outcome a form can show, in all three languages", () => {
    for (const catalog of [pl, en, uk]) {
      for (const problem of bookingProblems) {
        expect(catalog.Booking.problems[problem], `problem ${problem}`).toBeTruthy();
      }
      for (const outcome of bookingOutcomes) {
        expect(catalog.Booking.outcomes[outcome], `outcome ${outcome}`).toBeTruthy();
      }
      expect(catalog.Booking.submitting).toBeTruthy();
    }
  });
});
