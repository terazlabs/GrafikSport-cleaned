"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef } from "react";

import styles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";
import { DangerPanel } from "@/components/ui/Ui";
import type { TeamFormState } from "@/app/facilities/[facilityId]/team/actions";
import type { TeamRole } from "@/lib/team/team-roles";

import { RoleCheckboxes } from "./RoleCheckboxes";
import teamStyles from "./Team.module.css";

const initial: TeamFormState = { kind: "idle", text: "", sent: 0 };

type TeamAction = (previous: TeamFormState, form: FormData) => Promise<TeamFormState>;

export function TeamRolesForm({
  action,
  roles,
}: Readonly<{ action: TeamAction; roles: readonly TeamRole[] }>) {
  const t = useTranslations("Team");
  const tAccount = useTranslations("Account");
  const [saved, save, saving] = useActionState(action, initial);
  const [removed, remove, removing] = useActionState(action, initial);
  const dialogRef = useRef<HTMLDialogElement>(null);

  // The question belongs to whichever form was sent last.
  const asked = removed.kind === "confirm" ? removed : saved.kind === "confirm" ? saved : null;
  const answer = removed.kind === "confirm" ? remove : save;
  const busy = saving || removing;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (asked !== null && !dialog.open) dialog.showModal();
    if (asked === null && dialog.open) dialog.close();
  }, [asked]);

  return (
    <>
      <form action={save} className={styles["form"]}>
        {(saved.kind === "notice" || saved.kind === "error") && (
          <FormMessage kind={saved.kind}>{saved.text}</FormMessage>
        )}
        <RoleCheckboxes legend={t("add.roles")} checked={roles} />
        <button type="submit" className={styles["button"]} disabled={saving}>
          {saving ? tAccount("submitting") : t("edit.save")}
        </button>
      </form>
      {(removed.kind === "notice" || removed.kind === "error") && (
        <FormMessage kind={removed.kind}>{removed.text}</FormMessage>
      )}
      <DangerPanel summary={t("edit.remove")}>
        <form action={remove} className={styles["form"]}>
          <p className={styles["hint"]}>{t("edit.removeHint")}</p>
          <button type="submit" className={styles["dangerButton"]} disabled={removing}>
            {removing ? tAccount("submitting") : t("edit.remove")}
          </button>
        </form>
      </DangerPanel>
      <dialog
        ref={dialogRef}
        className={teamStyles["dialog"]}
        aria-labelledby="future-classes-title"
      >
        <form action={answer}>
          <h2 id="future-classes-title">{t("edit.futureClasses.title")}</h2>
          <p>{t("edit.futureClasses.body", { count: asked?.confirm?.classes ?? 0 })}</p>
          {(asked?.confirm?.roles ?? []).map((role) => (
            <input key={role} type="hidden" name="roles" value={role} />
          ))}
          <div className={teamStyles["dialogActions"]}>
            <button
              type="submit"
              name="futureClasses"
              value="remove"
              className={styles["button"]}
              disabled={busy}
            >
              {t("edit.futureClasses.remove")}
            </button>
            <button
              type="submit"
              name="futureClasses"
              value="keep"
              className={styles["secondaryButton"]}
              disabled={busy}
            >
              {t("edit.futureClasses.keep")}
            </button>
            <button
              type="button"
              className={styles["secondaryButton"]}
              onClick={() => dialogRef.current?.close()}
              disabled={busy}
            >
              {t("edit.futureClasses.cancel")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
