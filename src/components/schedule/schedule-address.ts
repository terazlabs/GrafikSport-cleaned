import type { LocalDate } from "@/lib/groups/local-date";
import type { ScheduleView } from "@/lib/sessions/schedule-views";

export interface ScheduleAddress {
  readonly view: ScheduleView;
  readonly date: LocalDate;
  readonly coachId: string | null;
  readonly spaceId: string | null;
  readonly levelId: string | null;
  readonly sessionId: string | null;
}

/**
 * The schedule's path with its address. `hash` (for example "#session-panel")
 * is added after the query, and is for links only, never for a return path.
 */
export function scheduleHref(facilityId: string, address: ScheduleAddress, hash = ""): string {
  const params = new URLSearchParams({ view: address.view, date: address.date });
  if (address.coachId !== null) params.set("coach", address.coachId);
  if (address.spaceId !== null) params.set("space", address.spaceId);
  if (address.levelId !== null) params.set("level", address.levelId);
  if (address.sessionId !== null) params.set("session", address.sessionId);
  return `/facilities/${facilityId}/schedule?${params.toString()}${hash}`;
}
