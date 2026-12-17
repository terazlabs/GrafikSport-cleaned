import type { PrismaClient } from "@/generated/prisma/client";
import { type FacilityAccess, requireFacilityAccess } from "@/lib/auth/facility-access";
import { withFacility } from "@/lib/db/facility-scope";
import { type CoachChoice, facilityToday, isUuid, listCoachChoices } from "@/lib/groups/groups";
import { isLocalDate, type LocalDate } from "@/lib/groups/local-date";
import { listLevels, type ProficiencyLevel } from "@/lib/levels/levels";
import { type ChoosableSpace, listChoosableSpaces } from "@/lib/spaces/spaces";
import { rolesThatMay } from "@/lib/team/permissions";

import { canChangeSessions, canSeeClockIssues, canSeeSessionList } from "./session-access";
import { type MoveDraft, SessionChangeError, type SessionProblem } from "./session-rules";
import {
  type ScheduleFilters,
  type ScheduleView,
  matchesFilters,
  parseScheduleView,
  schedulePeriod,
} from "./schedule-views";
import {
  cancelSession,
  countWaitingRequests,
  findSession,
  listSchedule,
  moveSession,
  type ScheduledSession,
  type SessionDetails,
  setSessionCapacity,
  setSessionCoaches,
} from "./sessions";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

/** The outcome of a change a person was allowed to try. */
export type SessionChangeResult =
  { readonly ok: true } | { readonly ok: false; readonly problems: readonly SessionProblem[] };

async function asResult(work: () => Promise<unknown>): Promise<SessionChangeResult> {
  try {
    await work();
    return { ok: true };
  } catch (error) {
    if (error instanceof SessionChangeError) return { ok: false, problems: error.problems };
    throw error;
  }
}

function asChanger(db: Database, signedIn: SignedIn, facilityId: string): Promise<FacilityAccess> {
  return requireFacilityAccess(db, signedIn, facilityId, rolesThatMay("manageGroups"));
}

/**
 * The schedule's address, as the address bar gives it: the view, the date the
 * view is about, and the three filters (ids). Anything that can't be read is
 * left out, so the defaults apply: the week view, today, every filter.
 */
export interface ScheduleQuery {
  readonly view?: string | null | undefined;
  readonly date?: string | null | undefined;
  readonly coach?: string | null | undefined;
  readonly space?: string | null | undefined;
  readonly level?: string | null | undefined;
}

/** The choices the filters offer. */
export interface ScheduleChoices {
  readonly coaches: readonly CoachChoice[];
  readonly spaces: readonly ChoosableSpace[];
  readonly levels: readonly ProficiencyLevel[];
}

/** The schedule for one view, for everyone with a role at the facility. */
export interface ScheduleScreen {
  readonly view: ScheduleView;
  /** The date the view is about: the day, a day of the week, or a day of the month. */
  readonly date: LocalDate;
  /** The first day the view shows, and how many days from it (its period). */
  readonly from: LocalDate;
  readonly days: number;
  /** The facility's date today. */
  readonly today: LocalDate;
  readonly timeZone: string;
  /** The sessions in the period that the filters let through, by start, cancelled ones too. */
  readonly sessions: readonly ScheduledSession[];
  readonly filters: ScheduleFilters;
  readonly choices: ScheduleChoices;
  readonly canChange: boolean;
  readonly showClockIssues: boolean;
  /** Requests to join waiting for a decision: shown to those who change sessions, 0 for others. */
  readonly waitingRequests: number;
}

/** A filter id from the address bar, or null when it is not one. */
function filterId(value: string | null | undefined): string | null {
  return typeof value === "string" && isUuid(value) ? value : null;
}

/**
 * The schedule for the view and date in `query`, filtered, for everyone with
 * a role at the facility.
 */
