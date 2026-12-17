import type { GroupEnrollmentMode } from "@/generated/prisma/enums";

/** Why a sign-up, a cancellation or an acceptance was refused. */
export type PlaceProblem =
  | "notFound"
  | "sessionCancelled"
  | "sessionStarted"
  | "groupEnded"
  | "dropInsOff"
  | "alreadyOnList"
  | "noPlace"
  | "full";

/** What the facts of one sign-up are. */
export interface SignUpFacts {
  readonly mode: GroupEnrollmentMode;
  readonly groupEnded: boolean;
  readonly sessionCancelled: boolean;
  readonly sessionStarted: boolean;
  /** A group membership covers the session: the person already has a place in it. */
  readonly onList: boolean;
  /** The person already holds an active drop-in place in the session. */
  readonly alreadyBooked: boolean;
  /** The person already has a request waiting for the session. */
  readonly alreadyWaiting: boolean;
  /** Places still free (negative when the session is over capacity). */
  readonly openPlaces: number;
}

/**
 * What a sign-up does: a place (`place`), a request to join the session
 * (`request`, when it is full), or nothing new because the person already has a
 * place or a request (`already`). A refusal comes with its reason.
 */
export type SignUpDecision =
  | { readonly kind: "place" }
  | { readonly kind: "request" }
  | { readonly kind: "already"; readonly as: "place" | "request" }
  | { readonly kind: "refused"; readonly problem: PlaceProblem };

export function takesDropIns(mode: GroupEnrollmentMode): boolean {
  return mode !== "MEMBERS";
}

export function decideSignUp(facts: SignUpFacts): SignUpDecision {
  if (facts.sessionCancelled) return { kind: "refused", problem: "sessionCancelled" };
  if (facts.sessionStarted) return { kind: "refused", problem: "sessionStarted" };
  if (facts.groupEnded) return { kind: "refused", problem: "groupEnded" };
  if (!takesDropIns(facts.mode)) return { kind: "refused", problem: "dropInsOff" };
  if (facts.onList) return { kind: "refused", problem: "alreadyOnList" };
  if (facts.alreadyBooked) return { kind: "already", as: "place" };
  if (facts.alreadyWaiting) return { kind: "already", as: "request" };
  return facts.openPlaces > 0 ? { kind: "place" } : { kind: "request" };
}

/** The places a session still has free: its capacity less those taken. */
export function openPlaces(input: { readonly capacity: number; readonly taken: number }): number {
  return input.capacity - input.taken;
}

/** What a drop-in cancellation needs to know. */
export interface DropInCancelFacts {
  readonly hasPlace: boolean;
  readonly sessionCancelled: boolean;
  readonly sessionStarted: boolean;
}

export type DropInCancelDecision =
  { readonly kind: "cancel" } | { readonly kind: "refused"; readonly problem: PlaceProblem };

export function decideDropInCancel(facts: DropInCancelFacts): DropInCancelDecision {
  if (!facts.hasPlace) return { kind: "refused", problem: "noPlace" };
  if (facts.sessionCancelled) return { kind: "refused", problem: "sessionCancelled" };
  if (facts.sessionStarted) return { kind: "refused", problem: "sessionStarted" };
  return { kind: "cancel" };
}

/** What accepting a request for a session needs to know. */
export interface AcceptFacts {
  readonly onList: boolean;
  readonly sessionCancelled: boolean;
  readonly sessionStarted: boolean;
  readonly groupEnded: boolean;
  readonly openPlaces: number;
  /** The coach or coordinator accepts beyond the session's capacity (PRINCIPLES.md constraint 1). */
  readonly beyondCapacity: boolean;
}

export type AcceptDecision =
  { readonly kind: "allowed" } | { readonly kind: "refused"; readonly problem: PlaceProblem };

/**
 * Whether a coach or coordinator may accept a request for a session. Only with
 * a free place, or beyond capacity when they say so: a full session is taken
 * beyond its capacity by the group's coach or a coordinator only.
 */
export function decideAcceptRequest(facts: AcceptFacts): AcceptDecision {
  if (facts.sessionCancelled) return { kind: "refused", problem: "sessionCancelled" };
  if (facts.sessionStarted) return { kind: "refused", problem: "sessionStarted" };
  if (facts.groupEnded) return { kind: "refused", problem: "groupEnded" };
  if (facts.onList) return { kind: "refused", problem: "alreadyOnList" };
  if (facts.openPlaces <= 0 && !facts.beyondCapacity) return { kind: "refused", problem: "full" };
  return { kind: "allowed" };
}

export function earliestRequest<T extends { readonly id: string; readonly createdAt: Date }>(
  requests: readonly T[],
): T | null {
  let earliest: T | null = null;
  for (const request of requests) {
    if (
      earliest === null ||
      request.createdAt.getTime() < earliest.createdAt.getTime() ||
      (request.createdAt.getTime() === earliest.createdAt.getTime() && request.id < earliest.id)
    ) {
      earliest = request;
    }
  }
  return earliest;
}
