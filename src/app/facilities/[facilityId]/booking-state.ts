import {
  type ActionState,
  type BookingOutcome,
  bookingOutcomes,
  doneState,
  refusedState,
} from "@/components/forms/action-state";

/**
 * Turns the answer of one step (a notice, a booking, a decision) into the state
 * its form shows (components/forms/action-state.ts). A "given" notice names
 * whether it was in time, so the form can say which; every other answer keeps
 * its own outcome name, and a refusal keeps its problems.
 */

/** The answers the booking, absence, request and decline commands give. */
export type StepAnswer =
  | {
      readonly ok: true;
      readonly outcome: string;
      readonly inTime?: boolean;
    }
  | {
      readonly ok: false;
      readonly problem?: string;
      readonly problems?: readonly string[];
    };

export function answerState(answer: StepAnswer, attempt: number): ActionState {
  if (!answer.ok) {
    const problems = answer.problems ?? (answer.problem === undefined ? [] : [answer.problem]);
    return refusedState(problems, attempt);
  }
  const name =
    answer.outcome === "given"
      ? answer.inTime === true
        ? "givenInTime"
        : "givenLate"
      : answer.outcome;
  const outcome = bookingOutcomes.find(
    (candidate): candidate is BookingOutcome => candidate === name,
  );
  return outcome === undefined
    ? refusedState(["unexpected"], attempt)
    : doneState(outcome, attempt);
}
