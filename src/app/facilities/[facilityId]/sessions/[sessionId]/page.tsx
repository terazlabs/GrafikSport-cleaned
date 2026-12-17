import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AbsenceNotices } from "@/components/absences/AbsenceNotices";
import formStyles from "@/components/forms/Form.module.css";
import { DecideRequestForm, type RequestFormState } from "@/components/requests/RequestForms";
import {
  CancelSessionForm,
  MoveSessionForm,
  SessionCapacityForm,
  SessionCoachesForm,
  type SessionFormState,
} from "@/components/sessions/SessionForms";
import { PlaceButtonForm } from "@/components/sessions/PlaceForms";
import styles from "@/components/sessions/Sessions.module.css";
import { Avatar, CapacityBar, DangerPanel } from "@/components/ui/Ui";
import { formats } from "@/i18n/formats";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { sessionAbsenceScreen } from "@/lib/absences/absence-commands";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { fromLocalDate } from "@/lib/groups/local-date";
import { formatClockTime } from "@/lib/groups/weekly-time";
import { sessionScreen } from "@/lib/sessions/session-commands";
import { sessionPlacesScreen } from "@/lib/sessions/session-place-commands";
import { localMinuteOf } from "@/lib/sessions/session-times";

import { orNotFound } from "../../or-not-found";
import { giveAbsenceNoticeAction, withdrawAbsenceNoticeAction } from "../absence-actions";
import {
  cancelSessionAction,
  moveSessionAction,
  setSessionCapacityAction,
  setSessionCoachesAction,
} from "../actions";
import {
  cancelDropInAction,
  decideSessionRequestAction,
  signUpForSessionAction,
  withdrawSessionRequestAction,
} from "../place-actions";

interface SessionPageProps {
  readonly params: Promise<{ facilityId: string; sessionId: string }>;
  /** `answer` is set after a coach's or coordinator's answer to a request (place-actions.ts). */
  readonly searchParams: Promise<{ answer?: string }>;
}

/** The answers the session page shows after a request is decided. */
const answers = ["accepted", "declined"] as const;

