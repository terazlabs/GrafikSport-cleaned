"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, type SyntheticEvent, useRef, useState } from "react";

import { type ActionState, idleActionState, refusedState } from "./action-state";
import { ActionMessages } from "./ActionMessages";
import { useReportAnswer } from "./ActionScope";
import formStyles from "./Form.module.css";

/** What a form sends the server: the bound action, with the form's own fields. */
export type ActionFormAction = (previous: ActionState, form: FormData) => Promise<ActionState>;

/**
 * Asks the server for one step (give a notice, book, cancel) and shows its answer
 * on the screen's answer shelf (ActionScope), or beside the button without one. The
 * hidden fields name what it acts on; the server checks them again, so the browser
 * is never trusted for who may do what. The step runs in the event handler rather
 * than as a form action, so the answer is kept by the screen even when this button
 * is removed by the re-render the step causes.
 */
export function ActionButton({
  action,
  label,
  hidden = {},
  secondary = false,
  danger = false,
  children,
}: Readonly<{
  action: ActionFormAction;
  label: string;
  hidden?: Readonly<Record<string, string>>;
  secondary?: boolean;
  danger?: boolean;
  /** Fields the form sends besides the hidden ones, such as a choice of credit. */
  children?: ReactNode;
}>) {
  const t = useTranslations("Booking");
  const report = useReportAnswer();
  const [pending, setPending] = useState(false);
  const [local, setLocal] = useState<ActionState>(idleActionState);
  const attempts = useRef(0);
  const className = danger
    ? formStyles["dangerButton"]
    : secondary
      ? formStyles["secondaryButton"]
      : formStyles["button"];

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    const previous = attempts.current;
    attempts.current += 1;
    const answer = await ask(action, new FormData(event.currentTarget), previous);
    setPending(false);
    if (report !== null) report(answer);
    else setLocal(answer);
  }

  return (
    <form onSubmit={(event) => void submit(event)} className={formStyles["form"]}>
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <button type="submit" className={className} disabled={pending}>
        {pending ? t("submitting") : label}
      </button>
      {report === null && <ActionMessages state={local} />}
    </form>
  );
}

/** The server's answer to one step; a step that fails on the way reads as unexpected. */
export async function ask(
  action: ActionFormAction,
  form: FormData,
  previousAttempt: number,
): Promise<ActionState> {
  try {
    return await action({ ...idleActionState, attempt: previousAttempt }, form);
  } catch {
    return refusedState(["unexpected"], previousAttempt + 1);
  }
}
