"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";

import formStyles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";
import type { GroupProblem } from "@/lib/groups/group-rules";

import type { Choice } from "./GroupForm";
import { GroupProblems } from "./GroupProblems";

/** What the level form shows after it is sent. */
export interface GroupLevelFormState {
  readonly problems: readonly GroupProblem[];
  readonly saved: boolean;
  /** The level chosen last, so the form starts from it after each submission. */
  readonly levelId: string;
  readonly attempt: number;
}

export function GroupLevelForm({
  action,
  initial,
  levels,
}: Readonly<{
  action: (previous: GroupLevelFormState, form: FormData) => Promise<GroupLevelFormState>;
  initial: GroupLevelFormState;
  levels: readonly Choice[];
}>) {
  const t = useTranslations("Groups");
  const [state, formAction, pending] = useActionState(action, initial);
  const id = useId();

  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <GroupProblems problems={state.problems} />
      {state.saved && <FormMessage kind="notice">{t("levelSaved")}</FormMessage>}
      <div className={formStyles["field"]}>
        <label htmlFor={id} className={formStyles["label"]}>
          {t("level")}
        </label>
        <select
          id={id}
          name="level"
          required
          defaultValue={state.levelId}
          className={formStyles["input"]}
        >
          {levels.map((level) => (
            <option key={level.id} value={level.id}>
              {level.name}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className={formStyles["secondaryButton"]} disabled={pending}>
        {pending ? t("submitting") : t("setLevel")}
      </button>
    </form>
  );
}
