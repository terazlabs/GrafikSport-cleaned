import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { FormMessage } from "@/components/forms/TextField";
import styles from "@/components/requests/Inbox.module.css";
import { DecideRequestForm } from "@/components/requests/RequestForms";
import { Avatar, EmptyState } from "@/components/ui/Ui";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { inboxScreen } from "@/lib/requests/request-commands";

import { orNotFound } from "../or-not-found";
import { decideInboxRequestAction } from "./actions";

interface InboxPageProps {
  readonly params: Promise<{ facilityId: string }>;
  /** `answer`: an accepted or declined request, after a redirect from answering it. */
  readonly searchParams: Promise<{ answer?: string | string[] | undefined }>;
}

export default async function InboxPage({ params, searchParams }: InboxPageProps) {
  const [{ facilityId }, { answer }, signedIn] = await Promise.all([
    params,
    searchParams,
    currentSignIn(),
  ]);
  if (signedIn === null) redirect("/sign-in");
  const answered = answer === "accepted" || answer === "declined" ? answer : null;

  const groups = await orNotFound(inboxScreen(database(), signedIn, facilityId, new Date()));
  const [t, tRequests, format, locale] = await Promise.all([
    getTranslations("Inbox"),
    getTranslations("JoinRequests"),
    getFormatter(),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;

  return (
    <>
      <h1>{t("title")}</h1>
      <p>{t("intro")}</p>
      {answered !== null && <FormMessage kind="notice">{tRequests(answered)}</FormMessage>}
      {groups.length === 0 ? (
        <EmptyState>{t("none")}</EmptyState>
      ) : (
        groups.map((group) => (
          <section key={group.id} className={styles["group"]}>
            <h2>{pickForLocale(group.name, shownIn)}</h2>
            <p className={styles["places"]}>
              {t("places", { free: group.freePlaces, capacity: group.capacity })}
            </p>
            <ul className={styles["list"]}>
              {group.waiting.map((request) => {
                const name = `${request.givenName} ${request.familyName}`;
                return (
                  <li key={request.id} className={styles["row"]}>
                    <p className={styles["person"]}>
                      <Avatar name={name} />
                      <span className={styles["name"]}>{name}</span>
                    </p>
                    <p className={styles["detail"]}>
                      {tRequests("asked", { date: format.dateTime(request.createdAt, "date") })}
                    </p>
                    <DecideRequestForm
                      action={decideInboxRequestAction.bind(null, facilityId, group.id, request.id)}
                      initial={{ problems: [], outcome: null, attempt: 0 }}
                    />
                  </li>
                );
              })}
            </ul>
            <Link className={styles["link"]} href={`/facilities/${facilityId}/groups/${group.id}`}>
              {t("openGroup")}
            </Link>
          </section>
        ))
      )}
    </>
  );
}
