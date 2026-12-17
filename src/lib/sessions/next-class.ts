import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { type LocalDate, toLocalDate } from "@/lib/groups/local-date";

export async function nextClassDate(
  tx: FacilityTransaction,
  groupId: string,
  now: Date,
): Promise<LocalDate | null> {
  const group = await tx.group.findUnique({ where: { id: groupId }, select: { endedAt: true } });
  if (group === null || group.endedAt !== null) return null;
  const session = await tx.session.findFirst({
    where: { groupId, cancelled: false, startsAt: { gt: now } },
    orderBy: { startsAt: "asc" },
    select: { localDate: true },
  });
  return session === null ? null : toLocalDate(session.localDate);
}
