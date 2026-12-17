"use server";

import { revalidatePath } from "next/cache";

import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import type {
  AbsenceSettingIssue,
  FacilityNameProblem,
} from "@/lib/facility-settings/facility-rules";
import { renameFacility, saveAbsenceSettings } from "@/lib/facility-settings/facility-settings";

import { orNotFound } from "../or-not-found";

export type FacilitySettingsFormState =
  | { readonly status: "idle" }
  | { readonly status: "saved" }
  | { readonly status: "refused"; readonly problem: FacilityNameProblem };

export type AbsenceSettingsFormState =
  | { readonly status: "idle" }
  | { readonly status: "saved" }
  | { readonly status: "refused"; readonly issues: readonly AbsenceSettingIssue[] };

export async function renameFacilityAction(
  facilityId: string,
  _previous: FacilitySettingsFormState,
  form: FormData,
): Promise<FacilitySettingsFormState> {
  const signedIn = await currentSignIn();
  const name = form.get("name");
  const result = await orNotFound(
    renameFacility(database(), signedIn, facilityId, typeof name === "string" ? name : ""),
  );
  if (!result.ok) return { status: "refused", problem: result.problem };
  revalidatePath(`/facilities/${facilityId}`, "layout");
  return { status: "saved" };
}

export async function saveAbsenceSettingsAction(
  facilityId: string,
  _previous: AbsenceSettingsFormState,
  form: FormData,
): Promise<AbsenceSettingsFormState> {
  const signedIn = await currentSignIn();
  const result = await orNotFound(
    saveAbsenceSettings(database(), signedIn, facilityId, {
      noticeHours: form.get("noticeHours"),
      makeUpValidityDays: form.get("makeUpValidityDays"),
    }),
  );
  if (!result.ok) return { status: "refused", issues: result.issues };
  revalidatePath(`/facilities/${facilityId}`, "layout");
  return { status: "saved" };
}
