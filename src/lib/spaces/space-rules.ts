/** The longest space name, in characters (the migration checks it too). */
export const spaceNameMaxLength = 60;

/** Why a space name was refused; each has a message in the "Spaces" catalog. */
export type SpaceNameProblem = "empty" | "tooLong" | "taken";

export type SpaceNameCheck =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly problem: SpaceNameProblem };

/** A name as stored: no space at either end, and single spaces inside. */
export function normalizeSpaceName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/**
 * Checks a name typed for a new or renamed space. `otherActiveNames` are the
 * names of the facility's other active spaces (not the one being renamed):
 * an active space's name must differ from theirs, ignoring case. Archived
 * spaces don't count, so a new space can take an archived one's name.
 */
export function checkSpaceName(raw: string, otherActiveNames: readonly string[]): SpaceNameCheck {
  const name = normalizeSpaceName(raw);
  if (name === "") return { ok: false, problem: "empty" };
  if (Array.from(name).length > spaceNameMaxLength) return { ok: false, problem: "tooLong" };
  const key = sameNameKey(name);
  if (otherActiveNames.some((other) => sameNameKey(other) === key)) {
    return { ok: false, problem: "taken" };
  }
  return { ok: true, name };
}

/**
 * Whether a space can be chosen for a new group, weekly time or session: only
 * while it isn't archived. An archived space keeps its history.
 */
export function isChoosableSpace(space: { readonly archivedAt: Date | null }): boolean {
  return space.archivedAt === null;
}

/** Two names are the same space name when they differ only in case. */
function sameNameKey(name: string): string {
  return normalizeSpaceName(name).toLowerCase();
}
