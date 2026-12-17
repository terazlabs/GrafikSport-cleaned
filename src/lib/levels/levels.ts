import type { LocalizedText } from "@/lib/content/localized-text";
import type { FacilityTransaction } from "@/lib/db/facility-scope";

import {
  checkLevelRemoval,
  LevelChangeError,
  type MoveDirection,
  moveInOrder,
} from "./level-rules";
import { type LevelUser, levelUsers } from "./level-users";

/** A level as the app shows it. */
export interface ProficiencyLevel {
  readonly id: string;
  readonly name: LocalizedText;
}

/** Longest level name in any language, in characters. */
export const levelNameMaxLength = 60;

const levelColumns = { id: true, namePl: true, nameEn: true, nameUk: true } as const;

function toLevel(row: {
  id: string;
  namePl: string;
  nameEn: string | null;
  nameUk: string | null;
}): ProficiencyLevel {
  return { id: row.id, name: { pl: row.namePl, en: row.nameEn, uk: row.nameUk } };
}

function nameColumns(name: LocalizedText) {
  return { namePl: name.pl, nameEn: name.en, nameUk: name.uk };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids come from URLs and forms; one that can't be a level id finds nothing. */
function isLevelId(value: string): boolean {
  return uuidPattern.test(value);
}

/**
 * Makes changes to the facility's list of levels wait for each other, so
 * two coordinators removing the last two levels at once can't leave none,
 * and positions are read and written without a race. Locks the facility row
 * without blocking foreign keys that point at it.
 */
async function lockLevels(tx: FacilityTransaction): Promise<void> {
  await tx.$queryRaw`select id from facility where id = current_facility_id() for no key update`;
}

/** The facility's levels, in their order. */
export async function listLevels(tx: FacilityTransaction): Promise<ProficiencyLevel[]> {
  const rows = await tx.proficiencyLevel.findMany({
    select: levelColumns,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map(toLevel);
}

/** One of the facility's levels, or null. */
export async function findLevel(
  tx: FacilityTransaction,
  levelId: string,
): Promise<ProficiencyLevel | null> {
  if (!isLevelId(levelId)) return null;
  const row = await tx.proficiencyLevel.findUnique({
    where: { id: levelId },
    select: levelColumns,
  });
  return row === null ? null : toLevel(row);
}

/** Adds a level at the end of the list. */
export async function addLevel(
  tx: FacilityTransaction,
  name: LocalizedText,
): Promise<ProficiencyLevel> {
  await lockLevels(tx);
  const { _max } = await tx.proficiencyLevel.aggregate({ _max: { position: true } });
  const row = await tx.proficiencyLevel.create({
    data: { ...nameColumns(name), position: (_max.position ?? 0) + 1 },
    select: levelColumns,
  });
  return toLevel(row);
}

/** Changes a level's name in every language at once. */
export async function renameLevel(
  tx: FacilityTransaction,
  levelId: string,
  name: LocalizedText,
): Promise<void> {
  const { count } = isLevelId(levelId)
    ? await tx.proficiencyLevel.updateMany({ where: { id: levelId }, data: nameColumns(name) })
    : { count: 0 };
  if (count === 0) throw new LevelChangeError("not-found");
}

/** Moves a level one place up or down the list. */
export async function moveLevel(
  tx: FacilityTransaction,
  levelId: string,
  direction: MoveDirection,
): Promise<void> {
  await lockLevels(tx);
  const levels = await listLevels(tx);
  const order = moveInOrder(
    levels.map((level) => level.id),
    levelId,
    direction,
  );
  if (order === null) throw new LevelChangeError("not-found");
  // Renumbers from 1, which also closes gaps left by removed levels.
  for (const [index, id] of order.entries()) {
    await tx.proficiencyLevel.update({ where: { id }, data: { position: index + 1 } });
  }
}

/** How many things (such as groups) use the level. */
export async function countLevelUse(
  tx: FacilityTransaction,
  levelId: string,
  users: readonly LevelUser[] = levelUsers,
): Promise<number> {
  if (!isLevelId(levelId)) return 0;
  let total = 0;
  for (const user of users) total += await user.countUsing(tx, levelId);
  return total;
}

export async function removeLevel(
  tx: FacilityTransaction,
  { levelId, replacementLevelId }: { levelId: string; replacementLevelId: string | null },
  users: readonly LevelUser[] = levelUsers,
): Promise<{ moved: number }> {
  await lockLevels(tx);
  const levelIds = (await listLevels(tx)).map((level) => level.id);
  const inUse = levelIds.includes(levelId) && (await countLevelUse(tx, levelId, users)) > 0;
  const problem = checkLevelRemoval({ levelIds, levelId, replacementLevelId, inUse });
  if (problem !== null) throw new LevelChangeError(problem);

  let moved = 0;
  if (replacementLevelId !== null) {
    for (const user of users) moved += await user.moveToLevel(tx, levelId, replacementLevelId);
  }
  await tx.proficiencyLevel.delete({ where: { id: levelId } });
  return { moved };
}
