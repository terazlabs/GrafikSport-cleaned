import type { LocalDate } from "@/lib/groups/local-date";

/** Who is on a session's list, and why. A drop-in or make-up is listed with a badge. */
export type AttendeeKind = "member" | "dropIn" | "makeUp";

export interface AttendeeFact {
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly kind: AttendeeKind;
}

/** An active absence notice on the session, for a member of its group. */
export interface NoticeFact {
  readonly noticeId: string;
  readonly personId: string;
  readonly inTime: boolean;
}

/** A person listed under absences, with the notice that marks them. */
export interface AbsentFact {
  readonly noticeId: string;
  readonly personId: string;
  readonly givenName: string;
  readonly familyName: string;
  readonly inTime: boolean;
}

/** Splits a session's list into those coming and those with a notice. */
export function splitAttendance(input: {
  readonly members: readonly Omit<AttendeeFact, "kind">[];
  readonly enrolments: readonly (Omit<AttendeeFact, "kind"> & { readonly makeUp?: boolean })[];
  readonly notices: readonly NoticeFact[];
  readonly names: ReadonlyMap<string, { givenName: string; familyName: string }>;
}): { readonly coming: AttendeeFact[]; readonly absent: AbsentFact[] } {
  const noticeOf = new Map(input.notices.map((notice) => [notice.personId, notice]));
  const coming: AttendeeFact[] = [];
  const seen = new Set<string>();
  for (const member of input.members) {
    if (noticeOf.has(member.personId) || seen.has(member.personId)) continue;
    seen.add(member.personId);
    coming.push({ ...member, kind: "member" });
  }
  for (const place of input.enrolments) {
    if (seen.has(place.personId)) continue;
    seen.add(place.personId);
    coming.push({
      personId: place.personId,
      givenName: place.givenName,
      familyName: place.familyName,
      kind: place.makeUp === true ? "makeUp" : "dropIn",
    });
  }
  const absent: AbsentFact[] = [];
  for (const notice of input.notices) {
    const name = input.names.get(notice.personId);
    if (name === undefined) continue;
    absent.push({
      noticeId: notice.noticeId,
      personId: notice.personId,
      givenName: name.givenName,
      familyName: name.familyName,
      inTime: notice.inTime,
    });
  }
  return { coming: byName(coming), absent: byName(absent) };
}

function byName<T extends { readonly givenName: string; readonly familyName: string }>(
  people: readonly T[],
): T[] {
  return [...people].sort(
    (a, b) =>
      a.familyName.localeCompare(b.familyName, "pl") ||
      a.givenName.localeCompare(b.givenName, "pl"),
  );
}

/**
 * The places taken: everyone on the list less the in-time notices, which free
 * their member's place. Late notices keep theirs (the domain's rule).
 */
export function placesTaken(input: {
  readonly listed: number;
  readonly inTimeNotices: number;
}): number {
  return input.listed - input.inTimeNotices;
}

/** Whether the places taken are over the capacity: the bar turns amber, and says so in words. */
export function isOverCapacity(taken: number, capacity: number): boolean {
  return taken > capacity;
}

/**
 * Whether a coach who accepts a request now takes the class over its capacity.
 * The warning state says so before the coach accepts (PRINCIPLES.md constraint 1).
 */
export function acceptingOverCapacity(taken: number, capacity: number): boolean {
  return taken >= capacity;
}

/**
 * Whether the signed-in coach is a substitute for this class: one of its coaches
 * for this class only, who isn't a coach of the group (a coordinator changed the
 * coaches of this session, CORE-VIEWS.md → States).
 */
export function isSubstituteCoach(input: {
  readonly personId: string;
  readonly sessionCoachIds: readonly string[];
  readonly groupCoachIds: readonly string[];
}): boolean {
  return (
    input.sessionCoachIds.includes(input.personId) && !input.groupCoachIds.includes(input.personId)
  );
}

/** A later class of the group, as the coach sees it when giving a notice. */
export interface LaterClass {
  readonly sessionId: string;
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly cancelled: boolean;
  /** The person is on this class's list (their membership covers it). */
  readonly onList: boolean;
  /** The person already has an active notice for it. */
  readonly noticed: boolean;
}

/**
 * The classes a coach may give a notice for, for one member: the member's later
 * classes of the group that haven't started, aren't cancelled, cover them, and
 * have no notice yet. The class on screen is left out; the list is by date.
 */
export function noticeableLaterClasses(
  classes: readonly LaterClass[],
  input: { readonly now: Date; readonly exceptSessionId: string },
): LaterClass[] {
  return classes
    .filter(
      (session) =>
        session.sessionId !== input.exceptSessionId &&
        !session.cancelled &&
        session.startsAt.getTime() > input.now.getTime() &&
        session.onList &&
        !session.noticed,
    )
    .sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
}
