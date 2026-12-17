"use server";

import { getLocale, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { authSettingsFromEnvironment } from "@/lib/auth/auth-settings";
import { FacilityAccessDeniedError } from "@/lib/auth/facility-access";
import { database } from "@/lib/db/client";
import { emailSenderFromEnvironment } from "@/lib/email/email-sender-from-environment";
import {
  addTeamMember,
  type FutureClassesChoice,
  setTeamRoles,
  TeamChangeRefusedError,
  TeamNeedsAnswerError,
  TeamNotFoundError,
  withdrawInvitation,
} from "@/lib/team/team";
import {
  invitationValidDays,
  normalizeEmail,
  type TeamRefusal,
  type TeamRole,
  teamRolesFrom,
} from "@/lib/team/team-roles";

import { teamManagerAccess } from "./team-access";

/** What a team form shows after it's sent: nothing yet, a notice, or an error. */
export interface TeamFormState {
  /** "confirm": the coordinator must say what happens to the person's future classes. */
  readonly kind: "idle" | "notice" | "error" | "confirm";
  readonly text: string;
  /** Counts submissions, so a form can start fresh after each one. */
  readonly sent: number;
  /** After an error, what was sent, so the form can show it again. */
  readonly entered?: { readonly email: string; readonly roles: readonly TeamRole[] };
  /** After "confirm": how many future classes, and the roles to save with the answer. */
  readonly confirm?: { readonly classes: number; readonly roles: readonly TeamRole[] };
}

const refusalMessages = {
  "invalid-email": "errors.invalidEmail",
  "no-roles": "errors.noRoles",
  "coordinator-needs-staff-or-coach": "errors.coordinatorNeedsStaffOrCoach",
  "last-coordinator": "errors.lastCoordinator",
  "coaches-groups": "errors.coachesGroups",
  "classes-need-coach": "errors.classesNeedCoach",
} as const satisfies Record<TeamRefusal, string>;

function teamPath(facilityId: string): string {
  return `/facilities/${facilityId}/team`;
}

export async function addTeamMemberAction(
  facilityId: string,
  previous: TeamFormState,
  form: FormData,
): Promise<TeamFormState> {
  const access = await teamManagerAccess(facilityId);
  const t = await getTranslations("Team");
  const sent = previous.sent + 1;
  const typed = form.get("email");
  const entered = {
    email: typeof typed === "string" ? typed : "",
    roles: teamRolesFrom(form.getAll("roles")),
  };

  try {
    const result = await addTeamMember(
      {
        db: database(),
        emailSender: emailSenderFromEnvironment(),
        appUrl: authSettingsFromEnvironment().baseURL,
      },
      access,
      { email: typed, roles: entered.roles, locale: await getLocale() },
    );
    revalidatePath(teamPath(facilityId));
    if (!result.emailSent) return { kind: "error", text: t("errors.emailNotSent"), sent };
    const email = normalizeEmail(typed) ?? "";
    return {
      kind: "notice",
      text:
        result.outcome === "added"
          ? t("add.added", { email })
          : t("add.invited", { email, days: invitationValidDays }),
      sent,
    };
  } catch (error) {
    return { kind: "error", text: t(refusalMessage(error)), sent, entered };
  }
}

/** Saves a team member's roles; with none left, they're off the team. */
export async function setTeamRolesAction(
  facilityId: string,
  personId: string,
  previous: TeamFormState,
  form: FormData,
): Promise<TeamFormState> {
  const access = await teamManagerAccess(facilityId);
  const t = await getTranslations("Team");
  const roles = form.getAll("roles");
  const futureClasses = futureClassesChoice(form.get("futureClasses"));

  try {
    await setTeamRoles(database(), access, personId, roles, { futureClasses });
  } catch (error) {
    if (error instanceof TeamNotFoundError) notFound();
    if (error instanceof TeamNeedsAnswerError) {
      return {
        kind: "confirm",
        text: "",
        sent: previous.sent + 1,
        confirm: { classes: error.classes, roles: teamRolesFrom(roles) },
      };
    }
    return { kind: "error", text: t(refusalMessage(error)), sent: previous.sent + 1 };
  }
  revalidatePath(teamPath(facilityId));
  // A coordinator who gave up their own rights can't see the team any more.
  if (personId === access.personId && !roles.includes("COORDINATOR")) {
    redirect(`/facilities/${facilityId}`);
  }
  // Off the team: back to the list.
  if (roles.length === 0) redirect(teamPath(facilityId));
  return { kind: "notice", text: t("edit.saved"), sent: previous.sent + 1 };
}

/** Withdraws an invitation. One that's already gone needs nothing more. */
export async function withdrawInvitationAction(
  facilityId: string,
  invitationId: string,
): Promise<void> {
  const access = await teamManagerAccess(facilityId);
  try {
    await withdrawInvitation(database(), access, invitationId);
  } catch (error) {
    if (!(error instanceof TeamNotFoundError)) throw error;
  }
  revalidatePath(teamPath(facilityId));
}

/** The coordinator's answer about future classes; no answer yet means ask. */
function futureClassesChoice(value: FormDataEntryValue | null): FutureClassesChoice {
  if (value === "remove" || value === "keep") return value;
  return "ask";
}

function refusalMessage(error: unknown) {
  if (error instanceof TeamChangeRefusedError) return refusalMessages[error.reason];
  // Coordinator rights taken away since the page was opened.
  if (error instanceof FacilityAccessDeniedError) notFound();
  console.error(`A team change failed: ${error instanceof Error ? error.name : "unknown error"}.`);
  return "errors.generic" as const;
}
