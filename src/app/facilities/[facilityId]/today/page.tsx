import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import styles from "@/components/today/Today.module.css";
import { CapacityBar, Chip, EmptyState } from "@/components/ui/Ui";
import { formats } from "@/i18n/formats";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { fromLocalDate } from "@/lib/groups/local-date";
import { isOverCapacity } from "@/lib/today/today-rules";
import { todayScreenAs } from "@/lib/today/today-commands";

import { orNotFound } from "../or-not-found";

interface TodayPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function TodayPage({ params }: TodayPageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const screen = await orNotFound(todayScreenAs(database(), signedIn, facilityId, new Date()));
  const [t, format, locale] = await Promise.all([
    getTranslations("Today"),
    getFormatter(),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const { timeZone } = screen;
  const clock = (moment: Date) => format.dateTime(moment, { ...formats.dateTime.time, timeZone });

  return (
    <>
      <h1>{t("title")}</h1>
      <p className={styles["lead"]}>
        {format.dateTime(fromLocalDate(screen.today), {
          weekday: "long",
          ...formats.dateTime.date,
          timeZone: "UTC",
        })}
      </p>
      {screen.sessions.length === 0 ? (
        <EmptyState>{t("none")}</EmptyState>
      ) : (
        <ul className={styles["list"]}>
          {screen.sessions.map((session) => {
            const over = isOverCapacity(session.taken, session.capacity);
            return (
              <li key={session.sessionId}>
                <Link
                  href={`/facilities/${facilityId}/today/${session.sessionId}`}
                  className={styles["item"]}
                  data-cancelled={session.cancelled ? "true" : "false"}
                >
                  <h2
                    className={styles["title"]}
                    data-cancelled={session.cancelled ? "true" : "false"}
                  >
                    {pickForLocale(session.groupName, shownIn)}
                  </h2>
                  <p className={styles["meta"]}>
                    {clock(session.startsAt)}–{clock(session.endsAt)} · {session.spaceName} ·{" "}
                    {pickForLocale(session.levelName, shownIn)}
                  </p>
                  <CapacityBar
                    label={
                      over
                        ? t("placesOver", { taken: session.taken, capacity: session.capacity })
                        : t("places", { taken: session.taken, capacity: session.capacity })
                    }
                    taken={session.taken}
                    capacity={session.capacity}
                  />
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
                  </ul>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
