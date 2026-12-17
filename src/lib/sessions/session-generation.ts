import { randomUUID } from "node:crypto";

import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { GroupChangeError } from "@/lib/groups/group-rules";
import type { GroupScheduleListener } from "@/lib/groups/group-schedule";
import { fromLocalDate, localDateIn, toLocalDate } from "@/lib/groups/local-date";
import { isIsoDayOfWeek } from "@/lib/groups/weekly-time";

import { releaseSessionPlaces } from "./session-cancellation";
import { type ExistingSession, planGroupSessions, sessionsToCancelWhenEnded } from "./session-plan";
import { type Booking, bookingConflicts, type OtherBooking } from "./session-rules";
import { mondayOf, type PlannedSession, plannedSessions } from "./session-times";

/** What happens to a session that would double-book a space or coach. */
export type ConflictHandling =
  /** Refuse the whole change (a coordinator is changing the group): GroupChangeError. */
  | "refuse"
  /** Leave that session out and carry on (the cron job). */
  | "skip";

/** How many sessions one generation created, moved, cancelled and left out. */
export interface GenerationCounts {
  readonly created: number;
  readonly moved: number;
  readonly cancelled: number;
  /** Left out because they would double-book a space or coach ("skip"). */
  readonly skipped: number;
}

export const noChanges: GenerationCounts = { created: 0, moved: 0, cancelled: 0, skipped: 0 };

export function addCounts(a: GenerationCounts, b: GenerationCounts): GenerationCounts {
  return {
    created: a.created + b.created,
    moved: a.moved + b.moved,
    cancelled: a.cancelled + b.cancelled,
    skipped: a.skipped + b.skipped,
  };
}

/**
 * Lets this transaction write sessions that double-book for a moment, as
 * long as nothing is double-booked when it commits: moving a group's
 * sessions one by one after two weekly times swap days passes through such
 * a moment. Checked before writing by `bookingConflicts`; the database
 * checks again at commit, which also catches a concurrent change.
 */
