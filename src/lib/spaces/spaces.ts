import { Prisma } from "@/generated/prisma/client";
import type { FacilityTransaction } from "@/lib/db/facility-scope";

import { checkSpaceName, type SpaceNameProblem } from "./space-rules";

/** A space as the coordinators' list shows it. */
export interface Space {
  readonly id: string;
  readonly name: string;
  /** When it was archived, or null while it can be chosen. */
  readonly archivedAt: Date | null;
}

/** A space that can be chosen for a new group, weekly time or session. */
export interface ChoosableSpace {
  readonly id: string;
  readonly name: string;
}

export type SpaceChange =
  | { readonly ok: true; readonly space: Space }
  | { readonly ok: false; readonly problem: SpaceNameProblem | "notFound" };

const spaceFields = { id: true, name: true, archivedAt: true } as const;

/** Every space at the facility: active ones first, then archived, each by name. */
export async function listSpaces(tx: FacilityTransaction): Promise<Space[]> {
  const spaces = await tx.space.findMany({ select: spaceFields });
  return spaces.sort(
    (a, b) =>
      Number(a.archivedAt !== null) - Number(b.archivedAt !== null) ||
      a.name.localeCompare(b.name, "pl", { numeric: true }),
  );
}

export async function listChoosableSpaces(tx: FacilityTransaction): Promise<ChoosableSpace[]> {
  const spaces = await tx.space.findMany({
    where: { archivedAt: null },
    select: { id: true, name: true },
  });
  return spaces.sort((a, b) => a.name.localeCompare(b.name, "pl", { numeric: true }));
}

/**
 * The space with this id if it can be chosen now: it belongs to the selected
 * facility and isn't archived. Null otherwise, including for another
 * facility's space or an id that isn't a valid uuid. Use it to check a
 * submitted space before saving a group, weekly time or session.
 */
export async function findChoosableSpace(
  tx: FacilityTransaction,
  spaceId: string,
): Promise<ChoosableSpace | null> {
  if (!isUuid(spaceId)) return null;
  return tx.space.findFirst({
    where: { id: spaceId, archivedAt: null },
    select: { id: true, name: true },
  });
}

/** Adds an active space, if its name is valid and not used by another active space. */
export async function addSpace(tx: FacilityTransaction, rawName: string): Promise<SpaceChange> {
  const check = checkSpaceName(rawName, await activeNames(tx));
  if (!check.ok) return check;
  return unlessTaken(() => tx.space.create({ data: { name: check.name }, select: spaceFields }));
}

/** Renames an active space. Archived spaces keep the name they had. */
export async function renameSpace(
  tx: FacilityTransaction,
  spaceId: string,
  rawName: string,
): Promise<SpaceChange> {
  const space = await findChoosableSpace(tx, spaceId);
  if (space === null) return { ok: false, problem: "notFound" };
  const check = checkSpaceName(rawName, await activeNames(tx, space.id));
  if (!check.ok) return check;
  return unlessTaken(() =>
    tx.space.update({ where: { id: space.id }, data: { name: check.name }, select: spaceFields }),
  );
}

/**
 * Archives a space: it keeps its history but can no longer be chosen.
 * Archiving an archived space changes nothing.
 */
export async function archiveSpace(
  tx: FacilityTransaction,
  spaceId: string,
  now: Date,
): Promise<SpaceChange> {
  if (!isUuid(spaceId)) return { ok: false, problem: "notFound" };
  const space = await tx.space.findFirst({ where: { id: spaceId }, select: spaceFields });
  if (space === null) return { ok: false, problem: "notFound" };
  if (space.archivedAt !== null) return { ok: true, space };
  const archived = await tx.space.update({
    where: { id: space.id },
    data: { archivedAt: now },
    select: spaceFields,
  });
  return { ok: true, space: archived };
}

async function activeNames(tx: FacilityTransaction, exceptId?: string): Promise<string[]> {
  const spaces = await tx.space.findMany({
    where: { archivedAt: null, ...(exceptId !== undefined && { id: { not: exceptId } }) },
    select: { name: true },
  });
  return spaces.map((space) => space.name);
}

/**
 * Saves a name that passed the check, or reports it taken when another active
 * space got the same name in the moment since: the database's unique index
 * decides between two coordinators saving at once.
 */
async function unlessTaken(save: () => Promise<Space>): Promise<SpaceChange> {
  try {
    return { ok: true, space: await save() };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, problem: "taken" };
    }
    throw error;
  }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids come from forms; one that isn't a uuid would make PostgreSQL raise an error. */
function isUuid(value: string): boolean {
  return uuidPattern.test(value);
}
