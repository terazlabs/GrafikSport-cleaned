"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useActionState, useEffect, useId, useRef } from "react";
import { useFormStatus } from "react-dom";

import formStyles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";
import {
  declineReasonMaxLength,
  type RequestOutcome,
  type RequestProblem,
} from "@/lib/requests/request-rules";

export interface RequestFormState {
  readonly problems: readonly RequestProblem[];
  readonly outcome: RequestOutcome | null;
  /** Counts submissions, so the form starts afresh after each one. */
  readonly attempt: number;
}

type RequestAction = (previous: RequestFormState, form: FormData) => Promise<RequestFormState>;

/** The notice for each outcome, as message keys under `JoinRequests`. */
const outcomeNotices = {
  asked: "askedNotice",
  alreadyWaiting: "alreadyWaitingNotice",
  alreadyMember: "alreadyMemberNotice",
  accepted: "accepted",
  declined: "declined",
  added: "added",
  invited: "invitedNotice",
  withdrawn: "withdrawn",
  removed: "removed",
  left: "left",
  booked: "bookedNotice",
  alreadyBooked: "alreadyBookedNotice",
  cancelled: "cancelledNotice",
} as const satisfies Record<RequestOutcome, string>;

export function RequestMessages({
  state,
  forClass = false,
}: Readonly<{ state: RequestFormState; forClass?: boolean }>) {
  const t = useTranslations("JoinRequests");
  return (
    <>
      {state.problems.length > 0 && (
        <FormMessage kind="error">
          {state.problems
            .map((problem) =>
              forClass && problem === "full"
                ? t("problems.classFull")
                : t(`problems.${problem}`, { max: declineReasonMaxLength }),
            )
            .join(" ")}
        </FormMessage>
      )}
      {state.outcome !== null && (
        <FormMessage kind="notice">{t(outcomeNotices[state.outcome])}</FormMessage>
      )}
    </>
  );
}

/**
 * Asks to join a group. It stays mounted after asking, so the notice survives
 * the page refreshing; the button goes once a request waits, when `canAsk` is
 * false. Asking again while a request waits would change nothing anyway.
 */
export function AskToJoinForm({
  action,
  initial,
  canAsk,
}: Readonly<{ action: RequestAction; initial: RequestFormState; canAsk: boolean }>) {
  const t = useTranslations("JoinRequests");
  const [state, formAction, pending] = useActionState(action, initial);
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <RequestMessages state={state} />
      {canAsk && (
        <button type="submit" className={formStyles["button"]} disabled={pending}>
          {pending ? t("submitting") : t("ask")}
        </button>
      )}
    </form>
  );
}

export function WithdrawRequestForm({
  action,
  initial,
  canWithdraw,
}: Readonly<{ action: RequestAction; initial: RequestFormState; canWithdraw: boolean }>) {
  const t = useTranslations("JoinRequests");
  const [state, formAction, pending] = useActionState(action, initial);
  if (!canWithdraw && state.attempt === initial.attempt) return null;
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <RequestMessages state={state} />
      {canWithdraw && (
        <button type="submit" className={formStyles["secondaryButton"]} disabled={pending}>
          {pending ? t("submitting") : t("withdraw")}
        </button>
      )}
    </form>
  );
}

export function MembershipChangesForm({
  action,
  initial,
  children,
}: Readonly<{ action: RequestAction; initial: RequestFormState; children: ReactNode }>) {
  const [state, formAction] = useActionState(action, initial);
  const answerRef = useRef<HTMLDivElement>(null);
  const answered = state.attempt !== initial.attempt;

  // The button pressed may be far down the list: bring the answer into view,
  // centred, as ActionScope does, so the sticky header doesn't cover it.
  useEffect(() => {
    if (answered) answerRef.current?.scrollIntoView({ block: "center" });
  }, [answered, state.attempt]);

  return (
    <form key={state.attempt} action={formAction}>
      <div ref={answerRef} className={formStyles["listAnswer"]}>
        <RequestMessages state={state} />
      </div>
      {children}
    </form>
  );
}

/**
 * A row's button in `MembershipChangesForm`: it sends `name=value`, so the
 * server knows which row to change, and checks it again. While a change is
 * sent every button waits, and the pressed one says so.
 */
export function ChangeButton({
  name,
  value,
  label,
}: Readonly<{ name: string; value: string; label: string }>) {
  const t = useTranslations("JoinRequests");
  const { pending, data } = useFormStatus();
  const pressed = pending && data.get(name) === value;
  return (
    <button
      type="submit"
      name={name}
      value={value}
      className={formStyles["dangerButton"]}
      disabled={pending}
    >
      {pressed ? t("submitting") : label}
    </button>
  );
}

/**
 * A coach's or coordinator's answer to a waiting request: accept (with the
 * explicit beyond-capacity tick for a full group) or decline with a reason.
 * One form, with the choice on the buttons.
 */
export function DecideRequestForm({
  action,
  initial,
  forClass = false,
}: Readonly<{ action: RequestAction; initial: RequestFormState; forClass?: boolean }>) {
  const t = useTranslations("JoinRequests");
  const [state, formAction, pending] = useActionState(action, initial);
  const reasonId = useId();
  const reasonHintId = useId();
  const beyondId = useId();
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <RequestMessages state={state} forClass={forClass} />
      <div className={formStyles["field"]}>
        <label htmlFor={reasonId} className={formStyles["label"]}>
          {t("reasonLabel")}
        </label>
        <textarea
          id={reasonId}
          name="reason"
          rows={2}
          maxLength={declineReasonMaxLength}
          aria-describedby={reasonHintId}
          className={formStyles["input"]}
        />
        <p id={reasonHintId} className={formStyles["hint"]}>
          {t("reasonHint")}
        </p>
      </div>
      <div className={formStyles["check"]}>
        <input id={beyondId} type="checkbox" name="beyondCapacity" value="on" />
        <label htmlFor={beyondId}>{t("beyondLabel")}</label>
      </div>
      <p className={formStyles["hint"]}>{t("beyondHint")}</p>
      <div className={formStyles["actions"]}>
        <button
          type="submit"
          name="decision"
          value="accept"
          className={formStyles["button"]}
          disabled={pending}
        >
          {t("accept")}
        </button>
        <button
          type="submit"
          name="decision"
          value="decline"
          className={formStyles["secondaryButton"]}
          disabled={pending}
        >
          {t("decline")}
        </button>
      </div>
    </form>
  );
}

/** Adds a person with an account to the group by e-mail, from the next class. */
export function AddMemberForm({
  action,
  initial,
}: Readonly<{ action: RequestAction; initial: RequestFormState }>) {
  const t = useTranslations("JoinRequests");
  const [state, formAction, pending] = useActionState(action, initial);
  const emailId = useId();
  const beyondId = useId();
  return (
    <form key={state.attempt} className={formStyles["form"]} action={formAction}>
      <RequestMessages state={state} />
      <div className={formStyles["field"]}>
        <label htmlFor={emailId} className={formStyles["label"]}>
          {t("addEmail")}
        </label>
        <input
          id={emailId}
          name="email"
          type="email"
          required
          autoComplete="off"
          inputMode="email"
          className={formStyles["input"]}
        />
      </div>
      <div className={formStyles["check"]}>
        <input id={beyondId} type="checkbox" name="beyondCapacity" value="on" />
        <label htmlFor={beyondId}>{t("beyondLabel")}</label>
      </div>
      <p className={formStyles["hint"]}>{t("beyondHint")}</p>
      <button type="submit" className={formStyles["button"]} disabled={pending}>
        {pending ? t("submitting") : t("addSubmit")}
      </button>
    </form>
  );
}
