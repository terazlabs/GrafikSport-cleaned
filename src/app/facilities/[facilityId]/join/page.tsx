import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AskToJoinForm } from "@/components/requests/RequestForms";
import formStyles from "@/components/forms/Form.module.css";
import styles from "@/components/groups/Groups.module.css";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pathWithReturn } from "@/lib/auth/return-path";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { dayKey, endMinuteOf, formatClockTime } from "@/lib/groups/weekly-time";
import { joinPage } from "@/lib/requests/request-commands";

import { orNotFound } from "../or-not-found";
import { askToJoinAction } from "./actions";

interface JoinPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function JoinPage({ params }: JoinPageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) {
    redirect(pathWithReturn("/sign-in", `/facilities/${encodeURIComponent(facilityId)}/join`));
  }

  const groups = await orNotFound(joinPage(database(), signedIn, facilityId, new Date()));
  const [t, tGroups, locale] = await Promise.all([
    getTranslations("JoinRequests"),
    getTranslations("Groups"),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  // Browse by level: the groups of each level under its name, levels in the order the list gives.
  const byLevel = [
    ...groups.reduce((levels, group) => {
      const levelName = pickForLocale(group.level.name, shownIn);
      levels.set(levelName, [...(levels.get(levelName) ?? []), group]);
      return levels;
    }, new Map<string, typeof groups>()),
  ];

  return (
    <>
      <h1>{t("joinTitle")}</h1>
      <p>{t("joinIntro")}</p>
      {groups.length === 0 ? (
        <p>{t("joinNone")}</p>
      ) : (
        byLevel.map(([levelName, levelGroups]) => (
          <section key={levelName}>
            <h2>{levelName}</h2>
            <ul className={styles["list"]}>
              {levelGroups.map((group) => (
                <li key={group.id} className={styles["card"]}>
                  <h3 className={styles["name"]}>{pickForLocale(group.name, shownIn)}</h3>
                  {group.description !== null && (
                    <p className={styles["description"]}>
                      {pickForLocale(group.description, shownIn)}
                    </p>
                  )}
                  <p className={styles["detail"]}>
                    {tGroups("level")}: {pickForLocale(group.level.name, shownIn)}
                  </p>
                  <ul className={styles["times"]}>
                    {group.weeklyTimes.map((time) => (
                      <li key={`${String(time.dayOfWeek)}-${String(time.startMinute)}`}>
                        {t("weeklyTime", {
                          day: tGroups(`daysShort.${dayKey(time.dayOfWeek)}`),
                          start: formatClockTime(time.startMinute),
                          end: formatClockTime(endMinuteOf(time)),
                        })}
                      </li>
                    ))}
                  </ul>
                  {group.yourStatus === "member" && <p>{t("statusMember")}</p>}
                  {group.yourStatus === "waiting" && <p>{t("statusWaiting")}</p>}
                  {!group.acceptsMembers && <p>{t("dropInsNotice")}</p>}
                  {group.acceptsMembers && group.yourStatus !== "member" && (
                    <AskToJoinForm
                      action={askToJoinAction.bind(null, facilityId, group.id)}
                      initial={{ problems: [], outcome: null, attempt: 0 }}
                      canAsk={group.yourStatus === "none"}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/requests`}>{t("myLink")}</Link>
      </nav>
    </>
  );
}
