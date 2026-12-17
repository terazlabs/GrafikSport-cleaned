"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { ActionState } from "@/components/forms/action-state";
import { giveAbsenceNoticeAs } from "@/lib/absences/absence-commands";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import type { SignedIn } from "@/lib/auth/signed-in";
import { database } from "@/lib/db/client";
import { bookMakeUpAs, grantLateCreditAs } from "@/lib/make-ups/make-up-commands";
import type { RequestDecision } from "@/lib/requests/requests";
import { decideRequestAs } from "@/lib/requests/request-commands";
import { decideSessionRequestAs } from "@/lib/sessions/session-place-commands";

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

function sessionPath(facilityId: string, sessionId: string): string {
  return `/facilities/${facilityId}/today/${sessionId}`;
}

/**
 * Accepts or declines a request to join, for the class (`scope` "session") or
 * for its group. A decline carries one of the ready-made reasons, or "Other"
 * and the typed text. Accepting a full class needs the beyond-capacity tick.
 */
export async function decideTodayRequestAction(
  facilityId: string,
  sessionId: string,
  groupId: string,
  scope: "session" | "group",
  requestId: string,
  previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const decision: RequestDecision =
    text(form, "decision") === "decline"
      ? { kind: "decline", reason: text(form, "reason"), code: text(form, "reasonCode") }
      : { kind: "accept", beyondCapacity: form.get("beyondCapacity") === "on" };
  const now = new Date();
  const result = await orNotFound(
    scope === "session"
      ? decideSessionRequestAs(
          database(),
          signedIn,
          facilityId,
          sessionId,
          requestId,
          decision,
          now,
        )
      : decideRequestAs(database(), signedIn, facilityId, groupId, requestId, decision, now),
  );
  revalidatePath(sessionPath(facilityId, sessionId));
  return answerState(result, previous.attempt + 1);
}

/** Gives an absence notice for a member's later class of the group (the coach or a coordinator). */
export async function giveLaterNoticeAction(
  facilityId: string,
  sessionId: string,
  personId: string,
  previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    giveAbsenceNoticeAs(
      database(),
      signedIn,
      facilityId,
      text(form, "laterSessionId"),
      personId,
      new Date(),
    ),
  );
  revalidatePath(`${sessionPath(facilityId, sessionId)}/people/${personId}`);
  return answerState(result, previous.attempt + 1);
}

/** Grants a make-up credit for a late notice (the group's coach or a coordinator). */
export async function grantLateCreditAction(
  facilityId: string,
  sessionId: string,
  noticeId: string,
  previous: ActionState,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    grantLateCreditAs(database(), signedIn, facilityId, noticeId, new Date()),
  );
  revalidatePath(sessionPath(facilityId, sessionId));
  return answerState(result, previous.attempt + 1);
}

/** Books one of the member's unused credits into this class: a place, or a request when it is full. */
export async function bookCreditForMemberAction(
  facilityId: string,
  sessionId: string,
  personId: string,
  previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    bookMakeUpAs(database(), signedIn, facilityId, text(form, "creditId"), sessionId, new Date()),
  );
  revalidatePath(`${sessionPath(facilityId, sessionId)}/people/${personId}`);
  return answerState(result, previous.attempt + 1);
}
