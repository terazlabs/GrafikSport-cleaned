import { useFormatter, useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import formStyles from "@/components/forms/Form.module.css";
import {
  type SessionAction,
  MoveSessionForm,
  SessionCoachesForm,
  type SessionFormState,
} from "@/components/sessions/SessionForms";
import sessionStyles from "@/components/sessions/Sessions.module.css";
import { CapacityBar } from "@/components/ui/Ui";
import { formats } from "@/i18n/formats";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { pickForLocale } from "@/lib/content/localized-text";
import { fromLocalDate } from "@/lib/groups/local-date";
import { formatClockTime } from "@/lib/groups/weekly-time";
import { localMinuteOf } from "@/lib/sessions/session-times";
import type { SessionScreen } from "@/lib/sessions/session-commands";

import { SessionChips } from "./SessionCard";
import styles from "./Schedule.module.css";

export interface SessionPanelProps {
  readonly facilityId: string;
  readonly screen: SessionScreen;
  /** Whether this person may change sessions at all (coordinators); the class may still be unchangeable. */
  readonly canManage: boolean;
  /** The schedule's address without the session: the panel's close link. */
  readonly closeHref: string;
  /** Where a change goes back to: the schedule, with this session's panel open. */
  readonly returnTo: string;
  readonly moveAction: SessionAction;
  readonly coachesAction: SessionAction;
}

export function SessionPanel({
  facilityId,
  screen,
  canManage,
  closeHref,
  returnTo,
  moveAction,
  coachesAction,
}: SessionPanelProps) {
  const t = useTranslations("Sessions");
  const format = useFormatter();
  const locale = useLocale();
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const { session, timeZone, canSeeList } = screen;
  const classHref = `/facilities/${facilityId}/sessions/${session.id}`;
  const name = (person: { readonly givenName: string; readonly familyName: string }) =>
    `${person.givenName} ${person.familyName}`;
  const start = formatClockTime(localMinuteOf(timeZone, session.startsAt));
  const end = formatClockTime(localMinuteOf(timeZone, session.endsAt));
  const when = format.dateTime(fromLocalDate(session.localDate), {
    weekday: "long",
    ...formats.dateTime.date,
    timeZone: "UTC",
  });
  const fresh = (values: SessionFormState["values"]): SessionFormState => ({
    problems: [],
    values,
    attempt: 0,
  });

  return (
    <section id="session-panel" className={styles["panel"]} aria-label={t("panelLabel")}>
      <div className={styles["panelHead"]}>
        <span className={styles["panelKicker"]}>{t("panelLabel")}</span>
        <Link href={closeHref} className={styles["panelClose"]}>
          {t("panelClose")}
        </Link>
      </div>
      <h2>{pickForLocale(session.groupName, shownIn)}</h2>
      <div className={styles["panelChips"]}>
        <SessionChips session={session} />
      </div>
      {screen.showClockIssue && !session.cancelled && session.clockIssue !== null && (
        <p className={sessionStyles["warning"]}>{t(`clockIssues.${session.clockIssue}`)}</p>
      )}
      <dl className={styles["panelFacts"]}>
        <dt>{t("when")}</dt>
        <dd>
          {when}, {t("time", { start, end })}
          {session.moved && ` (${t("moved")})`}
        </dd>
        <dt>{t("space")}</dt>
        <dd>{session.spaceName}</dd>
        <dt>{t("coaches")}</dt>
        <dd>{session.coaches.length > 0 ? session.coaches.map(name).join(", ") : "–"}</dd>
        <dt>{t("level")}</dt>
        <dd>{pickForLocale(session.levelName, shownIn)}</dd>
        <dt>{t("capacity")}</dt>
        <dd>
          <CapacityBar
            label={t("places", { taken: session.onList, capacity: session.capacity })}
            taken={session.onList}
            capacity={session.capacity}
          />
        </dd>
      </dl>

      {canSeeList && (
        <>
          <h3>{t("listTitle")}</h3>
          {session.list.length === 0 ? (
            <p>{t("listEmpty")}</p>
          ) : (
            <ol className={styles["panelList"]}>
              {session.list.map((person) => (
                <li key={person.personId}>{name(person)}</li>
              ))}
            </ol>
          )}
        </>
      )}

      {!canManage && <p className={styles["panelNote"]}>{t("panelReadOnly")}</p>}
      {canManage && screen.canChange && (
        <>
          <h3>{t("changeTitle")}</h3>
          <details className={sessionStyles["change"]}>
            <summary>{t("moveTitle")}</summary>
            <MoveSessionForm
              action={moveAction}
              initial={fresh({
                date: session.localDate,
                start,
                end,
                spaceId: session.spaceId,
              })}
              spaces={screen.spaces}
              returnTo={returnTo}
            />
          </details>
          <details className={sessionStyles["change"]}>
            <summary>{t("coachesTitle")}</summary>
            <SessionCoachesForm
              action={coachesAction}
              initial={fresh({ coachIds: session.coaches.map((coach) => coach.personId) })}
              coaches={screen.coachChoices.map((coach) => ({
                id: coach.personId,
                name: name(coach),
              }))}
              returnTo={returnTo}
            />
          </details>
          <details className={[sessionStyles["change"], sessionStyles["danger"]].join(" ")}>
            <summary>{t("cancelClass")}</summary>
            <p className={formStyles["hint"]}>
              <Link href={classHref}>{t("panelCancelLink")}</Link>
            </p>
          </details>
        </>
      )}

      <p className={styles["panelLinks"]}>
        <Link href={classHref}>{t("panelOpen")}</Link>
      </p>
    </section>
  );
}
