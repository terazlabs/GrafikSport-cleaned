import type { Prisma, PrismaClient } from "@/generated/prisma/client";

/** The Prisma client inside a facility-scoped transaction. */
export type FacilityTransaction = Prisma.TransactionClient;

export interface FacilityScopeOptions {
  readonly isolationLevel?: Prisma.TransactionIsolationLevel;
  /** Longest time the transaction may run, in milliseconds (Prisma's default: 5000). */
  readonly timeout?: number;
}

/** Thrown before any query runs when the facility to select isn't valid. */
export class FacilityScopeError extends Error {
  override readonly name = "FacilityScopeError";
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withFacility<T>(
  client: Pick<PrismaClient, "$transaction">,
  facilityId: string,
  work: (tx: FacilityTransaction) => Promise<T>,
  options: FacilityScopeOptions = {},
): Promise<T> {
  assertFacilityId(facilityId);
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`select set_config('app.facility_id', ${facilityId}, true)`;
    return work(tx);
  }, options);
}

function assertFacilityId(facilityId: unknown): asserts facilityId is string {
  if (typeof facilityId !== "string" || facilityId === "") {
    throw new FacilityScopeError("No facility selected: facility data needs exactly one facility.");
  }
  if (!uuidPattern.test(facilityId)) {
    throw new FacilityScopeError("The facility to select is not a valid facility id.");
  }
}
