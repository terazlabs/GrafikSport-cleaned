import type { GroupEnrollmentMode } from "@/generated/prisma/enums";
import { addDays, type LocalDate } from "@/lib/groups/local-date";
import type { PlaceProblem } from "@/lib/sessions/session-place-rules";

import { type DeclineReasonCode, isDeclineReasonCode } from "./decline-reasons";

/** Longest decline reason, in characters (the database checks the same limit). */
export const declineReasonMaxLength = 300;

export type RequestProblem =
  | "notFound"
  | "ended"
  | "dropInsOnly"
  | "full"
  | "reasonRequired"
  | "reasonTooLong"
  | "notWaiting"
  | "emailInvalid"
  | "noAccount"
  | "emailNotSent"
  | PlaceProblem;

/** What happened when a request or change was accepted. */
export type RequestOutcome =
  | "asked"
  | "alreadyWaiting"
  | "alreadyMember"
  | "accepted"
  | "declined"
  | "added"
  | "invited"
  | "withdrawn"
  | "left"
  | "removed"
  | "booked"
  | "alreadyBooked"
  | "cancelled";

export function takesMembers(mode: GroupEnrollmentMode): boolean {
  return mode !== "DROP_INS";
}

export function checkJoinable(group: {
  readonly ended: boolean;
  readonly enrollmentMode: GroupEnrollmentMode;
}): RequestProblem[] {
  if (group.ended) return ["ended"];
  if (!takesMembers(group.enrollmentMode)) return ["dropInsOnly"];
  return [];
}

/** A decline reason as written, trimmed, or the problem with it. */
export type DeclineReason =
  | { readonly ok: true; readonly reason: string }
  | { readonly ok: false; readonly problems: readonly RequestProblem[] };

export function checkDeclineReason(value: unknown): DeclineReason {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason === "") return { ok: false, problems: ["reasonRequired"] };
  if (Array.from(reason).length > declineReasonMaxLength) {
    return { ok: false, problems: ["reasonTooLong"] };
  }
  return { ok: true, reason };
}

/** What a decline says: a ready-made reason with its code, or a free-text reason (code null). */
export type DeclineChoice =
  | { readonly ok: true; readonly reason: string; readonly code: DeclineReasonCode | null }
  | { readonly ok: false; readonly problems: readonly RequestProblem[] };

export function checkDecline(input: {
  readonly reason: unknown;
  readonly code?: unknown;
}): DeclineChoice {
  if (input.code === undefined) {
    const free = checkDeclineReason(input.reason);
    return free.ok ? { ok: true, reason: free.reason, code: null } : free;
  }
  if (!isDeclineReasonCode(input.code)) return { ok: false, problems: ["reasonRequired"] };
  if (input.code !== "OTHER") return { ok: true, reason: "", code: input.code };
  const typed = checkDeclineReason(input.reason);
  return typed.ok ? { ok: true, reason: typed.reason, code: "OTHER" } : typed;
}

/**
 * Accepting or adding someone when the group is full needs an explicit
 * "beyond capacity" confirmation (PRINCIPLES.md constraint 1). `currentMembers`
 * counts every membership still current, including ones starting later.
 */
export function checkCapacity(
  currentMembers: number,
  capacity: number,
  beyondCapacity: boolean,
): RequestProblem[] {
  return currentMembers >= capacity && !beyondCapacity ? ["full"] : [];
}

/** The date a membership that starts now covers from: the next class, or tomorrow. */
export function startsOnFor(nextClass: LocalDate | null, today: LocalDate): LocalDate {
  return nextClass ?? addDays(today, 1);
}

/**
 * The date a member who leaves now stops being on the list: the next class,
 * or tomorrow, but never before the membership's own start (so a membership
 * that hasn't started yet ends empty rather than backwards).
 */
export function endsOnFor(
  startsOn: LocalDate,
  nextClass: LocalDate | null,
  today: LocalDate,
): LocalDate {
  const next = startsOnFor(nextClass, today);
  return next > startsOn ? next : startsOn;
}

/** A person's membership of one group, as its dates. */
export interface MembershipRange {
  readonly id: string;
  readonly startsOn: LocalDate;
  readonly endsOn: LocalDate | null;
}

/**
 * How joining from `startsOn` fits the person's memberships of the group:
 *
 * - `alreadyMember`: an open membership exists (it may start later), so there
 *   is nothing to add;
 * - `reopen`: a closed membership still covers classes from `startsOn` on (the
 *   person left, then asked again before those classes), so it is reopened
 *   instead of adding an overlapping one;
 * - `startNew`: otherwise, a new membership.
 */
export type JoinPlan =
  | { readonly kind: "alreadyMember" }
  | { readonly kind: "reopen"; readonly membershipId: string }
  | { readonly kind: "startNew" };

export type LeavePlan =
  | { readonly kind: "end"; readonly membershipId: string; readonly startsOn: LocalDate }
  | { readonly kind: "alreadyEnding" }
  | { readonly kind: "notMember" };

export function planLeave(memberships: readonly MembershipRange[]): LeavePlan {
  const open = memberships.find((membership) => membership.endsOn === null);
  if (open !== undefined) return { kind: "end", membershipId: open.id, startsOn: open.startsOn };
  return memberships.length > 0 ? { kind: "alreadyEnding" } : { kind: "notMember" };
}

export function planJoin(memberships: readonly MembershipRange[], startsOn: LocalDate): JoinPlan {
  if (memberships.some((membership) => membership.endsOn === null)) {
    return { kind: "alreadyMember" };
  }
  const reopen = memberships.find(
    (membership) => membership.endsOn !== null && membership.endsOn > startsOn,
  );
  return reopen === undefined ? { kind: "startNew" } : { kind: "reopen", membershipId: reopen.id };
}
