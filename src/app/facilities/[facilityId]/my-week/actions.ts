"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { ActionState } from "@/components/forms/action-state";
import { giveAbsenceNoticeAs, withdrawAbsenceNoticeAs } from "@/lib/absences/absence-commands";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import type { SignedIn } from "@/lib/auth/signed-in";
import { database } from "@/lib/db/client";
import { bookMakeUpAs, cancelMakeUpAs } from "@/lib/make-ups/make-up-commands";
import { cancelDropInAs } from "@/lib/sessions/session-place-commands";

import { answerState } from "../booking-state";
import { orNotFound } from "../or-not-found";

async function signedInOrRedirect(): Promise<SignedIn> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  return signedIn;
}

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function weekPath(facilityId: string): string {
  return `/facilities/${facilityId}/my-week`;
}

/** Gives the person's own absence notice for a class: in time (it frees the place) or late. */
export async function missThisClassAction(
  facilityId: string,
  previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    giveAbsenceNoticeAs(
      database(),
      signedIn,
      facilityId,
      text(form, "sessionId"),
      signedIn.personId,
      new Date(),
    ),
  );
  revalidatePath(weekPath(facilityId));
  return answerState(result, previous.attempt + 1);
}

/** Withdraws the person's own notice while its place is still free: "Coming after all". */
export async function comingAfterAllAction(
  facilityId: string,
  previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    withdrawAbsenceNoticeAs(database(), signedIn, facilityId, text(form, "noticeId"), new Date()),
  );
  revalidatePath(weekPath(facilityId));
  return answerState(result, previous.attempt + 1);
}

/** Cancels the person's own drop-in place, before the class starts. */
export async function cancelDropInPlaceAction(
  facilityId: string,
  previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    cancelDropInAs(database(), signedIn, facilityId, text(form, "sessionId"), new Date()),
  );
  revalidatePath(weekPath(facilityId));
  return answerState(result, previous.attempt + 1);
}

/** Cancels the person's make-up place through its credit: returned or used, by the deadline. */
export async function cancelMakeUpPlaceAction(
  facilityId: string,
  previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    cancelMakeUpAs(database(), signedIn, facilityId, text(form, "creditId"), new Date()),
  );
  revalidatePath(weekPath(facilityId));
  return answerState(result, previous.attempt + 1);
}

/** Books one of the person's credits into a class with a free place, or sends a request when it is full. */
export async function bookWithCreditAction(
  facilityId: string,
  previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    bookMakeUpAs(
      database(),
      signedIn,
      facilityId,
      text(form, "creditId"),
      text(form, "sessionId"),
      new Date(),
    ),
  );
  revalidatePath(weekPath(facilityId));
  return answerState(result, previous.attempt + 1);
}
