import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import sessionStyles from "@/components/sessions/Sessions.module.css";
import styles from "@/components/today/Today.module.css";
import { ActionScope } from "@/components/forms/ActionScope";
import { RequestDecisionForm } from "@/components/today/RequestDecisionForm";
import { Avatar, CapacityBar, Chip, EmptyState } from "@/components/ui/Ui";
import { formats } from "@/i18n/formats";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { fromLocalDate } from "@/lib/groups/local-date";
import { acceptingOverCapacity, isOverCapacity } from "@/lib/today/today-rules";
import { todaySessionScreenAs } from "@/lib/today/today-commands";

import { orNotFound } from "../../or-not-found";
import { decideTodayRequestAction } from "../actions";

interface TodaySessionPageProps {
  readonly params: Promise<{ facilityId: string; sessionId: string }>;
}

export default async function TodaySessionPage({ params }: TodaySessionPageProps) {
  const [{ facilityId, sessionId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const session = await orNotFound(
    todaySessionScreenAs(database(), signedIn, facilityId, sessionId),
  );
  const [t, format, locale] = await Promise.all([
    getTranslations("Today"),
    getFormatter(),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const { timeZone } = session;
  const clock = (moment: Date) => format.dateTime(moment, { ...formats.dateTime.time, timeZone });
  const date = format.dateTime(fromLocalDate(session.localDate), {
    weekday: "long",
    ...formats.dateTime.date,
    timeZone: "UTC",
  });
  const name = (person: { givenName: string; familyName: string }) =>
    `${person.givenName} ${person.familyName}`;
  const over = isOverCapacity(session.taken, session.capacity);
  const full = acceptingOverCapacity(session.taken, session.capacity);
  const personPath = (personId: string) =>
    `/facilities/${facilityId}/today/${session.sessionId}/people/${personId}`;

  return (
    <ActionScope>
      <nav className={styles["backLink"]}>
        <Link href={`/facilities/${facilityId}/today`}>{t("back")}</Link>
      </nav>
      <h1>{pickForLocale(session.groupName, shownIn)}</h1>
      <ul className={styles["tags"]}>
        {session.cancelled && (
          <li>
            <Chip tone="danger">{t("cancelledChip")}</Chip>
          </li>
        )}
        {session.moved && (
          <li>
            <Chip>{t("movedChip")}</Chip>
          </li>
        )}
        {session.substitute && (
          <li>
            <Chip tone="info">{t("substituteChip")}</Chip>
          </li>
        )}
        {session.coachesChanged && (
          <li>
            <Chip>{t("coachesChangedChip")}</Chip>
          </li>
        )}
        {session.groupEnded && (
          <li>
            <Chip>{t("groupEndedChip")}</Chip>
          </li>
        )}
      </ul>
      {session.cancelled && (
        <p role="status" className={sessionStyles["warning"]}>
          {t("cancelledNotice")}
        </p>
      )}
      <dl className={sessionStyles["facts"]}>
        <dt>{t("when")}</dt>
        <dd>
          {date}, {clock(session.startsAt)}–{clock(session.endsAt)}
        </dd>
        <dt>{t("space")}</dt>
        <dd>{session.spaceName}</dd>
        <dt>{t("level")}</dt>
        <dd>{pickForLocale(session.levelName, shownIn)}</dd>
        <dt>{t("coaches")}</dt>
        <dd>{session.coaches.map(name).join(", ")}</dd>
        <dt>{t("capacity")}</dt>
        <dd>
          <CapacityBar
            label={
              over
                ? t("placesOver", { taken: session.taken, capacity: session.capacity })
                : t("places", { taken: session.taken, capacity: session.capacity })
            }
            taken={session.taken}
            capacity={session.capacity}
          />
        </dd>
      </dl>

      <section className={styles["section"]}>
        <h2>{t("whoTitle")}</h2>
        {session.coming.length === 0 ? (
          <EmptyState>{t("whoNone")}</EmptyState>
        ) : (
          <ul className={styles["list"]}>
            {session.coming.map((person) => (
              <li key={person.personId} className={styles["person"]}>
                <Avatar name={name(person)} />
                <span className={styles["personName"]}>
                  <Link href={personPath(person.personId)}>{name(person)}</Link>
                </span>
                {person.kind === "dropIn" && <Chip tone="info">{t("kindDropIn")}</Chip>}
                {person.kind === "makeUp" && <Chip tone="makeup">{t("kindMakeUp")}</Chip>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles["section"]}>
        <h2>{t("absencesTitle")}</h2>
        {session.absent.length === 0 ? (
          <EmptyState>{t("absencesNone")}</EmptyState>
        ) : (
          <ul className={styles["list"]}>
            {session.absent.map((person) => (
              <li key={person.noticeId} className={styles["person"]}>
                <Avatar name={name(person)} />
                <span className={styles["personName"]}>
                  <Link href={personPath(person.personId)}>{name(person)}</Link>
                </span>
                <Chip tone={person.inTime ? "info" : "warning"}>
                  {person.inTime ? t("inTime") : t("late")}
                </Chip>
              </li>
            ))}
          </ul>
        )}
      </section>

      {session.manages && (
        <section className={styles["section"]}>
          <h2>{t("requestsTitle")}</h2>
          {session.requests.length === 0 ? (
            <EmptyState>{t("requestsNone")}</EmptyState>
          ) : (
            session.requests.map((request) => (
              <div key={request.requestId} className={styles["request"]}>
                <p className={styles["personName"]}>
                  {name(request)}{" "}
                  <Chip>
                    {request.scope === "session" ? t("requestForClass") : t("requestForGroup")}
                  </Chip>
                </p>
                <RequestDecisionForm
                  action={decideTodayRequestAction.bind(
                    null,
                    facilityId,
                    session.sessionId,
                    session.groupId,
                    request.scope,
                    request.requestId,
                  )}
                  full={request.scope === "session" ? full : true}
                  forClass={request.scope === "session"}
                />
              </div>
            ))
          )}
        </section>
      )}
    </ActionScope>
  );
}
