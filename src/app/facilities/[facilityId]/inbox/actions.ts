"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { RequestFormState } from "@/components/requests/RequestForms";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { decideRequestAs } from "@/lib/requests/request-commands";
import type { RequestDecision } from "@/lib/requests/requests";

import { orNotFound } from "../or-not-found";

// Accepting or declining a waiting request from the inbox (Zgłoszenia). It is
// the group page's decision, through the same decideRequestAs, so the same
// rules hold: who may decide, the decline reason and the full-group check.

/**
 * Decides one waiting request. An answer that goes through returns to the
 * inbox with a notice; a refusal stays on the form, with its problems.
 */
export async function decideInboxRequestAction(
  facilityId: string,
  groupId: string,
  requestId: string,
  previous: RequestFormState,
  form: FormData,
): Promise<RequestFormState> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");

  const choice = form.get("decision");
  const reason = form.get("reason");
  let decision: RequestDecision;
  if (choice === "accept") {
    decision = { kind: "accept", beyondCapacity: form.get("beyondCapacity") === "on" };
  } else if (choice === "decline") {
    decision = { kind: "decline", reason: typeof reason === "string" ? reason : "" };
  } else {
    return { problems: [], outcome: null, attempt: previous.attempt + 1 };
  }

  const result = await orNotFound(
    decideRequestAs(database(), signedIn, facilityId, groupId, requestId, decision, new Date()),
  );
  const inboxPath = `/facilities/${facilityId}/inbox`;
  revalidatePath(inboxPath);
  revalidatePath(`/facilities/${facilityId}/groups/${groupId}`);
  revalidatePath(`/facilities/${facilityId}/requests`);
  revalidatePath(`/facilities/${facilityId}/schedule`);
  if (result.ok) redirect(`${inboxPath}?answer=${result.outcome}`);
  return { problems: result.problems, outcome: null, attempt: previous.attempt + 1 };
}
