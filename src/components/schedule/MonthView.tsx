import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";

import { fromLocalDate, type LocalDate } from "@/lib/groups/local-date";
import { type DayTally, inSameMonth } from "@/lib/sessions/schedule-views";

import styles from "./Schedule.module.css";

export interface MonthViewProps {
  /** The date the month is about (any day in it). */
  readonly date: LocalDate;
  readonly today: LocalDate;
  /** The weeks the month covers, Monday first (schedule-views.ts → monthWeeks). */
  readonly weeks: readonly (readonly LocalDate[])[];
  /** Each day's counts, for the days that have sessions. */
  readonly tallies: ReadonlyMap<LocalDate, DayTally>;
  /** Where a day links to: its day view. */
  readonly dayHref: (day: LocalDate) => string;
}

/**
 * The month view (CORE-VIEWS.md view 3): one cell per day with how many
 * classes it has, how many were cancelled, and how many need attention, each
 * in words. A day links to its day view. The counts are the sessions the
 * filters let through, on each date in the facility's local time.
 */
export function MonthView({ date, today, weeks, tallies, dayHref }: MonthViewProps) {
  const t = useTranslations("Sessions");
  const format = useFormatter();
  const weekdays = weeks[0] ?? [];
  return (
    <div className={styles["monthScroll"]}>
      <table className={styles["month"]}>
        <thead>
          <tr>
            {weekdays.map((day) => (
              <th key={day} scope="col">
                {format.dateTime(fromLocalDate(day), { weekday: "short", timeZone: "UTC" })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => {
                const tally = tallies.get(day);
                return (
                  <td
                    key={day}
                    className={styles["monthCell"]}
                    data-today={day === today ? "true" : "false"}
                    data-outside={inSameMonth(day, date) ? "false" : "true"}
                  >
                    <Link href={dayHref(day)} className={styles["monthLink"]}>
                      <time dateTime={day} className={styles["monthDay"]}>
                        {format.dateTime(fromLocalDate(day), { day: "numeric", timeZone: "UTC" })}
                      </time>
                      {tally !== undefined && tally.sessions > 0 && (
                        <span className={styles["monthCount"]}>
                          {t("monthClasses", { count: tally.sessions })}
                        </span>
                      )}
                      {tally !== undefined && tally.cancelled > 0 && (
                        <span className={styles["monthCancelled"]}>
                          {t("monthCancelled", { count: tally.cancelled })}
                        </span>
                      )}
                      {tally !== undefined && tally.needAttention > 0 && (
                        <span className={styles["monthAttention"]}>
                          {t("monthNeedAttention", { count: tally.needAttention })}
                        </span>
                      )}
                    </Link>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
