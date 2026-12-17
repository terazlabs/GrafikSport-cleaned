import { useTranslations } from "next-intl";

import { type CoachColourOf, coachCustomProperties } from "@/components/sessions/coach-colour";
import type { ScheduledSession } from "@/lib/sessions/sessions";

import { legendCoaches } from "./coach-legend";
import styles from "./Schedule.module.css";

export interface CoachLegendProps {
  /** The sessions the screen returns for the period shown. */
  readonly sessions: readonly ScheduledSession[];
  /** The colour of each coach on this screen. */
  readonly colourOf: CoachColourOf;
}

export function CoachLegend({ sessions, colourOf }: Readonly<CoachLegendProps>) {
  const t = useTranslations("Sessions");
  const coaches = legendCoaches(sessions);
  if (coaches.length === 0) return null;
  return (
    <ul className={styles["coachList"]} aria-label={t("coachColours")}>
      {coaches.map((coach) => (
        <li key={coach.personId} className={styles["coachItem"]}>
          <span
            className={styles["coachSwatch"]}
            style={coachCustomProperties(colourOf(coach.personId))}
            aria-hidden="true"
          />
          {`${coach.givenName} ${coach.familyName}`}
        </li>
      ))}
    </ul>
  );
}
