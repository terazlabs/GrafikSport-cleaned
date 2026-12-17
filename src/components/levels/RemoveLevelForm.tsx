"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";

import styles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";
import { emptyLevelForm, type LevelFormState } from "@/lib/levels/level-form";

interface RemoveLevelFormProps {
  readonly action: (previous: LevelFormState, form: FormData) => Promise<LevelFormState>;
  /** How many groups use the level. */
  readonly inUse: number;
  /** The facility's other levels, by id, with their names in the person's language. */
  readonly replacements: readonly { readonly id: string; readonly name: string }[];
}

export function RemoveLevelForm({ action, inUse, replacements }: RemoveLevelFormProps) {
  const t = useTranslations("Levels");
  const [state, formAction, pending] = useActionState(action, emptyLevelForm);
  const selectId = useId();

  return (
    <form className={styles["form"]} action={formAction}>
      {state.error !== null && <FormMessage kind="error">{t(`errors.${state.error}`)}</FormMessage>}
      {inUse === 0 ? (
        <p>{t("removeUnused")}</p>
      ) : (
        <>
          <p>{t("removeInUse", { count: inUse })}</p>
          <div className={styles["field"]}>
            <label htmlFor={selectId} className={styles["label"]}>
              {t("replacement")}
            </label>
            <select
              id={selectId}
              name="replacement"
              required
              defaultValue=""
              className={styles["input"]}
            >
              <option value="" disabled>
                {t("chooseReplacement")}
              </option>
              {replacements.map((level) => (
                <option key={level.id} value={level.id}>
                  {level.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      <button type="submit" className={styles["dangerButton"]} disabled={pending}>
        {pending ? t("submitting") : t("remove")}
      </button>
    </form>
  );
}
