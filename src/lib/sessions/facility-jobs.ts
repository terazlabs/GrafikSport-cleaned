import type { PrismaClient } from "@/generated/prisma/client";
import { type FacilityTransaction, withFacility } from "@/lib/db/facility-scope";
import { lockGroupSchedules } from "@/lib/groups/groups";

import {
  addCounts,
  type GenerationCounts,
  noChanges,
  syncGroupSessions,
} from "./session-generation";

type Database = Pick<PrismaClient, "$transaction" | "$queryRaw">;

/**
 * Every facility's id, through facility_ids_for_jobs() (migration
 * 20261130140000_sessions): the only way to list facilities with no
 * facility selected, and it shows nothing but their ids.
 */
export async function facilityIdsForJobs(db: Pick<PrismaClient, "$queryRaw">): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`select facility_ids_for_jobs() as id`;
  return rows.map((row) => row.id);
}

/**
 * Generates the selected facility's sessions: for each running group, the
 * sessions its weekly times give in the window. A session that would
 * double-book a space or coach (one moved there by hand) is left out and
 * counted, so one conflict doesn't stop the rest.
 */
export async function generateFacilitySessions(
  tx: FacilityTransaction,
  now: Date,
): Promise<GenerationCounts> {
  await lockGroupSchedules(tx);
  const groups = await tx.group.findMany({
    where: { endedAt: null },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  let counts = noChanges;
  for (const group of groups) {
    counts = addCounts(counts, await syncGroupSessions(tx, group.id, now, "skip"));
  }
  return counts;
}

/** What the job did at one facility. */
export type FacilityJobResult =
  | ({ readonly facilityId: string; readonly ok: true } & GenerationCounts)
  | { readonly facilityId: string; readonly ok: false };

/**
 * Runs the generation at every facility, one transaction each. A facility
 * that fails is reported and the job carries on with the next; its error is
 * passed to `onError` (for the log, without personal data).
 */
export async function generateAllSessions(
  db: Database,
  now: Date,
  onError: (facilityId: string, error: unknown) => void,
): Promise<FacilityJobResult[]> {
  const results: FacilityJobResult[] = [];
  for (const facilityId of await facilityIdsForJobs(db)) {
    try {
      const counts = await withFacility(db, facilityId, (tx) => generateFacilitySessions(tx, now), {
        timeout: 60_000,
      });
      results.push({ facilityId, ok: true, ...counts });
    } catch (error) {
      onError(facilityId, error);
      results.push({ facilityId, ok: false });
    }
  }
  return results;
}
