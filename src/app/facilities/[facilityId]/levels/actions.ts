"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { parseLocalizedTextForm } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import {
  changeError,
  emptyLevelForm,
  type LevelFormState,
  nameError,
  typedNames,
} from "@/lib/levels/level-form";
import { isMoveDirection, LevelChangeError } from "@/lib/levels/level-rules";
import {
  addLevel,
  levelNameMaxLength,
  moveLevel,
  removeLevel,
  renameLevel,
} from "@/lib/levels/levels";

import { coordinatorFacility } from "./coordinator-facility";

function levelsPath(facilityId: string): string {
  return `/facilities/${facilityId}/levels`;
}

export async function addLevelAction(
  facilityId: string,
  _previous: LevelFormState,
  form: FormData,
): Promise<LevelFormState> {
  const db = database();
  const facility = await coordinatorFacility(db, facilityId);
  const name = parseLocalizedTextForm(form, "name", { maxLength: levelNameMaxLength });
  if (!name.ok) return { error: nameError(name.problems), names: typedNames(form) };

  await withFacility(db, facility, (tx) => addLevel(tx, name.text));
  revalidatePath(levelsPath(facility));
  return emptyLevelForm;
}

export async function renameLevelAction(
  facilityId: string,
  levelId: string,
  _previous: LevelFormState,
  form: FormData,
): Promise<LevelFormState> {
  const db = database();
  const facility = await coordinatorFacility(db, facilityId);
  const name = parseLocalizedTextForm(form, "name", { maxLength: levelNameMaxLength });
  if (!name.ok) return { error: nameError(name.problems), names: typedNames(form) };

  try {
    await withFacility(db, facility, (tx) => renameLevel(tx, levelId, name.text));
  } catch (error) {
    if (error instanceof LevelChangeError) {
      return { error: changeError(error.problem), names: typedNames(form) };
    }
    throw error;
  }
  revalidatePath(levelsPath(facility));
  redirect(levelsPath(facility));
}

export async function moveLevelAction(
  facilityId: string,
  levelId: string,
  direction: unknown,
): Promise<void> {
  const db = database();
  const facility = await coordinatorFacility(db, facilityId);
  if (!isMoveDirection(direction)) return;

  try {
    await withFacility(db, facility, (tx) => moveLevel(tx, levelId, direction));
  } catch (error) {
    // Removed meanwhile by someone else: the refreshed list shows it's gone.
    if (!(error instanceof LevelChangeError)) throw error;
  }
  revalidatePath(levelsPath(facility));
}

export async function removeLevelAction(
  facilityId: string,
  levelId: string,
  _previous: LevelFormState,
  form: FormData,
): Promise<LevelFormState> {
  const db = database();
  const facility = await coordinatorFacility(db, facilityId);
  const replacement = form.get("replacement");
  const replacementLevelId =
    typeof replacement === "string" && replacement !== "" ? replacement : null;

  try {
    await withFacility(db, facility, (tx) => removeLevel(tx, { levelId, replacementLevelId }));
  } catch (error) {
    if (error instanceof LevelChangeError) {
      return { ...emptyLevelForm, error: changeError(error.problem) };
    }
    throw error;
  }
  revalidatePath(levelsPath(facility));
  redirect(levelsPath(facility));
}
