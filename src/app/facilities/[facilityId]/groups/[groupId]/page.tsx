import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";
import { GroupLevelForm } from "@/components/groups/GroupLevelForm";
import styles from "@/components/groups/Groups.module.css";
import { WeeklyTimes } from "@/components/groups/WeeklyTimes";
import {
  AddMemberForm,
  ChangeButton,
  DecideRequestForm,
  MembershipChangesForm,
} from "@/components/requests/RequestForms";
import { Avatar, CapacityBar, DangerPanel, EmptyState } from "@/components/ui/Ui";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { groupScreen } from "@/lib/groups/group-commands";
import { fromLocalDate, type LocalDate } from "@/lib/groups/local-date";
import { groupRequestsScreen } from "@/lib/requests/request-commands";

import { orNotFound } from "../../or-not-found";
import { endGroupAction, setGroupLevelAction } from "../actions";
import { addMemberAction, decideRequestAction, removeMemberAction } from "./requests-actions";

interface GroupPageProps {
  readonly params: Promise<{ facilityId: string; groupId: string }>;
  /** `answer`: an accepted or declined request, after a redirect from answering it. */
  readonly searchParams: Promise<{ answer?: string | string[] | undefined }>;
}

export default async function GroupPage({ params, searchParams }: GroupPageProps) {
  const [{ facilityId, groupId }, { answer }, signedIn] = await Promise.all([
    params,
    searchParams,
    currentSignIn(),
  ]);
  if (signedIn === null) redirect("/sign-in");
  const answered = answer === "accepted" || answer === "declined" ? answer : null;

  const screen = await orNotFound(
    groupScreen(database(), signedIn, facilityId, groupId, new Date()),
  );
  if (screen === null) notFound();
  const { group, canManage, canSetLevel, levels } = screen;
  // Null unless the person coaches this group or coordinates the facility.
  const requests = await orNotFound(
    groupRequestsScreen(database(), signedIn, facilityId, groupId, new Date()),
  );
  const [t, tRequests, format, locale] = await Promise.all([
    getTranslations("Groups"),
    getTranslations("JoinRequests"),
    getFormatter(),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const groupPath = `/facilities/${facilityId}/groups/${group.id}`;
  const day = (date: LocalDate) =>
    format.dateTime(fromLocalDate(date), { timeZone: "UTC", dateStyle: "medium" });

  // The member list, with removing for those who can change it. A member who
  // is already leaving says from when instead.
  const memberList =
    requests === null ? null : requests.members.length === 0 ? (
      <EmptyState>{tRequests("membersNone")}</EmptyState>
    ) : (
      <ul className={styles["list"]}>
        {requests.members.map((member) => {
          const name = `${member.givenName} ${member.familyName}`;
          return (
            <li key={member.membershipId} className={styles["card"]}>
              <p className={styles["person"]}>
                <Avatar name={name} />
                <span className={styles["name"]}>{name}</span>
              </p>
              <p className={styles["detail"]}>
                {tRequests("memberFrom", { date: day(member.startsOn) })}
              </p>
              {member.endsOn !== null ? (
                <p className={styles["detail"]}>
                  {tRequests("memberLeavingFrom", { date: day(member.endsOn) })}
                </p>
              ) : (
                requests.canChange && (
                  <DangerPanel summary={tRequests("removeLabel", { name })}>
                    <ChangeButton
                      name="membershipId"
                      value={member.membershipId}
                      label={tRequests("removeLabel", { name })}
                    />
                  </DangerPanel>
                )
              )}
            </li>
          );
        })}
      </ul>
    );

  return (
    <>
      <h1>{pickForLocale(group.name, shownIn)}</h1>
      {group.endedAt !== null && (
        <p role="status">
          {t("endedNotice")} {format.dateTime(group.endedAt, "date")}
        </p>
      )}
      {group.description !== null && (
        <p className={styles["description"]}>{pickForLocale(group.description, shownIn)}</p>
      )}
      <dl className={styles["facts"]}>
        <dt>{t("weeklyTimes")}</dt>
        <dd>
          <WeeklyTimes times={group.weeklyTimes} />
        </dd>
        <dt>{t("level")}</dt>
        <dd>{pickForLocale(group.level.name, shownIn)}</dd>
        <dt>{t("coaches")}</dt>
        <dd>{group.coaches.map((coach) => `${coach.givenName} ${coach.familyName}`).join(", ")}</dd>
        <dt>{t("capacity")}</dt>
        <dd>
          <CapacityBar
            label={t("places", { taken: group.currentMembers, capacity: group.capacity })}
            taken={group.currentMembers}
            capacity={group.capacity}
          />
        </dd>
        <dt>{t("enrollmentMode")}</dt>
        <dd>{t(`enrollmentModes.${group.enrollmentMode}`)}</dd>
      </dl>
      {canManage && (
        <nav className={formStyles["links"]}>
          <Link href={`${groupPath}/edit`}>{t("edit")}</Link>
        </nav>
      )}
      {canSetLevel && (
        <>
          <h2>{t("setLevelTitle")}</h2>
          <GroupLevelForm
            action={setGroupLevelAction.bind(null, facilityId, group.id)}
            initial={{ problems: [], saved: false, levelId: group.level.id, attempt: 0 }}
            levels={levels.map((level) => ({
              id: level.id,
              name: pickForLocale(level.name, shownIn),
            }))}
          />
        </>
      )}
      {requests !== null && (
        <section>
          <h2>{tRequests("requestsTitle")}</h2>
          {answered !== null && <FormMessage kind="notice">{tRequests(answered)}</FormMessage>}
          {requests.waiting.length === 0 ? (
            <p>{tRequests("requestsNone")}</p>
          ) : (
            <ul className={styles["list"]}>
              {requests.waiting.map((request) => (
                <li key={request.id} className={styles["card"]}>
                  <p className={styles["person"]}>
                    <Avatar name={`${request.givenName} ${request.familyName}`} />
                    <span className={styles["name"]}>
                      {request.givenName} {request.familyName}
                    </span>
                  </p>
                  <p className={styles["detail"]}>
                    {tRequests("asked", { date: format.dateTime(request.createdAt, "date") })}
                  </p>
                  {requests.canChange && (
                    <DecideRequestForm
                      action={decideRequestAction.bind(null, facilityId, group.id, request.id)}
                      initial={{ problems: [], outcome: null, attempt: 0 }}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}

          <h2>{tRequests("membersTitle")}</h2>
          {requests.canChange ? (
            <MembershipChangesForm
              action={removeMemberAction.bind(null, facilityId, group.id)}
              initial={{ problems: [], outcome: null, attempt: 0 }}
            >
              {memberList}
            </MembershipChangesForm>
          ) : (
            memberList
          )}

          {requests.canChange ? (
            <>
              <h2>{tRequests("addTitle")}</h2>
              <p>{tRequests("addIntroInvite")}</p>
              <AddMemberForm
                action={addMemberAction.bind(null, facilityId, group.id)}
                initial={{ problems: [], outcome: null, attempt: 0 }}
              />
            </>
          ) : (
            <p>{tRequests("ended")}</p>
          )}
        </section>
      )}
      {canManage && (
        <DangerPanel summary={t("endGroup")}>
          <p>{t("endIntro")}</p>
          <form action={endGroupAction.bind(null, facilityId, group.id)}>
            <button type="submit" className={formStyles["dangerButton"]}>
              {t("endConfirm")}
            </button>
          </form>
        </DangerPanel>
      )}
      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/groups`}>{t("backToGroups")}</Link>
      </nav>
    </>
  );
}
