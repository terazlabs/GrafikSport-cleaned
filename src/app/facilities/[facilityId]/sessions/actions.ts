"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { SessionFormState } from "@/components/sessions/SessionForms";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import type { SignedIn } from "@/lib/auth/signed-in";
import { database } from "@/lib/db/client";
import {
  cancelSessionAs,
  moveSessionAs,
  type SessionChangeResult,
  setSessionCapacityAs,
  setSessionCoachesAs,
} from "@/lib/sessions/session-commands";
import {
  readCancelForm,
  readCapacityForm,
  readCoachesForm,
  readMoveForm,
} from "@/lib/sessions/session-form";

import { orNotFound } from "../or-not-found";

function sessionPath(facilityId: string, sessionId: string): string {
  return `/facilities/${facilityId}/sessions/${sessionId}`;
}

async function signedInOrRedirect(): Promise<SignedIn> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  return signedIn;
}

function formValues(form: FormData): SessionFormState["values"] {
  const values: Record<string, string | string[]> = {};
  for (const name of new Set(form.keys())) {
    if (name.startsWith("$")) continue; // React's own fields
    const all = form.getAll(name).filter((value): value is string => typeof value === "string");
    values[name] = name === "coachIds" ? all : (all[0] ?? "");
  }
  return values;
}

/**
 * Where a change goes back to when it came from the schedule's side panel
 * (`returnTo`): this facility's schedule with its own query, and nothing else.
 * Anything else, including another host or path, is ignored.
 */
function scheduleReturnPath(facilityId: string, value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const schedule = `/facilities/${facilityId}/schedule`;
  const onSchedule = value === schedule || value.startsWith(`${schedule}?`);
  return onSchedule && !value.includes("\\") && !value.includes("//") ? value : null;
}

/** After a change: back to the session page (or the schedule, from its panel), or the form again with why it was refused. */
function finish(
  facilityId: string,
  sessionId: string,
  previous: SessionFormState,
  form: FormData,
  result: SessionChangeResult,
): SessionFormState {
  if (!result.ok) {
    return { problems: result.problems, values: formValues(form), attempt: previous.attempt + 1 };
  }
  const schedule = `/facilities/${facilityId}/schedule`;
  revalidatePath(schedule);
  revalidatePath(sessionPath(facilityId, sessionId));
  redirect(
    scheduleReturnPath(facilityId, form.get("returnTo")) ?? sessionPath(facilityId, sessionId),
  );
}

export async function moveSessionAction(
  facilityId: string,
  sessionId: string,
  previous: SessionFormState,
  form: FormData,
): Promise<SessionFormState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    moveSessionAs(database(), signedIn, facilityId, sessionId, readMoveForm(form), new Date()),
  );
  return finish(facilityId, sessionId, previous, form, result);
}

export async function setSessionCoachesAction(
  facilityId: string,
  sessionId: string,
  previous: SessionFormState,
  form: FormData,
): Promise<SessionFormState> {
  const signedIn = await signedInOrRedirect();
  const { coachIds, permanent } = readCoachesForm(form);
  const result = await orNotFound(
    setSessionCoachesAs(
      database(),
      signedIn,
      facilityId,
      sessionId,
      coachIds,
      permanent,
      new Date(),
    ),
  );
  return finish(facilityId, sessionId, previous, form, result);
}

export async function setSessionCapacityAction(
  facilityId: string,
  sessionId: string,
  previous: SessionFormState,
  form: FormData,
): Promise<SessionFormState> {
  const signedIn = await signedInOrRedirect();
  const result = await orNotFound(
    setSessionCapacityAs(
      database(),
      signedIn,
      facilityId,
      sessionId,
      readCapacityForm(form),
      new Date(),
    ),
  );
  return finish(facilityId, sessionId, previous, form, result);
}

export async function cancelSessionAction(
  facilityId: string,
  sessionId: string,
  previous: SessionFormState,
  form: FormData,
): Promise<SessionFormState> {
  const signedIn = await signedInOrRedirect();
  const { creditMembers } = readCancelForm(form);
  const result = await orNotFound(
    cancelSessionAs(database(), signedIn, facilityId, sessionId, new Date(), creditMembers),
  );
  return finish(facilityId, sessionId, previous, form, result);
}
