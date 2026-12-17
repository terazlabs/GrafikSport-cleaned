import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import type { CSSProperties } from "react";

import { type CoachColourOf, coachCustomProperties } from "@/components/sessions/coach-colour";
import { sessionTone } from "@/components/sessions/session-tone";
import sessionStyles from "@/components/sessions/Sessions.module.css";
import { CapacityBar, Chip, type Tone } from "@/components/ui/Ui";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { pickForLocale } from "@/lib/content/localized-text";
import { formatClockTime } from "@/lib/groups/weekly-time";
import { type ProblemMarker, sessionProblems } from "@/lib/sessions/schedule-views";
import { localMinuteOf } from "@/lib/sessions/session-times";
import type { ScheduledSession } from "@/lib/sessions/sessions";

import styles from "./Schedule.module.css";

/** The tone of each problem chip: red for no coach, amber for the rest. */
const markerTone: Record<ProblemMarker, Tone> = {
  noCoach: "danger",
  overLimit: "warning",
  full: "warning",
  waitingRequests: "warning",
  lateAbsence: "warning",
};

/** The language to show names in: the person's, when the app has it. */
function useShownIn() {
  const locale = useLocale();
  return isAppLocale(locale) ? locale : defaultLocale;
}

/**
 * The coach colour of a session: its first coach's, in the order the query
 * gives. A session with no coach has none, so it keeps the neutral tone.
 */
function coachStyleOf(session: ScheduledSession, colourOf: CoachColourOf): CSSProperties {
  const coach = session.coaches[0];
  return coach === undefined ? {} : coachCustomProperties(colourOf(coach.personId));
}

/** The tone of a session's block or card (session-tone.ts). */
function toneOf(session: ScheduledSession) {
  return sessionTone({
    cancelled: session.cancelled,
    coachCount: session.coaches.length,
    onList: session.onList,
    capacity: session.capacity,
  });
}

/** The status and problem chips of a session. Nothing when it has none. */
export function SessionChips({ session }: Readonly<{ session: ScheduledSession }>) {
  const t = useTranslations("Sessions");
  const markers = sessionProblems(session);
  if (!session.cancelled && !session.moved && markers.length === 0) return null;
  const label = (marker: ProblemMarker): string => {
    switch (marker) {
      case "noCoach":
        return t("noCoach");
      case "overLimit":
        return t("overLimit");
      case "full":
        return t("full");
      case "waitingRequests":
        return t("waitingRequests", { count: session.waitingRequests });
      case "lateAbsence":
        return t("lateAbsence", { count: session.lateAbsences });
    }
  };
  return (
    <span className={sessionStyles["chips"]}>
      {session.cancelled && <Chip>{t("cancelled")}</Chip>}
      {!session.cancelled && session.moved && <Chip tone="info">{t("moved")}</Chip>}
      {markers.map((marker) => (
        <Chip key={marker} tone={markerTone[marker]}>
          {label(marker)}
        </Chip>
      ))}
    </span>
  );
}

interface SessionFactsProps {
  readonly session: ScheduledSession;
  readonly showClockIssue: boolean;
  /**
   * A day-view block: its column already names the space, and the places are a
   * line of text rather than a bar, so the block fits its hour.
   */
  readonly compact: boolean;
}

/**
 * The facts under a session's name: chips, the clock warning, space, coaches,
 * level and places. A block is short, so its coaches come first: the coach's
 * name is on every block, and the colour is never the only signal.
 */
function SessionFacts({ session, showClockIssue, compact }: SessionFactsProps) {
  const t = useTranslations("Sessions");
  const shownIn = useShownIn();
  const coaches = session.coaches.map((coach) => `${coach.givenName} ${coach.familyName}`);
  const places = t("places", { taken: session.onList, capacity: session.capacity });
  const coachLine =
    coaches.length > 0 ? <span className={styles["line"]}>{coaches.join(", ")}</span> : null;
  return (
    <>
      {compact && coachLine}
      <SessionChips session={session} />
      {showClockIssue && !session.cancelled && session.clockIssue !== null && (
        <span className={sessionStyles["warning"]}>{t(`clockIssues.${session.clockIssue}`)}</span>
      )}
      {!compact && <span className={styles["line"]}>{session.spaceName}</span>}
      {!compact && coachLine}
      <span className={styles["line"]}>
        {t("levelOf", { name: pickForLocale(session.levelName, shownIn) })}
      </span>
      {compact ? (
        <span className={styles["line"]}>{places}</span>
      ) : (
        <CapacityBar label={places} taken={session.onList} capacity={session.capacity} />
      )}
    </>
  );
}

/** The time and group name of a session, as a text. */
function useTitle(session: ScheduledSession, timeZone: string): string {
  const t = useTranslations("Sessions");
  const shownIn = useShownIn();
  const time = t("time", {
    start: formatClockTime(localMinuteOf(timeZone, session.startsAt)),
    end: formatClockTime(localMinuteOf(timeZone, session.endsAt)),
  });
  return `${time} ${pickForLocale(session.groupName, shownIn)}`;
}

export interface SessionCardProps {
  readonly session: ScheduledSession;
  readonly href: string;
  readonly timeZone: string;
  readonly showClockIssue: boolean;
  readonly selected: boolean;
  /** The colour of each coach on this screen (coach-colour.ts). */
  readonly colourOf: CoachColourOf;
}

/** A session in a week's day column: a card, its name a link that opens the side panel. */
export function SessionCard({
  session,
  href,
  timeZone,
  showClockIssue,
  selected,
  colourOf,
}: SessionCardProps) {
  const title = useTitle(session, timeZone);
  return (
    <li
      className={sessionStyles["card"]}
      data-tone={toneOf(session)}
      data-selected={selected ? "true" : "false"}
      style={coachStyleOf(session, colourOf)}
    >
      <Link href={href} className={sessionStyles["name"]}>
        {title}
      </Link>
      <SessionFacts session={session} showClockIssue={showClockIssue} compact={false} />
    </li>
  );
}

export interface SessionBlockProps extends SessionCardProps {
  /** Where the block starts and how long it is, in hours from the day view's first hour. */
  readonly top: number;
  readonly height: number;
}

/** A session in the day view: a block in its space's column, placed by its time. */
export function SessionBlock({
  session,
  href,
  timeZone,
  showClockIssue,
  selected,
  colourOf,
  top,
  height,
}: SessionBlockProps) {
  const title = useTitle(session, timeZone);
  return (
    <Link
      href={href}
      className={styles["block"]}
      data-tone={toneOf(session)}
      data-selected={selected ? "true" : "false"}
      style={{
        ...coachStyleOf(session, colourOf),
        top: `calc(${String(top)} * var(--hour-size))`,
        height: `calc(${String(height)} * var(--hour-size))`,
      }}
    >
      <span className={styles["blockName"]}>{title}</span>
      <SessionFacts session={session} showClockIssue={showClockIssue} compact />
    </Link>
  );
}
