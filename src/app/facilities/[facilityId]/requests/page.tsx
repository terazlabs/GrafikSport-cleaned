import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import styles from "@/components/groups/Groups.module.css";
import {
  ChangeButton,
  MembershipChangesForm,
  WithdrawRequestForm,
} from "@/components/requests/RequestForms";
import { Chip, DangerPanel, EmptyState, type Tone } from "@/components/ui/Ui";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { fromLocalDate, type LocalDate } from "@/lib/groups/local-date";
import { declineWords } from "@/lib/requests/decline-reasons";
import { myRequestsScreen } from "@/lib/requests/request-commands";

import { orNotFound } from "../or-not-found";
import { leaveGroupAction, withdrawRequestAction } from "./actions";

/** A waiting request needs an answer, an accepted one is good news, a declined one is red. */
function statusTone(status: string): Tone {
  if (status === "WAITING") return "warning";
  if (status === "ACCEPTED") return "info";
  if (status === "DECLINED") return "danger";
  return "neutral";
}

interface MyRequestsPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

const idle = { problems: [], outcome: null, attempt: 0 } as const;

export default async function MyRequestsPage({ params }: MyRequestsPageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const { requests, memberships } = await orNotFound(
    myRequestsScreen(database(), signedIn, facilityId, new Date()),
  );
  const [t, tDecline, format, locale] = await Promise.all([
    getTranslations("JoinRequests"),
    getTranslations("DeclineReasons"),
    getFormatter(),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const day = (date: LocalDate) =>
    format.dateTime(fromLocalDate(date), { timeZone: "UTC", dateStyle: "medium" });
  // The reason a coach gave, in the reader's language when it is a ready-made one (decline-reasons.ts).
  const reasonOf = (request: (typeof requests)[number]) =>
    declineWords({ code: request.declineReasonCode, text: request.declineReason }, (key) =>
      tDecline(key),
    );

  return (
    <>
      <h1>{t("myTitle")}</h1>
      <p>{t("myIntro")}</p>

      <h2>{t("myGroupsTitle")}</h2>
      <MembershipChangesForm action={leaveGroupAction.bind(null, facilityId)} initial={idle}>
        {memberships.length === 0 ? (
          <EmptyState>{t("myNoGroups")}</EmptyState>
        ) : (
          <ul className={styles["list"]}>
            {memberships.map((membership) => (
              <li key={membership.membershipId} className={styles["card"]}>
                <h3 className={styles["name"]}>{pickForLocale(membership.groupName, shownIn)}</h3>
                <p className={styles["detail"]}>
                  {t("memberFrom", { date: day(membership.startsOn) })}
                </p>
                {membership.endsOn === null ? (
                  <DangerPanel summary={t("leave")}>
                    <p>{t("leaveIntro")}</p>
                    <ChangeButton
                      name="groupId"
                      value={membership.groupId}
                      label={t("leaveConfirm")}
                    />
                  </DangerPanel>
                ) : (
                  <p className={styles["detail"]}>
                    {t("leavingFrom", { date: day(membership.endsOn) })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </MembershipChangesForm>

      <h2>{t("myRequestsTitle")}</h2>
      {requests.length === 0 ? (
        <EmptyState>{t("myNoRequests")}</EmptyState>
      ) : (
        <ul className={styles["list"]}>
          {requests.map((request) => (
            <li key={request.id} className={styles["card"]}>
              <h3 className={styles["name"]}>{pickForLocale(request.groupName, shownIn)}</h3>
              <div>
                <Chip tone={statusTone(request.status)}>
                  {request.cancelReason === "classCancelled"
                    ? t("statusClassCancelled")
                    : t(`status.${request.status}`)}
                </Chip>
              </div>
              <p className={styles["detail"]}>
                {t("asked", { date: format.dateTime(request.createdAt, "date") })}
              </p>
              {request.decidedAt !== null && (
                <p className={styles["detail"]}>
                  {t("answered", { date: format.dateTime(request.decidedAt, "date") })}
                </p>
              )}
              {reasonOf(request) !== null && (
                <p className={styles["detail"]}>
                  {t("declineReason", { reason: reasonOf(request) ?? "" })}
                </p>
              )}
              <WithdrawRequestForm
                action={withdrawRequestAction.bind(null, facilityId, request.id)}
                initial={idle}
                canWithdraw={request.status === "WAITING"}
              />
            </li>
          ))}
        </ul>
      )}

      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/join`}>{t("joinTitle")}</Link>
        <Link href={`/facilities/${facilityId}`}>{t("backToFacility")}</Link>
      </nav>
    </>
  );
}
