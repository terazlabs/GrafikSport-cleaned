"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import type { TeamFormState } from "@/app/facilities/[facilityId]/team/actions";

import { RoleCheckboxes } from "./RoleCheckboxes";

const initial: TeamFormState = { kind: "idle", text: "", sent: 0 };

/** Adds someone to the team by e-mail; the server action decides between adding and inviting. */
export function AddTeamMemberForm({
  action,
}: Readonly<{
  action: (previous: TeamFormState, form: FormData) => Promise<TeamFormState>;
}>) {
  const t = useTranslations("Team");
  const tAccount = useTranslations("Account");
  const [state, formAction, pending] = useActionState(action, initial);

  // A new key after each submission starts the form afresh: empty after a
  // success, with what was entered after an error.
  return (
    <form key={state.sent} action={formAction} className={styles["form"]}>
      {(state.kind === "notice" || state.kind === "error") && (
        <FormMessage kind={state.kind}>{state.text}</FormMessage>
      )}
      <TextField
        name="email"
        type="email"
        label={t("add.email")}
        autoComplete="off"
        hint={t("add.hint")}
        maxLength={254}
        defaultValue={state.entered?.email}
      />
      <RoleCheckboxes legend={t("add.roles")} checked={state.entered?.roles} />
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? tAccount("submitting") : t("add.submit")}
      </button>
    </form>
  );
}
