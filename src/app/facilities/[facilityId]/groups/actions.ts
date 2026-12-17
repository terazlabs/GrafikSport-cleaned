"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { GroupLevelFormState } from "@/components/groups/GroupLevelForm";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import type { SignedIn } from "@/lib/auth/signed-in";
import { database } from "@/lib/db/client";
import {
  createGroupAs,
  endGroupAs,
  setGroupLevelAs,
  updateGroupAs,
} from "@/lib/groups/group-commands";
import {
  draftFromValues,
  type GroupFormState,
  readGroupForm,
  refusedForm,
} from "@/lib/groups/group-form";

import { orNotFound } from "../or-not-found";

function groupsPath(facilityId: string, groupId?: string): string {
  const base = `/facilities/${facilityId}/groups`;
  return groupId === undefined ? base : `${base}/${groupId}`;
}

async function signedInOrRedirect(): Promise<SignedIn> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  return signedIn;
}

export async function createGroupAction(
  facilityId: string,
  previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const signedIn = await signedInOrRedirect();
  const values = readGroupForm(form);
  const parsed = draftFromValues(values);
  if (!parsed.ok) return refusedForm(previous, values, parsed.problems);

  const result = await orNotFound(
    createGroupAs(database(), signedIn, facilityId, parsed.draft, new Date()),
  );
  if (!result.ok) return refusedForm(previous, values, result.problems);
  revalidatePath(groupsPath(facilityId));
  redirect(groupsPath(facilityId, result.value.groupId));
}

export async function updateGroupAction(
  facilityId: string,
  groupId: string,
  previous: GroupFormState,
  form: FormData,
): Promise<GroupFormState> {
  const signedIn = await signedInOrRedirect();
  const values = readGroupForm(form);
  const parsed = draftFromValues(values);
  if (!parsed.ok) return refusedForm(previous, values, parsed.problems);

  const result = await orNotFound(
    updateGroupAs(database(), signedIn, facilityId, groupId, parsed.draft, new Date()),
  );
  if (!result.ok) return refusedForm(previous, values, result.problems);
  revalidatePath(groupsPath(facilityId));
  redirect(groupsPath(facilityId, groupId));
}

export async function setGroupLevelAction(
  facilityId: string,
  groupId: string,
  previous: GroupLevelFormState,
  form: FormData,
): Promise<GroupLevelFormState> {
  const signedIn = await signedInOrRedirect();
  const level = form.get("level");
  const levelId = typeof level === "string" ? level : "";

  const result = await orNotFound(
    setGroupLevelAs(database(), signedIn, facilityId, groupId, levelId),
  );
  revalidatePath(groupsPath(facilityId));
  return {
    problems: result.ok ? [] : result.problems,
    saved: result.ok,
    levelId,
    attempt: previous.attempt + 1,
  };
}

export async function endGroupAction(facilityId: string, groupId: string): Promise<void> {
  const signedIn = await signedInOrRedirect();
  // An unknown group is "not found" like a refusal; ending twice changes nothing.
  const result = await orNotFound(
    endGroupAs(database(), signedIn, facilityId, groupId, new Date()),
  );
  if (!result.ok) redirect(groupsPath(facilityId));
  revalidatePath(groupsPath(facilityId));
  redirect(groupsPath(facilityId, groupId));
}
