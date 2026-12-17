"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { RequestFormState } from "@/components/requests/RequestForms";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import type { SignedIn } from "@/lib/auth/signed-in";
import { database } from "@/lib/db/client";
import { withdrawRequestAs } from "@/lib/requests/request-commands";
import type { RequestDecision } from "@/lib/requests/requests";
import {
  cancelDropInAs,
  decideSessionRequestAs,
  signUpForSessionAs,
} from "@/lib/sessions/session-place-commands";

import { orNotFound } from "../or-not-found";

async function signedInOrRedirect(): Promise<SignedIn> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  return signedIn;
}

function sessionPath(facilityId: string, sessionId: string): string {
  return `/facilities/${facilityId}/sessions/${sessionId}`;
}

/** The form has no fields: the person signing up is the one signed in. */
export async function signUpForSessionAction(
  facilityId: string,
  sessionId: string,
  previous: RequestFormState,
): Promise<RequestFormState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    signUpForSessionAs(database(), signedIn, facilityId, sessionId, new Date()),
  );
  revalidatePath(sessionPath(facilityId, sessionId));
  if (!result.ok)
    return { problems: result.problems, outcome: null, attempt: previous.attempt + 1 };
  return { problems: [], outcome: result.outcome, attempt: previous.attempt + 1 };
}

export async function cancelDropInAction(
  facilityId: string,
  sessionId: string,
  previous: RequestFormState,
): Promise<RequestFormState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    cancelDropInAs(database(), signedIn, facilityId, sessionId, new Date()),
  );
  revalidatePath(sessionPath(facilityId, sessionId));
  if (!result.ok)
    return { problems: result.problems, outcome: null, attempt: previous.attempt + 1 };
  return { problems: [], outcome: result.outcome, attempt: previous.attempt + 1 };
}

export async function withdrawSessionRequestAction(
  facilityId: string,
  sessionId: string,
  requestId: string,
  previous: RequestFormState,
): Promise<RequestFormState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    withdrawRequestAs(database(), signedIn, facilityId, requestId, new Date()),
  );
  revalidatePath(sessionPath(facilityId, sessionId));
  if (!result.ok)
    return { problems: result.problems, outcome: null, attempt: previous.attempt + 1 };
  return { problems: [], outcome: result.outcome, attempt: previous.attempt + 1 };
}

/**
 * Accepts or declines a waiting request for the session. An answer that goes
 * through leaves the list, so it is shown on the session page after a redirect.
 */
export async function decideSessionRequestAction(
  facilityId: string,
  sessionId: string,
  requestId: string,
  previous: RequestFormState,
  form: FormData,
): Promise<RequestFormState> {
  const signedIn = await signedInOrRedirect();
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
    decideSessionRequestAs(
      database(),
      signedIn,
      facilityId,
      sessionId,
      requestId,
      decision,
      new Date(),
    ),
  );
  revalidatePath(sessionPath(facilityId, sessionId));
  if (result.ok) redirect(`${sessionPath(facilityId, sessionId)}?answer=${result.outcome}`);
  return { problems: result.problems, outcome: null, attempt: previous.attempt + 1 };
}
