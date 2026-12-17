"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";

import formStyles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";
import { maxCapacity, type SessionProblem } from "@/lib/sessions/session-rules";

import styles from "./Sessions.module.css";

/** What a session change form shows after it is sent: why it was refused. */
export interface SessionFormState {
  readonly problems: readonly SessionProblem[];
  /** What was sent, so a refused form keeps it. */
  readonly values: Readonly<Record<string, string | readonly string[]>>;
  readonly attempt: number;
}

/** A change form's server action: the bound action, with the form's own fields. */
export type SessionAction = (
  previous: SessionFormState,
  form: FormData,
) => Promise<SessionFormState>;

/** A choice in a list, its name already in the person's language. */
export interface Choice {
  readonly id: string;
  readonly name: string;
}

/** Why a session change was refused, one message per problem. */
export function SessionProblems({ problems }: Readonly<{ problems: readonly SessionProblem[] }>) {
  const t = useTranslations("Sessions.problems");
  if (problems.length === 0) return null;
  return (
    <FormMessage kind="error">
      {problems.map((problem) => t(problem, { capacityMax: maxCapacity })).join(" ")}
    </FormMessage>
  );
}

function text(state: SessionFormState, name: string): string {
  const value = state.values[name];
  return typeof value === "string" ? value : "";
}

/**
 * Where a change goes back to, when the form is in the schedule's side panel:
 * the schedule's own address, checked again by the action.
 */
function ReturnTo({ returnTo }: Readonly<{ returnTo: string | undefined }>) {
  return returnTo === undefined ? null : <input type="hidden" name="returnTo" value={returnTo} />;
}

export function MoveSessionForm({
  action,
  initial,
  spaces,
  returnTo,
}: Readonly<{
  action: SessionAction;
  initial: SessionFormState;
  spaces: readonly Choice[];
  returnTo?: string;
}>) {
  const t = useTranslations("Sessions");
  const [state, formAction, pending] = useActionState(action, initial);
  const id = useId();
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <ReturnTo returnTo={returnTo} />
      <SessionProblems problems={state.problems} />
      <p className={formStyles["hint"]}>{t("moveHint")}</p>
      <div className={formStyles["field"]}>
        <label htmlFor={`${id}-date`} className={formStyles["label"]}>
          {t("date")}
        </label>
        <input
          id={`${id}-date`}
          name="date"
          type="date"
          required
          defaultValue={text(state, "date")}
          className={formStyles["input"]}
        />
      </div>
      <div className={styles["clock"]}>
        <div className={formStyles["field"]}>
          <label htmlFor={`${id}-start`} className={formStyles["label"]}>
            {t("start")}
          </label>
          <input
            id={`${id}-start`}
            name="start"
            type="time"
            required
            defaultValue={text(state, "start")}
            className={formStyles["input"]}
          />
        </div>
        <div className={formStyles["field"]}>
          <label htmlFor={`${id}-end`} className={formStyles["label"]}>
            {t("end")}
          </label>
          <input
            id={`${id}-end`}
            name="end"
            type="time"
            required
            defaultValue={text(state, "end")}
            className={formStyles["input"]}
          />
        </div>
      </div>
      <div className={formStyles["field"]}>
        <label htmlFor={`${id}-space`} className={formStyles["label"]}>
          {t("space")}
        </label>
        <select
          id={`${id}-space`}
          name="spaceId"
          required
          defaultValue={text(state, "spaceId")}
          className={formStyles["input"]}
        >
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>
              {space.name}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className={formStyles["button"]} disabled={pending}>
        {pending ? t("submitting") : t("move")}
      </button>
    </form>
  );
}

export function SessionCoachesForm({
  action,
  initial,
  coaches,
  returnTo,
}: Readonly<{
  action: SessionAction;
  initial: SessionFormState;
  coaches: readonly Choice[];
  returnTo?: string;
}>) {
  const t = useTranslations("Sessions");
  const [state, formAction, pending] = useActionState(action, initial);
  const chosen = state.values["coachIds"];
  const chosenIds = Array.isArray(chosen) ? chosen : [];
  const permanent = text(state, "permanent") === "yes";
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <ReturnTo returnTo={returnTo} />
      <SessionProblems problems={state.problems} />
      <fieldset className={styles["group"]}>
        <legend>{t("coaches")}</legend>
        <span className={formStyles["hint"]}>{t("coachesHint")}</span>
        {coaches.map((coach) => (
          <label key={coach.id} className={styles["choice"]}>
            <input
              type="checkbox"
              name="coachIds"
              value={coach.id}
              defaultChecked={chosenIds.includes(coach.id)}
            />
            {coach.name}
          </label>
        ))}
      </fieldset>
      <fieldset className={styles["group"]}>
        <legend>{t("scopeLegend")}</legend>
        <label className={styles["choice"]}>
          <input type="radio" name="permanent" value="no" defaultChecked={!permanent} />
          {t("scopeOnce")}
        </label>
        <label className={styles["choice"]}>
          <input type="radio" name="permanent" value="yes" defaultChecked={permanent} />
          {t("scopePermanent")}
        </label>
      </fieldset>
      <button type="submit" className={formStyles["button"]} disabled={pending}>
        {pending ? t("submitting") : t("saveCoaches")}
      </button>
    </form>
  );
}

/** Changing one session's capacity: not below the people on its list. */
export function SessionCapacityForm({
  action,
  initial,
}: Readonly<{ action: SessionAction; initial: SessionFormState }>) {
  const t = useTranslations("Sessions");
  const [state, formAction, pending] = useActionState(action, initial);
  const id = useId();
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <SessionProblems problems={state.problems} />
      <div className={formStyles["field"]}>
        <label htmlFor={id} className={formStyles["label"]}>
          {t("capacity")}
        </label>
        <input
          id={id}
          name="capacity"
          type="number"
          inputMode="numeric"
          min={1}
          max={maxCapacity}
          required
          defaultValue={text(state, "capacity")}
          aria-describedby={`${id}-hint`}
          className={formStyles["input"]}
        />
        <span id={`${id}-hint`} className={formStyles["hint"]}>
          {t("capacityHint")}
        </span>
      </div>
      <button type="submit" className={formStyles["button"]} disabled={pending}>
        {pending ? t("submitting") : t("saveCapacity")}
      </button>
    </form>
  );
}

export function CancelSessionForm({
  action,
  initial,
}: Readonly<{ action: SessionAction; initial: SessionFormState }>) {
  const t = useTranslations("Sessions");
  const [state, formAction, pending] = useActionState(action, initial);
  const credits = text(state, "credits") === "yes";
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <SessionProblems problems={state.problems} />
      <p>{t("cancelIntro")}</p>
      <fieldset className={styles["group"]}>
        <legend>{t("cancelCreditLegend")}</legend>
        <span className={formStyles["hint"]}>{t("cancelCreditHint")}</span>
        <label className={styles["choice"]}>
          <input type="radio" name="credits" value="no" defaultChecked={!credits} />
          {t("cancelCreditNo")}
        </label>
        <label className={styles["choice"]}>
          <input type="radio" name="credits" value="yes" defaultChecked={credits} />
          {t("cancelCreditYes")}
        </label>
      </fieldset>
      <button type="submit" className={formStyles["dangerButton"]} disabled={pending}>
        {pending ? t("submitting") : t("cancelConfirm")}
      </button>
    </form>
  );
}
