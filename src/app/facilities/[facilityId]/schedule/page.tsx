import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import styles from "@/components/schedule/Schedule.module.css";
import { CoachLegend } from "@/components/schedule/CoachLegend";
import { DayView, type DayColumn } from "@/components/schedule/DayView";
import { MonthView } from "@/components/schedule/MonthView";
import {
  PeriodNav,
  ScheduleFilters,
  SpaceSwitch,
  ViewSwitch,
} from "@/components/schedule/ScheduleControls";
import { type ScheduleAddress, scheduleHref } from "@/components/schedule/schedule-address";
import { SessionPanel } from "@/components/schedule/SessionPanel";
import { WeekView } from "@/components/schedule/WeekView";
import { coachColourTable } from "@/components/sessions/coach-colour";
import { formats } from "@/i18n/formats";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { fromLocalDate } from "@/lib/groups/local-date";
import {
  type ScheduleQuery,
  scheduleScreen,
  type ScheduleScreen,
  sessionScreen,
} from "@/lib/sessions/session-commands";
import { firstOfMonth, monthWeeks, tallyByDate } from "@/lib/sessions/schedule-views";
import type { ScheduledSession } from "@/lib/sessions/sessions";

import { orNotFound } from "../or-not-found";
import { moveSessionAction, setSessionCoachesAction } from "../sessions/actions";

interface SchedulePageProps {
  readonly params: Promise<{ facilityId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The first value of an address-bar parameter, if it has one. */
function firstOf(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The columns of the day view: every active court or space, then any archived
 * one that has a class that day, each once; only the chosen space when a
 * filter picks one.
 */
function dayColumns(screen: ScheduleScreen): DayColumn[] {
  const known = new Map<string, string>();
  for (const space of screen.choices.spaces) known.set(space.id, space.name);
  for (const session of screen.sessions) {
    if (!known.has(session.spaceId)) known.set(session.spaceId, session.spaceName);
  }
  const columns = [...known].map(([id, name]) => ({ id, name }));
  return screen.filters.spaceId === null
    ? columns
    : columns.filter((column) => column.id === screen.filters.spaceId);
}

export default async function SchedulePage({ params, searchParams }: SchedulePageProps) {
  const [{ facilityId }, query, signedIn] = await Promise.all([
    params,
    searchParams,
    currentSignIn(),
  ]);
  if (signedIn === null) redirect("/sign-in");

  const scheduleQuery: ScheduleQuery = {
    view: firstOf(query["view"]),
    // The week view's older address (?week=) still works.
    date: firstOf(query["date"]) ?? firstOf(query["week"]),
    coach: firstOf(query["coach"]),
    space: firstOf(query["space"]),
    level: firstOf(query["level"]),
  };
  const selected = firstOf(query["session"]) ?? null;
  const now = new Date();
  const screen = await orNotFound(
    scheduleScreen(database(), signedIn, facilityId, scheduleQuery, now),
  );
  const panel =
    selected === null
      ? null
      : await orNotFound(sessionScreen(database(), signedIn, facilityId, selected, now));

  const [t, format] = await Promise.all([getTranslations("Sessions"), getFormatter()]);
  const address: ScheduleAddress = {
    view: screen.view,
    date: screen.date,
    coachId: screen.filters.coachId,
    spaceId: screen.filters.spaceId,
    levelId: screen.filters.levelId,
    sessionId: panel === null ? null : panel.session.id,
  };
  const withoutSession: ScheduleAddress = { ...address, sessionId: null };
  const hrefFor = (session: ScheduledSession) =>
    scheduleHref(facilityId, { ...withoutSession, sessionId: session.id }, "#session-panel");
  const filtered =
    screen.filters.coachId !== null ||
    screen.filters.spaceId !== null ||
    screen.filters.levelId !== null;
  const heading =
    screen.view === "day"
      ? format.dateTime(fromLocalDate(screen.date), {
          weekday: "long",
          ...formats.dateTime.date,
          timeZone: "UTC",
        })
      : screen.view === "week"
        ? t("weekOf", {
            date: format.dateTime(fromLocalDate(screen.from), {
              ...formats.dateTime.date,
              timeZone: "UTC",
            }),
          })
        : format.dateTime(fromLocalDate(firstOfMonth(screen.date)), {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          });
  const noSessions = screen.sessions.length === 0;
  const emptyNote = !noSessions
    ? null
    : filtered
      ? t("noMatches")
      : screen.view === "week"
        ? t("none")
        : screen.view === "day"
          ? t("noneOnDay")
          : null;
  const selectedId = panel === null ? null : panel.session.id;
  // Each coach gets a colour of their own, from the facility's coach list (coach-colour.ts).
  const colourOf = coachColourTable(screen.choices.coaches.map((coach) => coach.personId));

  return (
    <>
      {/* The page is titled by the navigation tab above; the heading is kept for screen readers. */}
      <h1 className={styles["visuallyHidden"]}>{t("title")}</h1>
      {/* One row of controls on a wide screen; it wraps on a phone. */}
      <div className={styles["toolbar"]}>
        <ViewSwitch facilityId={facilityId} address={address} />
        <PeriodNav facilityId={facilityId} address={address} today={screen.today} />
        <h2 className={styles["weekLabel"]}>{heading}</h2>
        <SpaceSwitch facilityId={facilityId} address={address} choices={screen.choices} />
        <ScheduleFilters facilityId={facilityId} address={address} choices={screen.choices} />
      </div>
      {screen.canChange && (
        <p className={styles["inbox"]} data-waiting={screen.waitingRequests > 0 ? "true" : "false"}>
          <Link href={`/facilities/${facilityId}/inbox`}>
            {t("inbox", { count: screen.waitingRequests })}
          </Link>
        </p>
      )}

      <div className={styles["layout"]} data-panel={panel === null ? "closed" : "open"}>
        <div className={styles["main"]}>
          {emptyNote !== null && <p>{emptyNote}</p>}
          {screen.view === "day" && (
            <DayView
              sessions={screen.sessions}
              columns={dayColumns(screen)}
              timeZone={screen.timeZone}
              showClockIssues={screen.showClockIssues}
              selectedId={selectedId}
              hrefFor={hrefFor}
              colourOf={colourOf}
            />
          )}
          {screen.view === "week" && (
            <WeekView
              from={screen.from}
              days={screen.days}
              today={screen.today}
              sessions={screen.sessions}
              timeZone={screen.timeZone}
              showClockIssues={screen.showClockIssues}
              selectedId={selectedId}
              hrefFor={hrefFor}
              colourOf={colourOf}
            />
          )}
          {screen.view === "month" && (
            <MonthView
              date={screen.date}
              today={screen.today}
              weeks={monthWeeks(screen.date)}
              tallies={tallyByDate(screen.sessions)}
              dayHref={(day) =>
                scheduleHref(facilityId, { ...withoutSession, view: "day", date: day })
              }
            />
          )}
        </div>
        {panel !== null && (
          <aside className={styles["side"]}>
            <SessionPanel
              facilityId={facilityId}
              screen={panel}
              canManage={screen.canChange}
              closeHref={scheduleHref(facilityId, withoutSession)}
              returnTo={scheduleHref(facilityId, address)}
              moveAction={moveSessionAction.bind(null, facilityId, panel.session.id)}
              coachesAction={setSessionCoachesAction.bind(null, facilityId, panel.session.id)}
            />
          </aside>
        )}
      </div>
      <CoachLegend sessions={screen.sessions} colourOf={colourOf} />
    </>
  );
}