export async function deferDoubleBookingChecks(tx: FacilityTransaction): Promise<void> {
  await tx.$executeRaw`set constraints session_space_not_double_booked, session_coach_not_double_booked deferred`;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/**
 * Non-cancelled sessions overlapping any of `bookings`, other than
 * `excludedIds`, with their coaches.
 */
export async function otherBookings(
  tx: FacilityTransaction,
  bookings: readonly Booking[],
  excludedIds: readonly string[],
): Promise<OtherBooking[]> {
  if (bookings.length === 0) return [];
  const from = new Date(Math.min(...bookings.map((booking) => booking.startsAt.getTime())));
  const until = new Date(Math.max(...bookings.map((booking) => booking.endsAt.getTime())));
  const rows = await tx.session.findMany({
    where: {
      cancelled: false,
      startsAt: { lt: until },
      endsAt: { gt: from },
      ...(excludedIds.length > 0 && { id: { notIn: [...excludedIds] } }),
    },
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      spaceId: true,
      coaches: { select: { personId: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    spaceId: row.spaceId,
    coachIds: row.coaches.map((coach) => coach.personId),
  }));
}

interface ExistingRow extends ExistingSession {
  readonly capacity: number;
  readonly ownCoaches: boolean;
  readonly coachIds: readonly string[];
}

/** A change to one existing session: a new time and place, new coaches, or both. */
interface SessionUpdate {
  readonly session: ExistingRow;
  readonly to: PlannedSession | null;
  readonly coachIds: readonly string[] | null;
}

/**
 * Makes the group's sessions follow its weekly times, coaches and capacity
 * (see session-plan.ts for what changes), or cancels its future sessions if
 * it has ended. Idempotent: a second run changes nothing. With "refuse", a
 * session that would double-book a space or coach throws GroupChangeError
 * ("spaceTaken" / "coachTaken") and nothing is written.
 */
export async function syncGroupSessions(
  tx: FacilityTransaction,
  groupId: string,
  now: Date,
  conflicts: ConflictHandling,
): Promise<GenerationCounts> {
  const group = await tx.group.findUnique({
    where: { id: groupId },
    select: { endedAt: true, capacity: true },
  });
  if (group === null) return noChanges;
  const weeklyTimes = await tx.groupWeeklyTime.findMany({
    where: { groupId },
    select: { id: true, dayOfWeek: true, startMinute: true, durationMinutes: true, spaceId: true },
  });
  const coaches = await tx.groupCoach.findMany({
    where: { groupId },
    select: { personId: true },
  });
  const { timeZone } = await tx.facility.findFirstOrThrow({ select: { timeZone: true } });
  const today = localDateIn(timeZone, now);

  const rows = await tx.session.findMany({
    where: { groupId, weekOf: { gte: fromLocalDate(mondayOf(today)) } },
    select: {
      id: true,
      weeklyTimeId: true,
      weekOf: true,
      localDate: true,
      startsAt: true,
      endsAt: true,
      spaceId: true,
      clockIssue: true,
      cancelled: true,
      moved: true,
      capacity: true,
      ownCoaches: true,
      coaches: { select: { personId: true } },
    },
  });
  const existing: ExistingRow[] = rows.map((row) => ({
    ...row,
    weekOf: toLocalDate(row.weekOf),
    localDate: toLocalDate(row.localDate),
    coachIds: row.coaches.map((coach) => coach.personId),
  }));

  if (group.endedAt !== null) {
    const cancel = sessionsToCancelWhenEnded(existing, now);
    if (cancel.length > 0) {
      await tx.session.updateMany({
        where: { id: { in: cancel } },
        data: { cancelled: true, cancelledAt: now },
      });
      // Their places end and their credits come back, as for a cancelled class.
      await releaseSessionPlaces(tx, { sessionIds: cancel, now });
    }
    return { ...noChanges, cancelled: cancel.length };
  }

  const plannedWeeklyTimes = weeklyTimes.flatMap((time) =>
    isIsoDayOfWeek(time.dayOfWeek) ? [{ ...time, dayOfWeek: time.dayOfWeek }] : [],
  );
  const groupCoachIds = coaches.map((coach) => coach.personId);
  const plan = planGroupSessions(
    plannedSessions(timeZone, plannedWeeklyTimes, today, now),
    existing,
    now,
  );

  // Every existing session that changes: moved, or given the group's coaches.
  const moves = new Map(plan.move.map((move) => [move.id, move.to]));
  const cancelled = new Set(plan.cancel);
  const updates: SessionUpdate[] = [];
  for (const session of existing) {
    if (session.cancelled || session.startsAt <= now || cancelled.has(session.id)) continue;
    const to = moves.get(session.id) ?? null;
    const coachIds =
      session.ownCoaches || sameSet(session.coachIds, groupCoachIds) ? null : groupCoachIds;
    if (to !== null || coachIds !== null) updates.push({ session, to, coachIds });
  }

  const updateBooking = (update: SessionUpdate): Booking => ({
    startsAt: update.to?.startsAt ?? update.session.startsAt,
    endsAt: update.to?.endsAt ?? update.session.endsAt,
    spaceId: update.to?.spaceId ?? update.session.spaceId,
    coachIds: update.coachIds ?? update.session.coachIds,
  });
  const createBooking = (planned: PlannedSession): Booking => ({
    ...planned,
    coachIds: groupCoachIds,
  });

  const others = await otherBookings(
    tx,
    [...updates.map(updateBooking), ...plan.create.map(createBooking)],
    [...updates.map((update) => update.session.id), ...plan.cancel],
  );
  let skipped = 0;
  const keep = (booking: Booking): boolean => {
    const problems = bookingConflicts(booking, others);
    if (problems.length === 0) return true;
    if (conflicts === "refuse") throw new GroupChangeError(problems);
    skipped += 1;
    return false;
  };
  const updatesToMake = updates.filter((update) => keep(updateBooking(update)));
  const creates = plan.create.filter((planned) => keep(createBooking(planned)));

  await deferDoubleBookingChecks(tx);
  if (plan.cancel.length > 0) {
    await tx.session.updateMany({
      where: { id: { in: [...plan.cancel] } },
      data: { cancelled: true, cancelledAt: now },
    });
    // A class whose weekly time was removed: its places end and its credits come back.
    await releaseSessionPlaces(tx, { sessionIds: plan.cancel, now });
  }
  let moved = 0;
  for (const update of updatesToMake) {
    const { session, to } = update;
    if (to !== null) {
      await tx.session.update({
        where: { id: session.id },
        data: {
          localDate: fromLocalDate(to.localDate),
          startsAt: to.startsAt,
          endsAt: to.endsAt,
          spaceId: to.spaceId,
          clockIssue: to.clockIssue,
        },
      });
      moved += 1;
    }
    if (update.coachIds !== null) {
      const booking = updateBooking(update);
      await tx.sessionCoach.deleteMany({ where: { sessionId: session.id } });
      await tx.sessionCoach.createMany({
        data: update.coachIds.map((personId) => ({
          sessionId: session.id,
          personId,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
          cancelled: false,
        })),
      });
    }
  }
  await tx.session.updateMany({
    where: {
      groupId,
      cancelled: false,
      startsAt: { gt: now },
      ownCapacity: false,
      capacity: { not: group.capacity },
    },
    data: { capacity: group.capacity },
  });

  if (creates.length > 0) {
    const sessions = creates.map((planned) => ({
      id: randomUUID(),
      groupId,
      weeklyTimeId: planned.weeklyTimeId,
      weekOf: fromLocalDate(planned.weekOf),
      localDate: fromLocalDate(planned.localDate),
      startsAt: planned.startsAt,
      endsAt: planned.endsAt,
      spaceId: planned.spaceId,
      clockIssue: planned.clockIssue,
      capacity: group.capacity,
    }));
    await tx.session.createMany({ data: sessions });
    await tx.sessionCoach.createMany({
      data: sessions.flatMap((session) =>
        groupCoachIds.map((personId) => ({
          sessionId: session.id,
          personId,
          startsAt: session.startsAt,
          endsAt: session.endsAt,
          cancelled: false,
        })),
      ),
    });
  }

  return { created: creates.length, moved, cancelled: plan.cancel.length, skipped };
}

/**
 * Generates and regenerates sessions when a group is created, changed or
 * ended: registered in `groupScheduleListeners`. A session that would
 * double-book a space or coach (one a coordinator moved there by hand)
 * refuses the group change, with the same problems as the group's own
 * double-booking check.
 */
export const sessionGenerator: GroupScheduleListener = {
  name: "sessions",
  async groupChanged(tx, groupId, _change, now) {
    await syncGroupSessions(tx, groupId, now, "refuse");
  },
};
