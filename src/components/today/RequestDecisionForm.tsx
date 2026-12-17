"use client";

import { useTranslations } from "next-intl";
import { type SyntheticEvent, useId, useRef, useState } from "react";

import { type ActionState, idleActionState } from "@/components/forms/action-state";
import { ActionMessages } from "@/components/forms/ActionMessages";
import { ask, type ActionFormAction } from "@/components/forms/ActionButton";
import { useReportAnswer } from "@/components/forms/ActionScope";
import formStyles from "@/components/forms/Form.module.css";
import { declineReasonCodes, declineReasonKeys } from "@/lib/requests/decline-reasons";

import styles from "./Today.module.css";

/**
 * A coach's answer to a request to join: accept, or decline with one of the
 * ready-made reasons, or "Other" and the typed text (CORE-VIEWS.md → Decline
 * reasons). When the class is full, accepting takes it over its capacity: the
 * form says so and asks for the explicit tick (PRINCIPLES.md constraint 1).
 */
export function RequestDecisionForm({
  action,
  full,
  forClass,
}: Readonly<{ action: ActionFormAction; full: boolean; forClass: boolean }>) {
  const t = useTranslations("Today");
  const tDecline = useTranslations("DeclineReasons");
  const report = useReportAnswer();
  const [pending, setPending] = useState(false);
  const [local, setLocal] = useState<ActionState>(idleActionState);
  const attempts = useRef(0);
  const decided = useRef<"accept" | "decline" | null>(null);
  const beyondId = useId();
  const otherId = useId();
  const legendId = useId();

  // The decision is the button pressed (accept or decline). The answer goes to the
  // screen, because the request's row is removed by the decision itself.
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const choice = decided.current;
    decided.current = null;
    if (choice === null || pending) return;
    const form = new FormData(event.currentTarget);
    form.set("decision", choice);
    setPending(true);
    const previous = attempts.current;
    attempts.current += 1;
    const answer = await ask(action, form, previous);
    setPending(false);
    if (report !== null) report(answer);
    else setLocal(answer);
  }

  return (
    <form onSubmit={(event) => void submit(event)} className={styles["decision"]}>
      {report === null && <ActionMessages state={local} />}
      {full && forClass && (
        <p role="note" className={styles["overFull"]}>
          {t("fullWarning")}
        </p>
      )}
      {full && (
        <div className={formStyles["check"]}>
          <input id={beyondId} type="checkbox" name="beyondCapacity" value="on" />
          <label htmlFor={beyondId}>{t("beyondLabel")}</label>
        </div>
      )}
      <fieldset className={styles["reasons"]} aria-labelledby={legendId}>
        <legend id={legendId} className={styles["reasonsLegend"]}>
          {t("reasonLegend")}
        </legend>
        {declineReasonCodes.map((code) => (
          <div key={code} className={styles["reasonItem"]}>
            <label className={styles["reason"]}>
              <input type="radio" name="reasonCode" value={code} />
              <span>{code === "OTHER" ? t("otherChoice") : tDecline(declineReasonKeys[code])}</span>
            </label>
            {code === "OTHER" && (
              <div className={styles["otherField"]}>
                <label htmlFor={otherId} className={formStyles["label"]}>
                  {t("otherLabel")}
                </label>
                <textarea
                  id={otherId}
                  name="reason"
                  rows={2}
                  maxLength={300}
                  className={formStyles["input"]}
                  aria-describedby={`${otherId}-hint`}
                />
                <p id={`${otherId}-hint`} className={formStyles["hint"]}>
                  {t("otherHint")}
                </p>
              </div>
            )}
          </div>
        ))}
      </fieldset>
      <div className={formStyles["actions"]}>
        <button
          type="submit"
          name="decision"
          value="accept"
          onClick={() => {
            decided.current = "accept";
          }}
          className={formStyles["button"]}
          disabled={pending}
        >
          {t("acceptButton")}
        </button>
        <button
          type="submit"
          name="decision"
          value="decline"
          onClick={() => {
            decided.current = "decline";
          }}
          className={formStyles["secondaryButton"]}
          disabled={pending}
        >
          {t("declineButton")}
        </button>
      </div>
    </form>
  );
}
