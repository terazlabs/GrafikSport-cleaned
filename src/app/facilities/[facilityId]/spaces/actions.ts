"use server";

import { revalidatePath } from "next/cache";

import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import {
  addSpaceAsCoordinator,
  archiveSpaceAsCoordinator,
  renameSpaceAsCoordinator,
} from "@/lib/spaces/space-commands";
import type { SpaceChange } from "@/lib/spaces/spaces";

import { orNotFound } from "../or-not-found";

export type SpaceFormState =
  | { readonly status: "idle" }
  | { readonly status: "saved" }
  | { readonly status: "refused"; readonly problem: Exclude<SpaceChange, { ok: true }>["problem"] };

export async function addSpaceAction(
  facilityId: string,
  _previous: SpaceFormState,
  form: FormData,
): Promise<SpaceFormState> {
  const signedIn = await currentSignIn();
  const result = await orNotFound(
    addSpaceAsCoordinator(database(), signedIn, facilityId, field(form, "name")),
  );
  return settle(facilityId, result);
}

export async function renameSpaceAction(
  facilityId: string,
  spaceId: string,
  _previous: SpaceFormState,
  form: FormData,
): Promise<SpaceFormState> {
  const signedIn = await currentSignIn();
  const result = await orNotFound(
    renameSpaceAsCoordinator(database(), signedIn, facilityId, spaceId, field(form, "name")),
  );
  return settle(facilityId, result);
}

/** Archives a space. `useActionState` also passes the previous state, which it ignores. */
export async function archiveSpaceAction(
  facilityId: string,
  spaceId: string,
): Promise<SpaceFormState> {
  const signedIn = await currentSignIn();
  const result = await orNotFound(
    archiveSpaceAsCoordinator(database(), signedIn, facilityId, spaceId, new Date()),
  );
  return settle(facilityId, result);
}

function settle(facilityId: string, result: SpaceChange): SpaceFormState {
  if (!result.ok) return { status: "refused", problem: result.problem };
  revalidatePath(`/facilities/${facilityId}/spaces`);
  return { status: "saved" };
}

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}
