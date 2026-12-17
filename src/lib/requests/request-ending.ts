import type { Prisma } from "@/generated/prisma/client";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { creditIdsOfRequests, returnCredits } from "@/lib/make-ups/make-up-credits";

/**
 * Who decided a request. A person's own action (their decision, their withdrawal,
 * a coach's or coordinator's), or the system: a class or a group ended, or a
 * membership now covers the class. The system's decisions leave `decidedById` null.
 */
export type RequestDecider = { readonly personId: string } | "system";

/** How a waiting request ends without a place. */
export type EndingStatus = "WITHDRAWN" | "DECLINED" | "CANCELLED";

export interface EndWaitingInput {
  /** Which requests to end. Only waiting ones are ever matched: the status is added here. */
  readonly where: Prisma.JoinRequestWhereInput;
  readonly status: EndingStatus;
  readonly decider: RequestDecider;
  readonly now: Date;
  /** Other columns this ending sets, such as a decline's reason. */
  readonly data?: Omit<
    Prisma.JoinRequestUncheckedUpdateManyInput,
    "status" | "decidedAt" | "decidedById"
  >;
}

/**
 * Ends the waiting requests that match, without a place. Each one that ends gives
 * its make-up credit back (BOOKED -> UNUSED, still valid until its own expiry).
 * The credits are read before the requests change and returned only if the ending
 * took effect. Returns how many requests ended; 0 means none of them was waiting.
 */
export async function endWaitingRequests(
  tx: FacilityTransaction,
  input: EndWaitingInput,
): Promise<number> {
  const where: Prisma.JoinRequestWhereInput = { ...input.where, status: "WAITING" };
  const creditIds = await creditIdsOfRequests(tx, where);
  const { count } = await tx.joinRequest.updateMany({
    where,
    data: {
      ...input.data,
      status: input.status,
      decidedAt: input.now,
      decidedById: input.decider === "system" ? null : input.decider.personId,
    },
  });
  if (count > 0) await returnCredits(tx, creditIds);
  return count;
}

/**
 * Accepts one waiting request: it ends with a place, which the caller gives in the
 * same transaction. Its make-up credit, if it has one, stays booked. Throws if the
 * request isn't waiting, which undoes the transaction: every caller has just seen it
 * waiting under the lock, so a miss means the rules and the data disagree.
 */
export async function acceptWaitingRequest(
  tx: FacilityTransaction,
  input: { readonly requestId: string; readonly decider: RequestDecider; readonly now: Date },
): Promise<void> {
  const { count } = await tx.joinRequest.updateMany({
    where: { id: input.requestId, status: "WAITING" },
    data: {
      status: "ACCEPTED",
      decidedAt: input.now,
      decidedById: input.decider === "system" ? null : input.decider.personId,
    },
  });
  if (count !== 1) throw new Error(`join request ${input.requestId} is not waiting`);
}
