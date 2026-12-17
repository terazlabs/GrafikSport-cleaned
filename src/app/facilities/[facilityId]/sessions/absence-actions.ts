"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { giveAbsenceNoticeAs, withdrawAbsenceNoticeAs } from "@/lib/absences/absence-commands";
import type { AbsenceProblem } from "@/lib/absences/absence-rules";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import type { SignedIn } from "@/lib/auth/signed-in";
import { database } from "@/lib/db/client";

import { orNotFound } from "../or-not-found";

export type AbsenceFormState =
  | { readonly status: "idle" }
  | { readonly status: "done"; readonly message: "recorded" | "alreadyNoticed" | "withdrawn" }
  | { readonly status: "refused"; readonly problem: AbsenceProblem };

async function signedInOrRedirect(): Promise<SignedIn> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  return signedIn;
}

function sessionPath(facilityId: string, sessionId: string): string {
  return `/facilities/${facilityId}/sessions/${sessionId}`;
}

/**
 * Gives a notice: for the person in the form when a coach or coordinator
 * chose one, otherwise for the signed-in person (a member's own notice).
 */
export async function giveAbsenceNoticeAction(
  facilityId: string,
  sessionId: string,
  _previous: AbsenceFormState,
  form: FormData,
): Promise<AbsenceFormState> {
  const signedIn = await signedInOrRedirect();
  const chosen = form.get("personId");
  const personId = typeof chosen === "string" && chosen !== "" ? chosen : signedIn.personId;
  const result = await orNotFound(
    giveAbsenceNoticeAs(database(), signedIn, facilityId, sessionId, personId, new Date()),
  );
  if (!result.ok) return { status: "refused", problem: result.problem };
  revalidatePath(sessionPath(facilityId, sessionId));
  return {
    status: "done",
    message: result.outcome === "alreadyNoticed" ? "alreadyNoticed" : "recorded",
  };
}

/** Withdraws a notice, if the signed-in person may and its freed place is still free. */
export async function withdrawAbsenceNoticeAction(
  facilityId: string,
  sessionId: string,
  _previous: AbsenceFormState,
  form: FormData,
): Promise<AbsenceFormState> {
  const signedIn = await signedInOrRedirect();
  const noticeId = form.get("noticeId");
  const result = await orNotFound(
    withdrawAbsenceNoticeAs(
      database(),
      signedIn,
      facilityId,
      typeof noticeId === "string" ? noticeId : "",
      new Date(),
    ),
  );
  if (!result.ok) return { status: "refused", problem: result.problem };
  revalidatePath(sessionPath(facilityId, sessionId));
  return { status: "done", message: "withdrawn" };
}
