import { useTranslations } from "next-intl";

import { formatClockTime } from "@/lib/groups/weekly-time";
import { blockSpan, type DaySpan, dayRange } from "@/lib/sessions/schedule-views";
import { localMinuteOf } from "@/lib/sessions/session-times";
import type { ScheduledSession } from "@/lib/sessions/sessions";

import type { CoachColourOf } from "@/components/sessions/coach-colour";

import { SessionBlock } from "./SessionCard";
import styles from "./Schedule.module.css";

/** A court or space, as a column of the day view. */
export interface DayColumn {
  readonly id: string;
  readonly name: string;
}

export interface DayViewProps {
  /** The day's sessions the filters let through. */
  readonly sessions: readonly ScheduledSession[];
  /** One column per space: every active space, and any archived one with a session that day. */
  readonly columns: readonly DayColumn[];
  readonly timeZone: string;
  readonly showClockIssues: boolean;
  readonly selectedId: string | null;
  readonly hrefFor: (session: ScheduledSession) => string;
  /** The colour of each coach on this screen. */
  readonly colourOf: CoachColourOf;
}

/**
 * The day view (CORE-VIEWS.md view 3): spaces as columns against the hours of
 * the day, each class a block placed at its start and as long as it lasts. A
 * hairline marks each hour in every column. A phone scrolls the columns
 * sideways inside the view, never the page.
 */
export function DayView({
  sessions,
  columns,
  timeZone,
  showClockIssues,
  selectedId,
  hrefFor,
  colourOf,
}: DayViewProps) {
  const t = useTranslations("Sessions");
  const spanOf = (session: ScheduledSession): DaySpan => ({
    startMinute: localMinuteOf(timeZone, session.startsAt),
    endMinute: localMinuteOf(timeZone, session.endsAt),
  });
  const range = dayRange(sessions.map(spanOf));
  const hours = Array.from(
    { length: range.lastHour - range.firstHour },
    (_, index) => range.firstHour + index,
  );
  const height = `calc(${String(hours.length)} * var(--hour-size))`;
  const template = ["3.25rem", ...columns.map(() => "minmax(9.5rem, 1fr)")].join(" ");

  return (
    <>
      <p className={styles["scrollHint"]}>{t("scrollHint")}</p>
      <div className={styles["dayScroll"]}>
        <div
          className={styles["dayGrid"]}
          style={{
            gridTemplateColumns: template,
            minWidth: `calc(3.25rem + ${String(columns.length)} * 9.5rem)`,
          }}
        >
          <div className={styles["corner"]} aria-hidden="true" />
          {columns.map((column) => (
            <div key={column.id} className={styles["columnHead"]}>
              {column.name}
            </div>
          ))}
          <div className={styles["axis"]} style={{ height }}>
            {hours.map((hour) => (
              <span
                key={hour}
                className={styles["hourLabel"]}
                style={{ top: `calc(${String(hour - range.firstHour)} * var(--hour-size))` }}
              >
                {formatClockTime(hour * 60)}
              </span>
            ))}
          </div>
          {columns.map((column) => (
            <div key={column.id} className={styles["column"]} style={{ height }}>
              {hours.map((hour) => (
                <span
                  key={hour}
                  className={styles["hourRule"]}
                  style={{ top: `calc(${String(hour - range.firstHour)} * var(--hour-size))` }}
                  aria-hidden="true"
                />
              ))}
              {sessions
                .filter((session) => session.spaceId === column.id)
                .map((session) => {
                  const { top, height: blockHeight } = blockSpan(spanOf(session), range);
                  return (
                    <SessionBlock
                      key={session.id}
                      session={session}
                      href={hrefFor(session)}
                      timeZone={timeZone}
                      showClockIssue={showClockIssues}
                      selected={session.id === selectedId}
                      colourOf={colourOf}
                      top={top}
                      height={blockHeight}
                    />
                  );
                })}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
