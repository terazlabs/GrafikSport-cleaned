import type { Prisma } from "@/generated/prisma/client";
import type { FacilityTransaction } from "@/lib/db/facility-scope";

import type { NotificationDraft } from "./notification-kinds";

export async function queueNotification(
  tx: FacilityTransaction,
  draft: NotificationDraft,
  now: Date,
): Promise<void> {
  await queueNotifications(tx, [draft], now);
}

/**
 * Queues several notifications in the same transaction. A draft repeated
 * exactly (the same kind, person and parameters) is queued once, so a change
 * that names someone twice doesn't mail them twice.
 */
export async function queueNotifications(
  tx: FacilityTransaction,
  drafts: readonly NotificationDraft[],
  now: Date,
): Promise<void> {
  const seen = new Set<string>();
  const rows: Prisma.NotificationQueueCreateManyInput[] = [];
  for (const draft of drafts) {
    const key = `${draft.kind}:${draft.personId}:${JSON.stringify(draft.params)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      personId: draft.personId,
      kind: draft.kind,
      params: draft.params as unknown as Prisma.InputJsonObject,
      createdAt: now,
      updatedAt: now,
    });
  }
  if (rows.length === 0) return;
  await tx.notificationQueue.createMany({ data: rows });
}
