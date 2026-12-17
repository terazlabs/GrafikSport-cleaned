import type { SessionClockIssue } from "@/generated/prisma/enums";
import type { LocalDate } from "@/lib/groups/local-date";

import type { PlannedSession } from "./session-times";

/** A session the group has, as generation compares it. */
export interface ExistingSession {
  readonly id: string;
  readonly weeklyTimeId: string;
  readonly weekOf: LocalDate;
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly spaceId: string;
  readonly clockIssue: SessionClockIssue | null;
  readonly cancelled: boolean;
  /** A coordinator moved it by hand. */
  readonly moved: boolean;
}

/** What to change so the group's sessions follow its weekly times. */
export interface SessionPlan {
  readonly create: readonly PlannedSession[];
  readonly move: readonly { readonly id: string; readonly to: PlannedSession }[];
  readonly cancel: readonly string[];
}

/** The identity of a generated session: its weekly time and week. */
export function sessionKey(session: {
  readonly weeklyTimeId: string;
  readonly weekOf: LocalDate;
}): string {
  return `${session.weeklyTimeId}/${session.weekOf}`;
}

function samePlace(session: ExistingSession, planned: PlannedSession): boolean {
  return (
    session.startsAt.getTime() === planned.startsAt.getTime() &&
    session.endsAt.getTime() === planned.endsAt.getTime() &&
    session.spaceId === planned.spaceId &&
    session.localDate === planned.localDate &&
    session.clockIssue === planned.clockIssue
  );
}

/**
 * The plan for one running group. `planned` are the sessions its weekly
 * times give in the window (`plannedSessions`); `existing` are its sessions
 * from the week the window starts in, on.
 */
export function planGroupSessions(
  planned: readonly PlannedSession[],
  existing: readonly ExistingSession[],
  now: Date,
): SessionPlan {
  const byKey = new Map(existing.map((session) => [sessionKey(session), session]));
  const plannedKeys = new Set(planned.map(sessionKey));
  const create: PlannedSession[] = [];
  const move: { id: string; to: PlannedSession }[] = [];

  for (const session of planned) {
    const current = byKey.get(sessionKey(session));
    if (current === undefined) {
      create.push(session);
      continue;
    }
    const untouchable = current.startsAt <= now || current.cancelled || current.moved;
    if (!untouchable && !samePlace(current, session)) move.push({ id: current.id, to: session });
  }

  // Planned covers the whole window from the first planned week, so a
  // future session it doesn't have is stale: its weekly time was removed,
  // or now meets that week at a time that has passed.
  const cancel = existing
    .filter(
      (session) =>
        session.startsAt > now &&
        !session.cancelled &&
        !session.moved &&
        !plannedKeys.has(sessionKey(session)),
    )
    .map((session) => session.id);

  return { create, move, cancel };
}

export function sessionsToCancelWhenEnded(
  existing: readonly ExistingSession[],
  now: Date,
): string[] {
  return existing
    .filter((session) => session.startsAt > now && !session.cancelled)
    .map((session) => session.id);
}
