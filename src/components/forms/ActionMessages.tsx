"use client";

import { useTranslations } from "next-intl";

import type { ActionState } from "./action-state";
import { FormMessage } from "./TextField";

/** What a form's last answer says: the problems it found, or the outcome. */
export function ActionMessages({ state }: Readonly<{ state: ActionState }>) {
  const t = useTranslations("Booking");
  if (state.problems.length > 0) {
    return (
      <FormMessage kind="error">
        {state.problems.map((problem) => t(`problems.${problem}`, { max: 300 })).join(" ")}
      </FormMessage>
    );
  }
  if (state.outcome !== null) {
    return <FormMessage kind="notice">{t(`outcomes.${state.outcome}`)}</FormMessage>;
  }
  return null;
}
