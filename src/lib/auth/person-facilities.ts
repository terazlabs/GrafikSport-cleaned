import type { PrismaClient } from "@/generated/prisma/client";

/** A facility where the signed-in person has a role. */
export interface PersonFacility {
  readonly id: string;
  readonly name: string;
}

/**
 * The facilities where a signed-in login's person holds a role, by name, for
 * the home page's list of links. The lookup across facilities happens only in
 * the database function person_facilities() (migration 20261201150000_person_facilities):
 * it returns the login's own facilities and their names, nothing else. Called
 * with no facility selected, like everything about signing in.
 */
export async function personFacilities(
  db: Pick<PrismaClient, "$queryRaw">,
  userId: string,
): Promise<PersonFacility[]> {
  const rows = await db.$queryRaw<{ facility_id: string; facility_name: string }[]>`
    select facility_id, facility_name from person_facilities(${userId}::uuid)`;
  return rows.map((row) => ({ id: row.facility_id, name: row.facility_name }));
}
