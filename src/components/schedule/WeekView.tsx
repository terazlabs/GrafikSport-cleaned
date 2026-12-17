import { useFormatter, useTranslations } from "next-intl";

import type { CoachColourOf } from "@/components/sessions/coach-colour";
import sessionStyles from "@/components/sessions/Sessions.module.css";
import { addDays, fromLocalDate, type LocalDate } from "@/lib/groups/local-date";
import type { ScheduledSession } from "@/lib/sessions/sessions";

import { SessionCard } from "./SessionCard";

export interface WeekViewProps {
  /** The Monday the week starts on, and how many days it shows (seven). */
  readonly from: LocalDate;
  readonly days: number;
  readonly today: LocalDate;
  readonly sessions: readonly ScheduledSession[];
  readonly timeZone: string;
  readonly showClockIssues: boolean;
  readonly selectedId: string | null;
  readonly hrefFor: (session: ScheduledSession) => string;
  /** The colour of each coach on this screen. */
  readonly colourOf: CoachColourOf;
}

export function WeekView({
  from,
  days,
  today,
  sessions,
  timeZone,
  showClockIssues,
  selectedId,
  hrefFor,
  colourOf,
}: WeekViewProps) {
  const t = useTranslations("Sessions");
  const format = useFormatter();
  const dates = Array.from({ length: days }, (_, index) => addDays(from, index));
  // Local dates are stored as UTC midnight: shown in UTC, they stay the same date.
  const dayName = (date: LocalDate) =>
    format.dateTime(fromLocalDate(date), {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });

  return (
    <div className={sessionStyles["days"]}>
      {dates.map((date) => {
        const day = sessions.filter((session) => session.localDate === date);
        const isToday = date === today;
        return (
          <section
            key={date}
            className={sessionStyles["dayColumn"]}
            data-today={isToday ? "true" : "false"}
            aria-labelledby={`week-day-${date}`}
          >
            <div className={sessionStyles["dayHead"]}>
              <h3 id={`week-day-${date}`}>{dayName(date)}</h3>
              {isToday && <span className={sessionStyles["dayTag"]}>{t("today")}</span>}
            </div>
            {day.length === 0 ? (
              <p className={sessionStyles["empty"]}>{t("noneDay")}</p>
            ) : (
              <ul className={sessionStyles["list"]}>
                {day.map((session) => (
                  <SessionCard
                    key={session.id}
                    session={session}
                    href={hrefFor(session)}
                    timeZone={timeZone}
                    showClockIssue={showClockIssues}
                    selected={session.id === selectedId}
                    colourOf={colourOf}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
