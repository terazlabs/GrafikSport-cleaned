"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { RequestFormState } from "@/components/requests/RequestForms";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { askToJoinAs } from "@/lib/requests/request-commands";

import { orNotFound } from "../or-not-found";

export async function askToJoinAction(
  facilityId: string,
  groupId: string,
  previous: RequestFormState,
): Promise<RequestFormState> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");

  const result = await orNotFound(
    askToJoinAs(database(), signedIn, facilityId, groupId, new Date()),
  );
  revalidatePath(`/facilities/${facilityId}/join`);
  revalidatePath(`/facilities/${facilityId}/requests`);
  return {
    problems: result.ok ? [] : result.problems,
    outcome: result.ok ? result.outcome : null,
    attempt: previous.attempt + 1,
  };
}