export default async function SessionPage({ params, searchParams }: SessionPageProps) {
  const [{ facilityId, sessionId }, query, signedIn] = await Promise.all([
    params,
    searchParams,
    currentSignIn(),
  ]);
  if (signedIn === null) redirect("/sign-in");

  const screen = await orNotFound(
    sessionScreen(database(), signedIn, facilityId, sessionId, new Date()),
  );
  if (screen === null) notFound();
  const absences = await orNotFound(
    sessionAbsenceScreen(database(), signedIn, facilityId, sessionId, new Date()),
  );
  if (absences === null) notFound();
  const places = await orNotFound(
    sessionPlacesScreen(database(), signedIn, facilityId, sessionId, new Date()),
  );
  if (places === null) notFound();
  const answer = answers.find((candidate) => candidate === query.answer) ?? null;
  const { session, timeZone } = screen;
  const [t, tJoin, format, locale] = await Promise.all([
    getTranslations("Sessions"),
    getTranslations("JoinRequests"),
    getFormatter(),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const time = (moment: Date) => format.dateTime(moment, { ...formats.dateTime.time, timeZone });
  const date = format.dateTime(fromLocalDate(session.localDate), {
    weekday: "long",
    ...formats.dateTime.date,
    timeZone: "UTC",
  });
  const fresh = (values: SessionFormState["values"]): SessionFormState => ({
    problems: [],
    values,
    attempt: 0,
  });
  const name = (person: { givenName: string; familyName: string }) =>
    `${person.givenName} ${person.familyName}`;
  const noAnswer: RequestFormState = { problems: [], outcome: null, attempt: 0 };
  // Refusals to sign up that the page explains; the others are said by the person's own place or request.
  const signUpRefusal =
    places.signUpProblem === "sessionCancelled" ||
    places.signUpProblem === "sessionStarted" ||
    places.signUpProblem === "groupEnded" ||
    places.signUpProblem === "dropInsOff"
      ? places.signUpProblem
      : null;

  return (
    <>
      <h1>{pickForLocale(session.groupName, shownIn)}</h1>
      {session.cancelled && (
        <p role="status" className={styles["warning"]}>
          {t("cancelledNotice")}
        </p>
      )}
      {screen.showClockIssue && !session.cancelled && session.clockIssue !== null && (
        <p className={styles["warning"]}>{t(`clockIssues.${session.clockIssue}`)}</p>
      )}
      <dl className={styles["facts"]}>
        <dt>{t("when")}</dt>
        <dd>
          {date}, {t("time", { start: time(session.startsAt), end: time(session.endsAt) })}
          {session.moved && ` (${t("moved")})`}
        </dd>
        <dt>{t("space")}</dt>
        <dd>{session.spaceName}</dd>
        <dt>{t("coaches")}</dt>
        <dd>{session.coaches.map(name).join(", ")}</dd>
        <dt>{t("capacity")}</dt>
        <dd>
          <CapacityBar
            label={t("places", { taken: session.onList, capacity: session.capacity })}
            taken={session.onList}
            capacity={session.capacity}
          />
        </dd>
      </dl>
      {screen.canSeeList && (
        <>
          <h2>{t("listTitle")}</h2>
          {session.list.length === 0 ? (
            <p>{t("listEmpty")}</p>
          ) : (
            <ol className={styles["people"]}>
              {session.list.map((person) => (
                <li key={person.personId}>
                  <Avatar name={name(person)} />
                  {name(person)}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      <AbsenceNotices
        view={absences}
        giveAction={giveAbsenceNoticeAction.bind(null, facilityId, session.id)}
        withdrawAction={withdrawAbsenceNoticeAction.bind(null, facilityId, session.id)}
      />
      <h2>{t("bookings.title")}</h2>
      <p>{t("bookings.intro")}</p>
      {answer !== null && <p role="status">{t(`bookings.${answer}`)}</p>}
      {places.yourPlace === "member" && <p>{t("bookings.memberOnList")}</p>}
      {places.yourPlace === "dropIn" && <p>{t("bookings.yourPlace")}</p>}
      {places.yourRequestId !== null && <p>{t("bookings.yourRequest")}</p>}
      {signUpRefusal !== null && <p>{tJoin(`problems.${signUpRefusal}`)}</p>}
      {places.canSignUp && (
        <PlaceButtonForm
          action={signUpForSessionAction.bind(null, facilityId, session.id)}
          initial={noAnswer}
          label={t("bookings.signUp")}
        />
      )}
      {places.yourPlace === "dropIn" && (
        <>
          <p>{t("bookings.cancelPlaceHint")}</p>
          <PlaceButtonForm
            action={cancelDropInAction.bind(null, facilityId, session.id)}
            initial={noAnswer}
            label={t("bookings.cancelPlace")}
            secondary
          />
        </>
      )}
      {places.yourRequestId !== null && (
        <PlaceButtonForm
          action={withdrawSessionRequestAction.bind(
            null,
            facilityId,
            session.id,
            places.yourRequestId,
          )}
          initial={noAnswer}
          label={t("bookings.withdraw")}
          secondary
        />
      )}
      {places.manages && (
        <>
          <h3>{t("bookings.requestsTitle")}</h3>
          {places.waiting.length === 0 ? (
            <p>{t("bookings.requestsNone")}</p>
          ) : (
            <ol className={styles["people"]}>
              {places.waiting.map((request) => (
                <li key={request.id}>
                  <Avatar name={name(request)} />
                  {name(request)}
                  <DecideRequestForm
                    forClass
                    action={decideSessionRequestAction.bind(
                      null,
                      facilityId,
                      session.id,
                      request.id,
                    )}
                    initial={noAnswer}
                  />
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      {screen.canChange && (
        <>
          <h2>{t("changeTitle")}</h2>
          <details className={styles["change"]}>
            <summary>{t("moveTitle")}</summary>
            <MoveSessionForm
              action={moveSessionAction.bind(null, facilityId, session.id)}
              initial={fresh({
                date: session.localDate,
                start: formatClockTime(localMinuteOf(timeZone, session.startsAt)),
                end: formatClockTime(localMinuteOf(timeZone, session.endsAt)),
                spaceId: session.spaceId,
              })}
              spaces={screen.spaces}
            />
          </details>
          <details className={styles["change"]}>
            <summary>{t("coachesTitle")}</summary>
            <SessionCoachesForm
              action={setSessionCoachesAction.bind(null, facilityId, session.id)}
              initial={fresh({ coachIds: session.coaches.map((coach) => coach.personId) })}
              coaches={screen.coachChoices.map((coach) => ({
                id: coach.personId,
                name: name(coach),
              }))}
            />
          </details>
          <details className={styles["change"]}>
            <summary>{t("capacityTitle")}</summary>
            <SessionCapacityForm
              action={setSessionCapacityAction.bind(null, facilityId, session.id)}
              initial={fresh({ capacity: String(session.capacity) })}
            />
          </details>
          <DangerPanel summary={t("cancelClass")}>
            <CancelSessionForm
              action={cancelSessionAction.bind(null, facilityId, session.id)}
              initial={fresh({})}
            />
          </DangerPanel>
        </>
      )}
      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/schedule?week=${session.localDate}`}>
          {t("backToSchedule")}
        </Link>
      </nav>
    </>
  );
}
