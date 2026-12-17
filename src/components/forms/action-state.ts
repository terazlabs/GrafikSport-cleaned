/** The problems a booking, absence, request or decline can report. */
export const bookingProblems = [
  "notFound",
  "notAllowed",
  "notOnList",
  "notWaiting",
  "notBooked",
  "sessionStarted",
  "sessionCancelled",
  "groupEnded",
  "placeTaken",
  "alreadyWithdrawn",
  "alreadyOnList",
  "alreadyGranted",
  "creditUsed",
  "creditExpired",
  "notLate",
  "noticeWithdrawn",
  "full",
  "dropInsOff",
  "noPlace",
  "reasonRequired",
  "reasonTooLong",
  "unexpected",
] as const;

export type BookingProblem = (typeof bookingProblems)[number];

/** What happened when the step went through. */
export const bookingOutcomes = [
  "accepted",
  "declined",
  "givenInTime",
  "givenLate",
  "alreadyNoticed",
  "withdrawn",
  "booked",
  "asked",
  "alreadyBooked",
  "alreadyWaiting",
  "cancelled",
  "granted",
] as const;

export type BookingOutcome = (typeof bookingOutcomes)[number];

export interface ActionState {
  readonly problems: readonly BookingProblem[];
  readonly outcome: BookingOutcome | null;
  readonly attempt: number;
}

export const idleActionState: ActionState = { problems: [], outcome: null, attempt: 0 };

/** A problem name from a rule, as a catalog key; anything unknown reads as "unexpected". */
export function toBookingProblem(value: string): BookingProblem {
  return (bookingProblems as readonly string[]).includes(value)
    ? (value as BookingProblem)
    : "unexpected";
}

/** The state after a step that was refused for these reasons. */
export function refusedState(problems: readonly string[], attempt: number): ActionState {
  return { problems: problems.map(toBookingProblem), outcome: null, attempt };
}

/** The state after a step that went through. */
export function doneState(outcome: BookingOutcome, attempt: number): ActionState {
  return { problems: [], outcome, attempt };
}
