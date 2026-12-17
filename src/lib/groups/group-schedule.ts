import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { joinRequestCanceller } from "@/lib/requests/request-schedule";
import { sessionGenerator } from "@/lib/sessions/session-generation";

export type GroupScheduleChange =
  | { readonly kind: "created" }
  | {
      readonly kind: "changed";
      /** A weekly time was added, removed or moved (day, time or space). */
      readonly weeklyTimes: boolean;
      readonly coaches: boolean;
      readonly capacity: boolean;
    }
  | { readonly kind: "ended" };

export interface GroupScheduleListener {
  /** What follows the changes, for error messages and tests. */
  readonly name: string;
  groupChanged(
    tx: FacilityTransaction,
    groupId: string,
    change: GroupScheduleChange,
    now: Date,
  ): Promise<void>;
}

export const groupScheduleListeners: readonly GroupScheduleListener[] = [
  sessionGenerator,
  joinRequestCanceller,
];

/** Tells every listener about a change, one after another. */
export async function announceScheduleChange(
  tx: FacilityTransaction,
  listeners: readonly GroupScheduleListener[],
  groupId: string,
  change: GroupScheduleChange,
  now: Date,
): Promise<void> {
  for (const listener of listeners) await listener.groupChanged(tx, groupId, change, now);
}
