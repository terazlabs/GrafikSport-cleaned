import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { ActionButton } from "@/components/forms/ActionButton";
import styles from "@/components/today/Today.module.css";
import sessionStyles from "@/components/sessions/Sessions.module.css";
import { ActionScope } from "@/components/forms/ActionScope";
import { Chip, EmptyState } from "@/components/ui/Ui";
import { formats } from "@/i18n/formats";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { fromLocalDate } from "@/lib/groups/local-date";
import { todayPersonScreenAs } from "@/lib/today/today-commands";

import { orNotFound } from "../../../../or-not-found";
import {
  bookCreditForMemberAction,
  giveLaterNoticeAction,
  grantLateCreditAction,
} from "../../../actions";

interface TodayPersonPageProps {
  readonly params: Promise<{ facilityId: string; sessionId: string; personId: string }>;
}

export default async function TodayPersonPage({ params }: TodayPersonPageProps) {
  const [{ facilityId, sessionId, personId }, signedIn] = await Promise.all([
    params,
    currentSignIn(),
  ]);
  if (signedIn === null) redirect("/sign-in");

  const view = await orNotFound(
    todayPersonScreenAs(database(), signedIn, facilityId, sessionId, personId, new Date()),
  );
  const [t, format, locale] = await Promise.all([
    getTranslations("Today"),
    getFormatter(),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const { session } = view;
  const { timeZone } = session;
  const clock = (moment: Date) => format.dateTime(moment, { ...formats.dateTime.time, timeZone });
  const shortDate = (date: string) =>
    format.dateTime(fromLocalDate(date), { ...formats.dateTime.weekdayShort, timeZone: "UTC" });
  const name = `${view.givenName} ${view.familyName}`;
  const counts = view.counts;
  const month =
    counts === null
      ? null
      : format.dateTime(fromLocalDate(`${counts.month}-01`), {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        });
  const canAct = session.manages && !session.cancelled;

  return (
    <ActionScope>
      <nav className={styles["backLink"]}>
        <Link href={`/facilities/${facilityId}/today/${sessionId}`}>{t("backToClass")}</Link>
      </nav>
      <h1>{name}</h1>
      <p className={styles["lead"]}>
        {pickForLocale(session.groupName, shownIn)} · {clock(session.startsAt)}
      </p>
      <ul className={styles["tags"]}>
        {view.kind === "member" && (
          <li>
            <Chip>{t("kindMember")}</Chip>
          </li>
        )}
        {view.kind === "dropIn" && (
          <li>
            <Chip tone="info">{t("kindDropIn")}</Chip>
          </li>
        )}
        {view.kind === "makeUp" && (
          <li>
            <Chip tone="makeup">{t("kindMakeUp")}</Chip>
          </li>
        )}
        {view.kind === null && (
          <li>
            <Chip>{t("notOnClass")}</Chip>
          </li>
        )}
      </ul>
      {session.cancelled && (
        <p role="status" className={sessionStyles["warning"]}>
          {t("cancelledNotice")}
        </p>
      )}

      <section className={styles["section"]}>
        <h2>{month === null ? t("countsTitle") : t("absencesIn", { month })}</h2>
        {counts === null ? (
          <p>{t("countsHidden")}</p>
        ) : (
          <>
            <p>{t("absencesCount", { count: counts.absences })}</p>
            <h3>{t("creditsTitle")}</h3>
            {counts.unusedCredits.length === 0 ? (
              <EmptyState>{t("creditsNone")}</EmptyState>
            ) : (
              counts.unusedCredits.map((credit) => (
                <div key={credit.id} className={styles["creditRow"]}>
                  <span>{t("creditMissed", { date: shortDate(credit.missedOn) })}</span>
                  <span>{t("creditExpires", { date: shortDate(credit.expiresOn) })}</span>
                </div>
              ))
            )}
          </>
        )}
      </section>

      {canAct && view.lateNoticeId !== null && (
        <section className={styles["section"]}>
          <h2>{t("grantTitle")}</h2>
          <p>{t("grantIntro")}</p>
          <ActionButton
            action={grantLateCreditAction.bind(null, facilityId, sessionId, view.lateNoticeId)}
            label={t("grantButton")}
          />
        </section>
      )}

      {canAct && view.laterClasses.length > 0 && (
        <section className={styles["section"]}>
          <h2>{t("laterTitle")}</h2>
          <p>{t("laterIntro")}</p>
          <ul className={styles["list"]}>
            {view.laterClasses.map((later) => (
              <li key={later.sessionId} className={styles["person"]}>
                <span className={styles["personName"]}>{shortDate(later.localDate)}</span>
                <ActionButton
                  action={giveLaterNoticeAction.bind(null, facilityId, sessionId, personId)}
                  label={t("giveLaterButton")}
                  hidden={{ laterSessionId: later.sessionId }}
                  secondary
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {canAct &&
        !session.started &&
        view.kind === null &&
        counts !== null &&
        counts.unusedCredits.length > 0 && (
          <section className={styles["section"]}>
            <h2>{t("bookTitle")}</h2>
            <p>{t("bookIntro")}</p>
            <ActionButton
              action={bookCreditForMemberAction.bind(null, facilityId, sessionId, personId)}
              label={t("bookButton")}
            >
              <select name="creditId" required defaultValue="" className={styles["select"]}>
                <option value="" disabled>
                  {t("chooseCredit")}
                </option>
                {counts.unusedCredits.map((credit) => (
                  <option key={credit.id} value={credit.id}>
                    {t("creditOption", {
                      missed: shortDate(credit.missedOn),
                      expires: shortDate(credit.expiresOn),
                    })}
                  </option>
                ))}
              </select>
            </ActionButton>
          </section>
        )}
    </ActionScope>
  );
}
