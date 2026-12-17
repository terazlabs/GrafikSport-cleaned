"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import type { FacilitySettingsFormState } from "@/app/facilities/[facilityId]/settings/actions";
import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import { facilityNameMaxLength } from "@/lib/facility-settings/facility-rules";

type RenameAction = (
  previous: FacilitySettingsFormState,
  form: FormData,
) => Promise<FacilitySettingsFormState>;

const idle: FacilitySettingsFormState = { status: "idle" };

/** Changes the facility's name; says when it's saved or why it wasn't. */
export function FacilityNameForm({
  name,
  action,
}: Readonly<{ name: string; action: RenameAction }>) {
  const t = useTranslations("FacilitySettings");
  const [state, formAction, pending] = useActionState(action, idle);

  return (
    <form action={formAction} className={styles["form"]}>
      {state.status === "refused" && (
        <FormMessage kind="error">
          {t(`problems.${state.problem}`, { max: facilityNameMaxLength })}
        </FormMessage>
      )}
      {state.status === "saved" && <FormMessage kind="notice">{t("saved")}</FormMessage>}
      <TextField
        name="name"
        label={t("name")}
        autoComplete="organization"
        defaultValue={name}
        maxLength={facilityNameMaxLength}
      />
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? t("saving") : t("save")}
      </button>
    </form>
  );
}
