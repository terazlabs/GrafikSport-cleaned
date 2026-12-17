/**
 * Why a step was refused. `notAllowed` and `notFound` are refusals of the
 * person, shown as "not found"; the others have a message in the "Absences"
 * catalog.
 */
export type AbsenceProblem =
  | "notFound"
  | "notAllowed"
  | "notOnList"
  | "sessionStarted"
  | "sessionCancelled"
  | "placeTaken"
  | "alreadyWithdrawn"
  | "creditUsed";

/** What the person is for one session: whether they manage its notices. */
export interface NoticeActor {
  readonly personId: string;
  /** A coordinator, or a coach of the session's group (`mayActAsCoach`). */
  readonly manages: boolean;
}

export type GiveDecision =
  | { readonly kind: "allowed"; readonly as: "manager" | "member" }
  | { readonly kind: "notAllowed" }
  | { readonly kind: "refused"; readonly problem: AbsenceProblem };

export function decideGive(input: {
  readonly actor: NoticeActor;
  readonly targetPersonId: string;
  /** The target is on the session's list: a member of its group on that date. */
  readonly targetOnList: boolean;
  readonly sessionStarted: boolean;
  readonly sessionCancelled: boolean;
}): GiveDecision {
  const { actor } = input;
  if (!actor.manages && input.targetPersonId !== actor.personId) return { kind: "notAllowed" };
  if (input.sessionCancelled) return { kind: "refused", problem: "sessionCancelled" };
  if (!input.targetOnList) return { kind: "refused", problem: "notOnList" };
  if (!actor.manages && input.sessionStarted) return { kind: "refused", problem: "sessionStarted" };
  return { kind: "allowed", as: actor.manages ? "manager" : "member" };
}

export function canRestoreInTimeNotice(input: {
  readonly capacity: number;
  readonly enrolments: number;
  readonly freedPlaces: number;
}): boolean {
  return input.enrolments - (input.freedPlaces - 1) <= input.capacity;
}

/** The places a session still has free, given the notices that free places in it. */
export function freePlaces(input: {
  readonly capacity: number;
  readonly enrolments: number;
  readonly freedPlaces: number;
}): number {
  return input.capacity - (input.enrolments - input.freedPlaces);
}

export type WithdrawDecision =
  | { readonly kind: "allowed" }
  | { readonly kind: "notAllowed" }
  | { readonly kind: "refused"; readonly problem: AbsenceProblem };

export function decideWithdraw(input: {
  readonly actor: NoticeActor;
  readonly givenById: string;
  readonly active: boolean;
  readonly inTime: boolean;
  readonly sessionStarted: boolean;
  readonly sessionCancelled: boolean;
  readonly capacity: number;
  readonly enrolments: number;
  readonly freedPlaces: number;
  readonly creditUsed?: boolean;
}): WithdrawDecision {
  const { actor } = input;
  if (!actor.manages && actor.personId !== input.givenById) return { kind: "notAllowed" };
  if (input.sessionCancelled) return { kind: "refused", problem: "sessionCancelled" };
  if (!input.active) return { kind: "refused", problem: "alreadyWithdrawn" };
  if (!actor.manages && input.sessionStarted) return { kind: "refused", problem: "sessionStarted" };
  if (input.creditUsed === true) return { kind: "refused", problem: "creditUsed" };
  if (
    input.inTime &&
    !canRestoreInTimeNotice({
      capacity: input.capacity,
      enrolments: input.enrolments,
      freedPlaces: input.freedPlaces,
    })
  ) {
    return { kind: "refused", problem: "placeTaken" };
  }
  return { kind: "allowed" };
}
