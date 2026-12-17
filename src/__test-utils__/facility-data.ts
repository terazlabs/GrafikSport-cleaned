import { randomUUID } from "node:crypto";

import type { FacilityRoleKind, PrismaClient } from "@/generated/prisma/client";
import { withFacility } from "@/lib/db/facility-scope";

/**
 * Test data builders (TESTING.md → Test Organization). They write through the
 * same paths as the app: facilities and roles inside the facility scope,
 * people through the plain client.
 */

export async function createFacility(db: PrismaClient, name = "Test facility"): Promise<string> {
  const id = randomUUID();
  await withFacility(db, id, (tx) => tx.facility.create({ data: { id, name } }));
  return id;
}

export async function createPerson(db: PrismaClient, givenName = "Test"): Promise<string> {
  const person = await db.person.create({
    data: { givenName, familyName: "Person", email: `${randomUUID()}@example.test` },
  });
  return person.id;
}

export async function addRole(
  db: PrismaClient,
  facilityId: string,
  personId: string,
  kind: FacilityRoleKind = "MEMBER",
): Promise<string> {
  const role = await withFacility(db, facilityId, (tx) =>
    tx.facilityRole.create({ data: { personId, kind } }),
  );
  return role.id;
}
