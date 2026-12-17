import { type FacilityActor, mayActAsCoach } from "@/lib/team/permissions";

/**
 * Who sees what in the inbox (Zgłoszenia): the requests to join that wait for
 * a decision, by group. Plain rules with no database code (DESIGN.md → Booking
 * Rules). inboxGroups in requests.ts gathers the groups and applies them.
 *
 * A person sees a group's waiting requests only if they may decide them
 * (`mayActAsCoach`: a coach of the group, or a coordinator), and only while
 * the group runs. An ended group's waiting requests were cancelled when it
 * ended, and its page can't change them, so the inbox leaves it out too.
 */

/** The facts about a group that decide whether the inbox shows it. */
export interface InboxGroupFacts {
  readonly ended: boolean;
  /** Person ids of the group's coaches. */
  readonly coachIds: readonly string[];
}

/** Whether the inbox lists a group's waiting requests for this person. */
export function inboxShowsGroup(actor: FacilityActor, group: InboxGroupFacts): boolean {
  return !group.ended && mayActAsCoach(actor, group.coachIds);
}

/** Places not taken by current members, never below zero (a full group has none). */
export function placesFree(capacity: number, currentMembers: number): number {
  return Math.max(0, capacity - currentMembers);
}
