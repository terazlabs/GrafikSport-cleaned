"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getLocale } from "next-intl/server";

import type { RequestFormState } from "@/components/requests/RequestForms";
import { authSettingsFromEnvironment } from "@/lib/auth/auth-settings";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { emailSenderFromEnvironment } from "@/lib/email/email-sender-from-environment";
import { addMemberAs, decideRequestAs, removeMemberAs } from "@/lib/requests/request-commands";
import type { RequestDecision } from "@/lib/requests/requests";
import { sendMemberInvitationEmail } from "@/lib/team/team";

import { orNotFound } from "../../or-not-found";

function groupPath(facilityId: string, groupId: string): string {
  return `/facilities/${facilityId}/groups/${groupId}`;
}

export async function decideRequestAction(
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
  revalidatePath(groupPath(facilityId, groupId));
  revalidatePath(`/facilities/${facilityId}/requests`);
  // A request that was answered leaves the list, and with it this form, so the
  // answer is shown on the group page after a redirect. Refusals stay here.
  if (result.ok) redirect(`${groupPath(facilityId, groupId)}?answer=${result.outcome}`);
  return { problems: result.problems, outcome: null, attempt: previous.attempt + 1 };
}

export async function addMemberAction(
  facilityId: string,
  groupId: string,
  previous: RequestFormState,
  form: FormData,
): Promise<RequestFormState> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");

  const result = await orNotFound(
    addMemberAs(
      database(),
      signedIn,
      facilityId,
      groupId,
      form.get("email"),
      form.get("beyondCapacity") === "on",
      new Date(),
    ),
  );
  revalidatePath(groupPath(facilityId, groupId));
  if (!result.ok)
    return { problems: result.problems, outcome: null, attempt: previous.attempt + 1 };
  if (result.invitation !== undefined) {
    const sent = await sendMemberInvitationEmail(
      {
        emailSender: emailSenderFromEnvironment(),
        appUrl: authSettingsFromEnvironment().baseURL,
      },
      result.invitation,
      await getLocale(),
    );
    if (!sent) {
      return { problems: ["emailNotSent"], outcome: null, attempt: previous.attempt + 1 };
    }
  }
  return { problems: [], outcome: result.outcome, attempt: previous.attempt + 1 };
}

export async function removeMemberAction(
  facilityId: string,
  groupId: string,
  previous: RequestFormState,
  form: FormData,
): Promise<RequestFormState> {
  const signedIn = await currentSignIn();
  if (signedIn === null) redirect("/sign-in");
  const membershipId = form.get("membershipId");
  const result = await orNotFound(
    removeMemberAs(
      database(),
      signedIn,
      facilityId,
      groupId,
      typeof membershipId === "string" ? membershipId : "",
      new Date(),
    ),
  );
  revalidatePath(groupPath(facilityId, groupId));
  return result.ok
    ? { problems: [], outcome: result.outcome, attempt: previous.attempt + 1 }
    : { problems: result.problems, outcome: null, attempt: previous.attempt + 1 };
}
