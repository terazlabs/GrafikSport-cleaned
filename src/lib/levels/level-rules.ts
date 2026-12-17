/** Why a change to the levels was refused. */
export type LevelChangeProblem =
  /** The level doesn't exist, or belongs to another facility. */
  | "not-found"
  /** A facility always keeps at least one level. */
  | "last-level"
  /** Groups use the level, so they need a level to move to. */
  | "replacement-required"
  /** The replacement is the level being removed, or isn't one of the facility's levels. */
  | "invalid-replacement";

/** Thrown when a change to the levels breaks a rule; nothing is changed. */
export class LevelChangeError extends Error {
  override readonly name = "LevelChangeError";
  readonly problem: LevelChangeProblem;

  constructor(problem: LevelChangeProblem) {
    super(`The proficiency levels were not changed: ${problem}.`);
    this.problem = problem;
  }
}

export interface LevelRemoval {
  /** Every level of the facility. */
  readonly levelIds: readonly string[];
  /** The level to remove. */
  readonly levelId: string;
  /** Where its groups go, if the coordinator chose one. */
  readonly replacementLevelId: string | null;
  /** Whether anything (such as a group) uses the level. */
  readonly inUse: boolean;
}

/**
 * Whether a level may be removed, or why not. A level that nothing uses
 * needs no replacement, but a replacement given anyway must still be valid.
 */
export function checkLevelRemoval({
  levelIds,
  levelId,
  replacementLevelId,
  inUse,
}: LevelRemoval): LevelChangeProblem | null {
  if (!levelIds.includes(levelId)) return "not-found";
  if (levelIds.length === 1) return "last-level";
  if (
    replacementLevelId !== null &&
    (replacementLevelId === levelId || !levelIds.includes(replacementLevelId))
  ) {
    return "invalid-replacement";
  }
  if (inUse && replacementLevelId === null) return "replacement-required";
  return null;
}

export type MoveDirection = "up" | "down";

export function isMoveDirection(value: unknown): value is MoveDirection {
  return value === "up" || value === "down";
}

/**
 * The order after moving one level a place up (earlier) or down (later).
 * Moving the first level up or the last one down changes nothing. Returns
 * null when the level isn't in the list.
 */
export function moveInOrder(
  orderedIds: readonly string[],
  levelId: string,
  direction: MoveDirection,
): string[] | null {
  const from = orderedIds.indexOf(levelId);
  if (from === -1) return null;
  const to = direction === "up" ? from - 1 : from + 1;
  const order = [...orderedIds];
  if (to < 0 || to >= order.length) return order;
  order.splice(from, 1);
  order.splice(to, 0, levelId);
  return order;
}
