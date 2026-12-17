import type { GroupEnrollmentMode } from "@/generated/prisma/enums";
import type { LocalizedText } from "@/lib/content/localized-text";

import { addDays, type LocalDate } from "./local-date";
import { compareSlots, isValidSlot, slotsOverlap, type WeeklySlot } from "./weekly-time";

export const enrollmentModes = [
  "MEMBERS",
  "DROP_INS",
  "BOTH",
] as const satisfies readonly GroupEnrollmentMode[];

export function isEnrollmentMode(value: unknown): value is GroupEnrollmentMode {
  return typeof value === "string" && (enrollmentModes as readonly string[]).includes(value);
}

/** Longest group name in any language, in characters. */
export const groupNameMaxLength = 100;
/** Longest group description in any language, in characters. */
export const groupDescriptionMaxLength = 1000;
/** Most places a group can have: a sanity limit, not a business rule. */
export const groupCapacityMax = 500;

/** A weekly time as a coordinator sets it; `id` is null for a new one. */
export interface WeeklyTimeDraft extends WeeklySlot {
  readonly id: string | null;
  readonly spaceId: string;
}

/** Everything a coordinator sets when creating or changing a group. */
export interface GroupDraft {
  readonly name: LocalizedText;
  readonly description: LocalizedText | null;
  readonly capacity: number;
  readonly levelId: string;
  readonly enrollmentMode: GroupEnrollmentMode;
  /** Person ids of the group's coaches. */
  readonly coachIds: readonly string[];
  readonly weeklyTimes: readonly WeeklyTimeDraft[];
}

/**
 * Why a group or a change to it was refused. The names are the message keys
 * under `Groups.problems` in the catalogs.
 */
export type GroupProblem =
  | "nameRequired"
  | "nameTooLong"
  | "descriptionNeedsPolish"
  | "descriptionTooLong"
  | "capacityInvalid"
  | "capacityBelowMembers"
  | "levelInvalid"
  | "enrollmentModeInvalid"
  | "coachRequired"
  | "coachInvalid"
  | "weeklyTimeRequired"
  | "weeklyTimeInvalid"
  | "weeklyTimesOverlap"
  | "spaceInvalid"
  | "spaceTaken"
  | "coachTaken"
  | "notFound"
  | "ended";

/** Thrown when a change breaks a rule; nothing is changed. */
export class GroupChangeError extends Error {
  override readonly name = "GroupChangeError";
  readonly problems: readonly GroupProblem[];

  constructor(problems: readonly GroupProblem[]) {
    super(`The group was not changed: ${problems.join(", ")}.`);
    this.problems = problems;
  }
}

/** Another running group's weekly time, for the double-booking check. */
export interface OtherGroupTime extends WeeklySlot {
  readonly spaceId: string;
  readonly coachIds: readonly string[];
}

/** What the facility has now, for checking a draft against it. */
export interface GroupContext {
  /** The facility's levels. */
  readonly levelIds: readonly string[];
  /** Spaces that can be chosen: the facility's active ones. */
  readonly choosableSpaceIds: readonly string[];
  /** People holding the Coach role at the facility. */
  readonly coachIds: readonly string[];
  /** Weekly times of the other running groups at the facility. */
  readonly otherGroupTimes: readonly OtherGroupTime[];
  /** The group's current members (0 for a new group). */
  readonly currentMembers: number;
  /** The group's own weekly time ids (none for a new group). */
  readonly weeklyTimeIds: readonly string[];
}

export function checkGroupDraft(draft: GroupDraft, context: GroupContext): GroupProblem[] {
  const problems = new Set<GroupProblem>();

  if (!context.levelIds.includes(draft.levelId)) problems.add("levelInvalid");
  if (!enrollmentModes.includes(draft.enrollmentMode)) problems.add("enrollmentModeInvalid");

  if (
    !Number.isInteger(draft.capacity) ||
    draft.capacity < 1 ||
    draft.capacity > groupCapacityMax
  ) {
    problems.add("capacityInvalid");
  } else if (draft.capacity < context.currentMembers) {
    problems.add("capacityBelowMembers");
  }

  if (draft.coachIds.length === 0) problems.add("coachRequired");
  if (draft.coachIds.some((id) => !context.coachIds.includes(id))) problems.add("coachInvalid");

  if (draft.weeklyTimes.length === 0) problems.add("weeklyTimeRequired");
  const times = [...draft.weeklyTimes].sort(compareSlots);
  for (const [index, time] of times.entries()) {
    if (!isValidSlot(time)) problems.add("weeklyTimeInvalid");
    if (time.id !== null && !context.weeklyTimeIds.includes(time.id)) problems.add("notFound");
    if (!context.choosableSpaceIds.includes(time.spaceId)) problems.add("spaceInvalid");
    if (times.slice(index + 1).some((later) => slotsOverlap(time, later))) {
      problems.add("weeklyTimesOverlap");
    }
    for (const other of context.otherGroupTimes) {
      if (!slotsOverlap(time, other)) continue;
      if (other.spaceId === time.spaceId) problems.add("spaceTaken");
      if (other.coachIds.some((id) => draft.coachIds.includes(id))) problems.add("coachTaken");
    }
  }
  const ids = draft.weeklyTimes.flatMap((time) => (time.id === null ? [] : [time.id]));
  if (new Set(ids).size !== ids.length) problems.add("notFound");

  return [...problems];
}

export function checkLevelChange(levelId: string, levelIds: readonly string[]): GroupProblem[] {
  return levelIds.includes(levelId) ? [] : ["levelInvalid"];
}

/** The dates a membership covers: from `startsOn` up to, not including, `endsOn`. */
export interface MembershipDates {
  readonly startsOn: LocalDate;
  readonly endsOn: LocalDate | null;
}

export function coversDate(membership: MembershipDates, date: LocalDate): boolean {
  return membership.startsOn <= date && (membership.endsOn === null || date < membership.endsOn);
}

/**
 * Whether a membership counts as current on `today`: it hasn't ended yet,
 * including one that starts from a later class or ends after a later class.
 * A group's current members are what its capacity can't go below.
 */
export function isCurrentMembership(membership: MembershipDates, today: LocalDate): boolean {
  return membership.endsOn === null || membership.endsOn > today;
}

/**
 * When a membership ends if its group ends on `today`: it still covers
 * today's classes, and none after. One that would end later, or never, ends
 * tomorrow, or on its start date if it hadn't started (an empty range).
 * Returns null when it ends by then anyway.
 */
export function endsOnWhenGroupEnds(
  membership: MembershipDates,
  today: LocalDate,
): LocalDate | null {
  const tomorrow = addDays(today, 1);
  if (membership.endsOn !== null && membership.endsOn <= tomorrow) return null;
  return membership.startsOn > tomorrow ? membership.startsOn : tomorrow;
}
