"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { RequestFormState } from "@/components/requests/RequestForms";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { leaveGroupAs, withdrawRequestAs } from "@/lib/requests/request-commands";
import type { RequestResult } from "@/lib/requests/requests";

import { orNotFound } from "../or-not-found";

function requestsPath(facilityId: string): string {
  return `/facilities/${facilityId}/requests`;
}

function stateAfter(result: RequestResult, previous: RequestFormState): RequestFormState {
  return {
    problems: result.ok ? [] : result.problems,
    outcome: result.ok ? result.outcome : null,
    attempt: previous.attempt + 1,
  };
}

export async function withdrawRequestAction(
  facilityId: string,
  requestId: string,
  previous: RequestFormState,
): Promise<RequestFormState> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  const result = await orNotFound(
    withdrawRequestAs(database(), signedIn, facilityId, requestId, new Date()),
  );
  revalidatePath(requestsPath(facilityId));
  return stateAfter(result, previous);
}

/**
 * Leaves the group named by the pressed button. One form holds every group on
 * the screen, so its answer stays shown when the group leaves the list (its
 * next class is later today).
 */
export async function leaveGroupAction(
  facilityId: string,
  previous: RequestFormState,
  form: FormData,
): Promise<RequestFormState> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  const groupId = form.get("groupId");
  const group = typeof groupId === "string" ? groupId : "";
  const result = await orNotFound(
    leaveGroupAs(database(), signedIn, facilityId, group, new Date()),
  );
  revalidatePath(requestsPath(facilityId));
  revalidatePath(`/facilities/${facilityId}/groups/${group}`);
  return stateAfter(result, previous);
}