export async function scheduleScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  query: ScheduleQuery,
  now: Date,
): Promise<ScheduleScreen> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return withFacility(db, access.facilityId, async (tx) => {
    const today = await facilityToday(tx, now);
    const view = parseScheduleView(query.view);
    const date = isLocalDate(query.date) ? query.date : today;
    const period = schedulePeriod(view, date);
    const { timeZone } = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
    const filters: ScheduleFilters = {
      coachId: filterId(query.coach),
      spaceId: filterId(query.space),
      levelId: filterId(query.level),
    };
    const sessions = (await listSchedule(tx, period.from, period.days)).filter((session) =>
      matchesFilters(session, filters),
    );
    const canChange = canChangeSessions(access.roles);
    return {
      view,
      date,
      from: period.from,
      days: period.days,
      today,
      timeZone,
      sessions,
      filters,
      choices: {
        coaches: await listCoachChoices(tx),
        spaces: await listChoosableSpaces(tx),
        levels: await listLevels(tx),
      },
      canChange,
      showClockIssues: canSeeClockIssues(access.roles),
      waitingRequests: canChange ? await countWaitingRequests(tx) : 0,
    };
  });
}

/** One session, with what this person may see and do. */
export interface SessionScreen {
  readonly session: SessionDetails;
  readonly timeZone: string;
  /** Whether the list is shown (empty otherwise). */
  readonly canSeeList: boolean;
  /** Whether this person may change it, and it can still change. */
  readonly canChange: boolean;
  readonly showClockIssue: boolean;
  /** For the change forms: empty unless `canChange`. */
  readonly spaces: readonly ChoosableSpace[];
  readonly coachChoices: readonly CoachChoice[];
}

/**
 * One session, for everyone with a role at the facility: its list only for
 * its coaches, its group's coaches and coordinators. Null for an unknown
 * session.
 */
export async function sessionScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  now: Date,
): Promise<SessionScreen | null> {
  const access = await requireFacilityAccess(db, signedIn, facilityId);
  return withFacility(db, access.facilityId, async (tx) => {
    const session = await findSession(tx, sessionId);
    if (session === null) return null;
    const { timeZone } = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
    const canSeeList = canSeeSessionList(access, [
      ...session.coaches.map((coach) => coach.personId),
      ...session.groupCoachIds,
    ]);
    const canChange =
      canChangeSessions(access.roles) &&
      !session.cancelled &&
      !session.groupEnded &&
      session.startsAt > now;
    return {
      session: canSeeList ? session : { ...session, list: [] },
      timeZone,
      canSeeList,
      canChange,
      showClockIssue: canSeeClockIssues(access.roles),
      spaces: canChange ? await listChoosableSpaces(tx) : [],
      coachChoices: canChange ? await listCoachChoices(tx) : [],
    };
  });
}

/** Moves a session. Coordinators only. */
export async function moveSessionAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  draft: MoveDraft,
  now: Date,
): Promise<SessionChangeResult> {
  const access = await asChanger(db, signedIn, facilityId);
  return asResult(() =>
    withFacility(db, access.facilityId, (tx) => moveSession(tx, sessionId, draft, now)),
  );
}

/** Changes a session's coaches, for it only or for its group. Coordinators only. */
export async function setSessionCoachesAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  coachIds: readonly string[],
  permanent: boolean,
  now: Date,
): Promise<SessionChangeResult> {
  const access = await asChanger(db, signedIn, facilityId);
  return asResult(() =>
    withFacility(db, access.facilityId, (tx) =>
      setSessionCoaches(tx, sessionId, coachIds, permanent, now),
    ),
  );
}

/** Sets a session's capacity. Coordinators only. */
export async function setSessionCapacityAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  capacity: number,
  now: Date,
): Promise<SessionChangeResult> {
  const access = await asChanger(db, signedIn, facilityId);
  return asResult(() =>
    withFacility(db, access.facilityId, (tx) => setSessionCapacity(tx, sessionId, capacity, now)),
  );
}

export async function cancelSessionAs(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  sessionId: string,
  now: Date,
  creditMembers = false,
): Promise<SessionChangeResult> {
  const access = await asChanger(db, signedIn, facilityId);
  return asResult(() =>
    withFacility(db, access.facilityId, (tx) => cancelSession(tx, sessionId, now, creditMembers)),
  );
}
