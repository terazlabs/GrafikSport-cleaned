"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";

import type { AbsenceFormState } from "@/app/facilities/[facilityId]/sessions/absence-actions";
import formStyles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";

import styles from "./Absences.module.css";

/** What a form sends the server: the bound action, with the form's own fields. */
export type AbsenceAction = (
  previous: AbsenceFormState,
  form: FormData,
) => Promise<AbsenceFormState>;

const idle: AbsenceFormState = { status: "idle" };

/** A person a coach or coordinator may give a notice for. */
export interface AbsenceChoice {
  readonly id: string;
  readonly name: string;
}

/** Says what happened after a form was sent: recorded, or why it was refused. */
function AbsenceMessage({ state }: Readonly<{ state: AbsenceFormState }>) {
  const t = useTranslations("Absences");
  // "Not found" refusals never reach a form: the server answers them as a missing page.
  if (
    state.status === "refused" &&
    state.problem !== "notFound" &&
    state.problem !== "notAllowed"
  ) {
    return <FormMessage kind="error">{t(`problems.${state.problem}`)}</FormMessage>;
  }
  if (state.status === "done") {
    return <FormMessage kind="notice">{t(state.message)}</FormMessage>;
  }
  return null;
}

/**
 * Gives a notice. For a member, one button for their own; for a coach or
 * coordinator, a choice of the group's members who have none yet.
 */
export function GiveNoticeForm({
  action,
  choices,
}: Readonly<{ action: AbsenceAction; choices?: readonly AbsenceChoice[] }>) {
  const t = useTranslations("Absences");
  const selectId = useId();
  const [state, formAction, pending] = useActionState(action, idle);

  return (
    <form action={formAction} className={formStyles["form"]}>
      <AbsenceMessage state={state} />
      {choices !== undefined && (
        <div className={formStyles["field"]}>
          <label htmlFor={selectId} className={formStyles["label"]}>
            {t("giveFor")}
          </label>
          <select
            id={selectId}
            name="personId"
            required
            defaultValue=""
            className={styles["select"]}
          >
            <option value="" disabled>
              {t("chooseMember")}
            </option>
            {choices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <button type="submit" className={formStyles["button"]} disabled={pending}>
        {pending ? t("saving") : choices === undefined ? t("giveOwnButton") : t("giveButton")}
      </button>
    </form>
  );
}

/** Withdraws one notice, by its id. */
export function WithdrawNoticeForm({
  action,
  noticeId,
}: Readonly<{ action: AbsenceAction; noticeId: string }>) {
  const t = useTranslations("Absences");
  const [state, formAction, pending] = useActionState(action, idle);

  return (
    <form action={formAction} className={styles["withdrawForm"]}>
      <input type="hidden" name="noticeId" value={noticeId} />
      <button type="submit" className={styles["withdrawButton"]} disabled={pending}>
        {pending ? t("saving") : t("withdraw")}
      </button>
      <AbsenceMessage state={state} />
    </form>
  );
}
