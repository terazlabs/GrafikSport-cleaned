import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@/generated/prisma/client";
import { withFacility } from "@/lib/db/facility-scope";

export async function createSpace(
  db: PrismaClient,
  facilityId: string,
  options: { readonly name?: string; readonly archived?: boolean } = {},
): Promise<string> {
  const space = await withFacility(db, facilityId, (tx) =>
    tx.space.create({
      data: {
        name: options.name ?? `Court ${randomUUID().slice(0, 8)}`,
        archivedAt: options.archived === true ? new Date("2026-11-30T10:00:00Z") : null,
      },
    }),
  );
  return space.id;
}
