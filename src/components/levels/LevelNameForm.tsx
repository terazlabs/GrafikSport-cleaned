"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import type { LevelFormState } from "@/lib/levels/level-form";

interface LevelNameFormProps {
  readonly action: (previous: LevelFormState, form: FormData) => Promise<LevelFormState>;
  /** The names to start from: empty for a new level, the current ones when renaming. */
  readonly initial: LevelFormState;
  readonly submitLabel: string;
  readonly maxLength: number;
}

export function LevelNameForm({ action, initial, submitLabel, maxLength }: LevelNameFormProps) {
  const t = useTranslations("Levels");
  const [state, formAction, pending] = useActionState(action, initial);

  return (
    <form className={styles["form"]} action={formAction}>
      {state.error !== null && (
        <FormMessage kind="error">{t(`errors.${state.error}`, { max: maxLength })}</FormMessage>
      )}
      <TextField
        name="name.pl"
        label={t("namePl")}
        autoComplete="off"
        defaultValue={state.names.pl}
        maxLength={maxLength}
      />
      <p className={styles["hint"]}>{t("translationHint")}</p>
      <TextField
        name="name.en"
        label={t("nameEn")}
        autoComplete="off"
        required={false}
        defaultValue={state.names.en}
        maxLength={maxLength}
      />
      <TextField
        name="name.uk"
        label={t("nameUk")}
        autoComplete="off"
        required={false}
        defaultValue={state.names.uk}
        maxLength={maxLength}
      />
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? t("submitting") : submitLabel}
      </button>
    </form>
  );
}
