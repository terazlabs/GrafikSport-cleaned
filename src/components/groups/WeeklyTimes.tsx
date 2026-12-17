import { useTranslations } from "next-intl";

import type { GroupWeeklyTime } from "@/lib/groups/groups";
import { dayKey, endMinuteOf, formatClockTime } from "@/lib/groups/weekly-time";

import styles from "./Groups.module.css";

export function WeeklyTimes({ times }: Readonly<{ times: readonly GroupWeeklyTime[] }>) {
  const t = useTranslations("Groups");
  return (
    <ul className={styles["times"]}>
      {times.map((time) => (
        <li key={time.id}>
          {t("weeklyTime", {
            day: t(`daysShort.${dayKey(time.dayOfWeek)}`),
            start: formatClockTime(time.startMinute),
            end: formatClockTime(endMinuteOf(time)),
            space: time.spaceName,
          })}
        </li>
      ))}
    </ul>
  );
}
