import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@/generated/prisma/client";
import { withFacility } from "@/lib/db/facility-scope";
import { addDays, fromLocalDate, localDateIn } from "@/lib/groups/local-date";

export interface TestSessionOptions {
  readonly groupId: string;
  readonly startsAt: Date;
  /** Defaults to 60. */
  readonly durationMinutes?: number;
  /** Defaults to the group's first weekly time's space. */
  readonly spaceId?: string;
  /** Defaults to the group's coaches. */
  readonly coachIds?: readonly string[];
  /** Defaults to the group's capacity. */
  readonly capacity?: number;
  readonly cancelled?: boolean;
}

/** A session of a group; returns its id. */
export async function createSession(
  db: PrismaClient,
  facilityId: string,
  options: TestSessionOptions,
): Promise<string> {
  return withFacility(db, facilityId, async (tx) => {
    const facility = await tx.facility.findUniqueOrThrow({ where: { id: facilityId } });
    const group = await tx.group.findUniqueOrThrow({
      where: { id: options.groupId },
      include: { weeklyTimes: { take: 1 }, coaches: true },
    });
    const spaceId = options.spaceId ?? group.weeklyTimes[0]?.spaceId;
    if (spaceId === undefined)
      throw new Error("The group has no weekly time to take a space from.");
    const localDate = localDateIn(facility.timeZone, options.startsAt);
    const isoDay = ((fromLocalDate(localDate).getUTCDay() + 6) % 7) + 1;
    const cancelled = options.cancelled === true;
    const session = await tx.session.create({
      data: {
        groupId: group.id,
        weeklyTimeId: randomUUID(),
        weekOf: fromLocalDate(addDays(localDate, 1 - isoDay)),
        localDate: fromLocalDate(localDate),
        startsAt: options.startsAt,
        endsAt: new Date(options.startsAt.getTime() + (options.durationMinutes ?? 60) * 60_000),
        spaceId,
        capacity: options.capacity ?? group.capacity,
        cancelled,
        cancelledAt: cancelled ? new Date("2026-11-30T10:00:00Z") : null,
      },
    });
    const coachIds = options.coachIds ?? group.coaches.map((coach) => coach.personId);
    await tx.sessionCoach.createMany({
      data: coachIds.map((personId) => ({
        sessionId: session.id,
        personId,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        cancelled: session.cancelled,
      })),
    });
    return session.id;
  });
}
