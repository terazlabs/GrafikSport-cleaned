"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import formStyles from "@/components/forms/Form.module.css";
import { type RequestFormState, RequestMessages } from "@/components/requests/RequestForms";

/** A place step on a session: signing up, cancelling a drop-in, or withdrawing a request. */
type PlaceAction = (previous: RequestFormState, form: FormData) => Promise<RequestFormState>;

export function PlaceButtonForm({
  action,
  initial,
  label,
  secondary = false,
}: Readonly<{
  action: PlaceAction;
  initial: RequestFormState;
  label: string;
  secondary?: boolean;
}>) {
  const t = useTranslations("JoinRequests");
  const [state, formAction, pending] = useActionState(action, initial);
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <RequestMessages state={state} forClass />
      <button
        type="submit"
        className={secondary ? formStyles["secondaryButton"] : formStyles["button"]}
        disabled={pending}
      >
        {pending ? t("submitting") : label}
      </button>
    </form>
  );
}
