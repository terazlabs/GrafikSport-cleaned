import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { ActionButton } from "@/components/forms/ActionButton";
import formStyles from "@/components/forms/Form.module.css";
import styles from "@/components/today/Today.module.css";
import { ActionScope } from "@/components/forms/ActionScope";
import { Chip, EmptyState } from "@/components/ui/Ui";
import { formats } from "@/i18n/formats";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { fromLocalDate } from "@/lib/groups/local-date";
import { declineWords } from "@/lib/requests/decline-reasons";
import { myWeekScreenAs } from "@/lib/my-week/my-week-commands";

import { orNotFound } from "../or-not-found";
import {
  bookWithCreditAction,
  cancelDropInPlaceAction,
  cancelMakeUpPlaceAction,
  comingAfterAllAction,
  missThisClassAction,
} from "./actions";

interface MyWeekPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function MyWeekPage({ params }: MyWeekPageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const week = await orNotFound(myWeekScreenAs(database(), signedIn, facilityId, new Date()));
  const [t, tDecline, format, locale] = await Promise.all([
    getTranslations("MyWeek"),
    getTranslations("DeclineReasons"),
    getFormatter(),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const timeZone = week.timeZone;
  const clock = (moment: Date) => format.dateTime(moment, { ...formats.dateTime.time, timeZone });
  const dayAndClock = (moment: Date) =>
    format.dateTime(moment, {
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone,
    });
  const shortDate = (date: string) =>
    format.dateTime(fromLocalDate(date), { ...formats.dateTime.weekdayShort, timeZone: "UTC" });
  const month = format.dateTime(fromLocalDate(`${week.month}-01`), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const hasNoGroups = week.memberships.length === 0;

  return (
    <ActionScope>
      <h1>{t("title")}</h1>
      <p className={styles["lead"]}>{t("intro")}</p>

      {hasNoGroups && (
        <section className={styles["section"]}>
          <h2>{t("noGroupsTitle")}</h2>
          <p>{t("noGroups")}</p>
          <p>
            <Link href={`/facilities/${facilityId}/join`}>{t("browseGroups")}</Link>
          </p>
        </section>
      )}

      <section className={styles["section"]}>
        <h2>{t("classesTitle")}</h2>
        {week.classes.length === 0 ? (
          <EmptyState>{t("classesNone")}</EmptyState>
        ) : (
          <ul className={styles["list"]}>
            {week.classes.map((item) => (
              <li
                key={item.sessionId}
                className={styles["item"]}
                data-cancelled={item.cancelled ? "true" : "false"}
              >
                <h3 className={styles["title"]} data-cancelled={item.cancelled ? "true" : "false"}>
                  {pickForLocale(item.groupName, shownIn)}
                </h3>
                <p className={styles["meta"]}>
                  {shortDate(item.localDate)}, {clock(item.startsAt)}–{clock(item.endsAt)} ·{" "}
                  {item.spaceName}
                </p>
                <ul className={styles["tags"]}>
                  {item.cancelled && (
                    <li>
                      <Chip tone="danger">{t("cancelledChip")}</Chip>
                    </li>
                  )}
                  {item.kind === "dropIn" && (
                    <li>
                      <Chip tone="info">{t("kindDropIn")}</Chip>
                    </li>
                  )}
                  {item.kind === "makeUp" && (
                    <li>
                      <Chip tone="makeup">{t("kindMakeUp")}</Chip>
                    </li>
                  )}
                  {item.notice !== null && (
                    <li>
                      <Chip tone={item.notice.inTime ? "info" : "warning"}>
                        {item.notice.inTime ? t("missingInTime") : t("missingLate")}
                      </Chip>
                    </li>
                  )}
                </ul>
                {item.canMiss && (
                  <p className={styles["meta"]}>
                    {item.inTimeNow
                      ? t("inTimeUntil", { when: dayAndClock(item.deadline) })
                      : t("lateNoCredit")}
                  </p>
                )}
                {item.canMiss && (
                  <ActionButton
                    action={missThisClassAction.bind(null, facilityId)}
                    label={t("miss")}
                    hidden={{ sessionId: item.sessionId }}
                    secondary
                  />
                )}
                {item.notice?.withdrawable === true && (
                  <ActionButton
                    action={comingAfterAllAction.bind(null, facilityId)}
                    label={t("comingAfterAll")}
                    hidden={{ noticeId: item.notice.noticeId }}
                    secondary
                  />
                )}
                {item.canCancelPlace && (
                  <ActionButton
                    action={cancelDropInPlaceAction.bind(null, facilityId)}
                    label={t("cancelPlace")}
                    hidden={{ sessionId: item.sessionId }}
                    secondary
                  />
                )}
                {item.canCancelMakeUp && item.creditId !== null && (
                  <ActionButton
                    action={cancelMakeUpPlaceAction.bind(null, facilityId)}
                    label={t("cancelMakeUp")}
                    hidden={{ creditId: item.creditId }}
                    secondary
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles["section"]}>
        <h2>{t("absencesTitle", { month })}</h2>
        <p>{t("absencesCount", { count: week.absences })}</p>
      </section>

      <section className={styles["section"]}>
        <h2>{t("creditsTitle")}</h2>
        {week.credits.length === 0 ? (
          <EmptyState>{t("creditsNone")}</EmptyState>
        ) : (
          week.credits.map((credit) => (
            <details key={credit.creditId} className={styles["item"]}>
              <summary className={styles["creditSummary"]}>
                <span>{t("creditMissed", { date: shortDate(credit.missedOn) })}</span>
                <span>
                  {t("creditExpires", { date: shortDate(credit.expiresOn) })} ·{" "}
                  {t("daysLeft", { count: credit.daysLeft })}
                </span>
              </summary>
              {credit.candidates.length === 0 ? (
                <p className={styles["meta"]}>{t("creditNoClasses")}</p>
              ) : (
                <ul className={styles["list"]}>
                  {credit.candidates.map((candidate) => (
                    <li key={candidate.sessionId} className={styles["person"]}>
                      <span className={styles["personName"]}>
                        {pickForLocale(candidate.groupName, shownIn)}
                        <br />
                        <span className={styles["meta"]}>
                          {shortDate(candidate.localDate)}, {clock(candidate.startsAt)} ·{" "}
                          {candidate.spaceName}
                        </span>
                      </span>
                      <ActionButton
                        action={bookWithCreditAction.bind(null, facilityId)}
                        label={candidate.action === "book" ? t("book") : t("sendRequest")}
                        hidden={{ creditId: credit.creditId, sessionId: candidate.sessionId }}
                        secondary={candidate.action !== "book"}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </details>
          ))
        )}
      </section>

      <section className={styles["section"]}>
        <h2>{t("requestsTitle")}</h2>
        {week.requests.length === 0 ? (
          <EmptyState>{t("requestsNone")}</EmptyState>
        ) : (
          <ul className={styles["list"]}>
            {week.requests.map((request) => {
              const reason = declineWords(
                { code: request.declineReasonCode, text: request.declineReason },
                (key) => tDecline(key),
              );
              return (
                <li key={request.id} className={styles["item"]}>
                  <h3 className={styles["title"]}>{pickForLocale(request.groupName, shownIn)}</h3>
                  <ul className={styles["tags"]}>
                    <li>
                      <Chip>{t(`requestStatus.${request.status}`)}</Chip>
                    </li>
                  </ul>
                  {reason !== null && (
                    <p className={styles["meta"]}>{t("declineReason", { reason })}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/requests`}>{t("allRequests")}</Link>
        <Link href={`/facilities/${facilityId}/join`}>{t("browseGroups")}</Link>
      </nav>
    </ActionScope>
  );
}
