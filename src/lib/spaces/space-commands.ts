import type { PrismaClient } from "@/generated/prisma/client";
import { asCoordinator } from "@/lib/facility-settings/as-coordinator";

import {
  addSpace,
  archiveSpace,
  listSpaces,
  renameSpace,
  type Space,
  type SpaceChange,
} from "./spaces";

type Database = Pick<PrismaClient, "$transaction">;
type SignedIn = { readonly personId: string } | null;

/** The facility's name and all its spaces, for the spaces screen. */
export async function spacesScreen(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
): Promise<{ readonly facilityName: string; readonly spaces: Space[] }> {
  return asCoordinator(db, signedIn, facilityId, async (tx) => {
    const facility = await tx.facility.findUniqueOrThrow({
      where: { id: facilityId },
      select: { name: true },
    });
    return { facilityName: facility.name, spaces: await listSpaces(tx) };
  });
}

export async function addSpaceAsCoordinator(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  name: string,
): Promise<SpaceChange> {
  return asCoordinator(db, signedIn, facilityId, (tx) => addSpace(tx, name));
}

export async function renameSpaceAsCoordinator(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  spaceId: string,
  name: string,
): Promise<SpaceChange> {
  return asCoordinator(db, signedIn, facilityId, (tx) => renameSpace(tx, spaceId, name));
}

export async function archiveSpaceAsCoordinator(
  db: Database,
  signedIn: SignedIn,
  facilityId: string,
  spaceId: string,
  now: Date,
): Promise<SpaceChange> {
  return asCoordinator(db, signedIn, facilityId, (tx) => archiveSpace(tx, spaceId, now));
}
