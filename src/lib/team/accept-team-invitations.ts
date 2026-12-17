import type { PrismaClient } from "@/generated/prisma/client";

export async function acceptTeamInvitations(
  db: Pick<PrismaClient, "$queryRaw">,
  loginId: string,
): Promise<number> {
  const rows = await db.$queryRaw<{ accepted: number }[]>`
    select accept_team_invitations(${loginId}::uuid) as accepted`;
  return rows[0]?.accepted ?? 0;
}
