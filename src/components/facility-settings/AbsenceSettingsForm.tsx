"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import type { AbsenceSettingsFormState } from "@/app/facilities/[facilityId]/settings/actions";
import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import {
  type AbsenceSettingField,
  absenceNoticeHoursRange,
  makeUpValidityDaysRange,
} from "@/lib/facility-settings/facility-rules";

type SaveAction = (
  previous: AbsenceSettingsFormState,
  form: FormData,
) => Promise<AbsenceSettingsFormState>;

const idle: AbsenceSettingsFormState = { status: "idle" };

const rangeOf = {
  noticeHours: absenceNoticeHoursRange,
  makeUpValidityDays: makeUpValidityDaysRange,
} as const satisfies Record<AbsenceSettingField, { readonly min: number; readonly max: number }>;

export function AbsenceSettingsForm({
  noticeHours,
  makeUpValidityDays,
  action,
}: Readonly<{ noticeHours: number; makeUpValidityDays: number; action: SaveAction }>) {
  const t = useTranslations("FacilitySettings.absence");
  const tSettings = useTranslations("FacilitySettings");
  const [state, formAction, pending] = useActionState(action, idle);

  return (
    <form action={formAction} className={styles["form"]}>
      {state.status === "refused" &&
        state.issues.map((issue) => (
          <FormMessage key={issue.field} kind="error">
            {t(`problems.${issue.field}.${issue.problem}`, rangeOf[issue.field])}
          </FormMessage>
        ))}
      {state.status === "saved" && <FormMessage kind="notice">{tSettings("saved")}</FormMessage>}
      <TextField
        name="noticeHours"
        label={t("noticeHours")}
        autoComplete="off"
        inputMode="numeric"
        hint={t("noticeHoursHint")}
        defaultValue={String(noticeHours)}
      />
      <TextField
        name="makeUpValidityDays"
        label={t("validityDays")}
        autoComplete="off"
        inputMode="numeric"
        hint={t("validityDaysHint")}
        defaultValue={String(makeUpValidityDays)}
      />
      <p className={styles["hint"]}>{t("changesApply")}</p>
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? tSettings("saving") : t("save")}
      </button>
    </form>
  );
}
