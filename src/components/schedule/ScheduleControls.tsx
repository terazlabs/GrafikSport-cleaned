import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import formStyles from "@/components/forms/Form.module.css";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { pickForLocale } from "@/lib/content/localized-text";
import { addDays, type LocalDate } from "@/lib/groups/local-date";
import { type ScheduleView, scheduleViews, shiftMonth } from "@/lib/sessions/schedule-views";
import type { ScheduleChoices } from "@/lib/sessions/session-commands";

import styles from "./Schedule.module.css";
import { type ScheduleAddress, scheduleHref } from "./schedule-address";

/** The switch between day, week and month: the date and the filters stay. */
export function ViewSwitch({
  facilityId,
  address,
}: Readonly<{ facilityId: string; address: ScheduleAddress }>) {
  const t = useTranslations("Sessions");
  const labels: Record<ScheduleView, string> = {
    day: t("viewDay"),
    week: t("viewWeek"),
    month: t("viewMonth"),
  };
  return (
    <nav className={styles["views"]} aria-label={t("viewSwitch")}>
      {scheduleViews.map((view) => (
        <Link
          key={view}
          href={scheduleHref(facilityId, { ...address, view })}
          className={styles["view"]}
          aria-current={view === address.view ? "page" : undefined}
        >
          {labels[view]}
        </Link>
      ))}
    </nav>
  );
}

/** The date one step before and after the view's period, and the period that holds today. */
function stepsOf(view: ScheduleView, date: LocalDate): { previous: LocalDate; next: LocalDate } {
  if (view === "month") return { previous: shiftMonth(date, -1), next: shiftMonth(date, 1) };
  const step = view === "day" ? 1 : 7;
  return { previous: addDays(date, -step), next: addDays(date, step) };
}

/** Previous, today and next, for the view that is shown. */
export function PeriodNav({
  facilityId,
  address,
  today,
}: Readonly<{ facilityId: string; address: ScheduleAddress; today: LocalDate }>) {
  const t = useTranslations("Sessions");
  const { previous, next } = stepsOf(address.view, address.date);
  const labels =
    address.view === "day"
      ? { previous: t("previousDay"), current: t("thisDay"), next: t("nextDay") }
      : address.view === "week"
        ? { previous: t("previousWeek"), current: t("thisWeek"), next: t("nextWeek") }
        : { previous: t("previousMonth"), current: t("thisMonth"), next: t("nextMonth") };
  return (
    <nav className={styles["period"]} aria-label={labels.current}>
      <Link
        href={scheduleHref(facilityId, { ...address, date: previous })}
        aria-label={labels.previous}
      >
        ‹
      </Link>
      <Link href={scheduleHref(facilityId, { ...address, date: today })}>{t("today")}</Link>
      <Link href={scheduleHref(facilityId, { ...address, date: next })} aria-label={labels.next}>
        ›
      </Link>
    </nav>
  );
}

export function SpaceSwitch({
  facilityId,
  address,
  choices,
}: Readonly<{ facilityId: string; address: ScheduleAddress; choices: ScheduleChoices }>) {
  const t = useTranslations("Sessions");
  const segments: readonly { readonly spaceId: string | null; readonly label: string }[] = [
    { spaceId: null, label: t("allSpaces") },
    ...choices.spaces.map((space) => ({ spaceId: space.id, label: space.name })),
  ];
  return (
    <div className={styles["spaceSwitch"]}>
      <nav className={styles["segments"]} aria-label={t("space")}>
        {segments.map((segment) => (
          <Link
            key={segment.spaceId ?? "all"}
            href={scheduleHref(facilityId, { ...address, spaceId: segment.spaceId })}
            className={styles["segment"]}
            aria-current={segment.spaceId === address.spaceId ? "true" : undefined}
          >
            {segment.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function ScheduleFilters({
  facilityId,
  address,
  choices,
}: Readonly<{ facilityId: string; address: ScheduleAddress; choices: ScheduleChoices }>) {
  const t = useTranslations("Sessions");
  const locale = useLocale();
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  // Open by itself when a coach or level is chosen, so the choice is visible.
  const chosen = address.coachId !== null || address.levelId !== null;
  return (
    <details className={styles["disclosure"]} open={chosen}>
      <summary>{t("filters")}</summary>
      <form
        method="get"
        action={`/facilities/${facilityId}/schedule`}
        className={styles["filters"]}
        aria-label={t("filters")}
      >
        <input type="hidden" name="view" value={address.view} />
        <input type="hidden" name="date" value={address.date} />
        {address.spaceId !== null && <input type="hidden" name="space" value={address.spaceId} />}
        {address.sessionId !== null && (
          <input type="hidden" name="session" value={address.sessionId} />
        )}
        <div className={styles["filterField"]}>
          <label htmlFor="schedule-filter-coach" className={styles["visuallyHidden"]}>
            {t("filterCoach")}
          </label>
          <select
            id="schedule-filter-coach"
            name="coach"
            defaultValue={address.coachId ?? ""}
            className={styles["filterSelect"]}
          >
            <option value="">{t("anyCoach")}</option>
            {choices.coaches.map((coach) => (
              <option key={coach.personId} value={coach.personId}>
                {`${coach.givenName} ${coach.familyName}`}
              </option>
            ))}
          </select>
        </div>
        <div className={styles["filterField"]}>
          <label htmlFor="schedule-filter-level" className={styles["visuallyHidden"]}>
            {t("filterLevel")}
          </label>
          <select
            id="schedule-filter-level"
            name="level"
            defaultValue={address.levelId ?? ""}
            className={styles["filterSelect"]}
          >
            <option value="">{t("anyLevel")}</option>
            {choices.levels.map((level) => (
              <option key={level.id} value={level.id}>
                {pickForLocale(level.name, shownIn)}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={formStyles["secondaryButton"]}>
          {t("showFiltered")}
        </button>
      </form>
    </details>
  );
}
